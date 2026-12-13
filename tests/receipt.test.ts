// Decision Receipts: canonical JSON determinism, memo format / size, devnet-only sending, pending → retry. No network.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { generateKeyPairSigner } from "@solana/kit";
import type { Decision } from "../src/engine/types.ts";
import { assertDevnetUrl, createDevnetRpc, DEVNET_GENESIS, MAINNET_GENESIS, NotDevnetError } from "../src/receipt/devnet.ts";
import { receiptSigner, signedMemoTransaction } from "../src/receipt/memo-tx.ts";
import { MAX_MEMO_ATTEMPTS, publishCycle, retryPending, type MemoSender, type PendingReceipt, type ReceiptStore } from "../src/receipt/publish.ts";
import { buildReceipt, checkCycleId, cycleIdFor, MEMO_MAX_BYTES, maxHashesPerMemo, memosFor, memoText, parseMemo, recomputeHash, sealReceipt, utf8Bytes } from "../src/receipt/receipt.ts";

const decision = (): Decision => ({
  decision: "BLOCK",
  rules: [
    { id: "sell_route", result: "BLOCK", observed: { route: null, error: "http 400" }, limit: "sell quote must exist", sourceEndpoint: "/swap/v2/order", ageSeconds: 1, reason: "no sell route" },
    {
      id: "price_deviation",
      result: "ALLOW",
      observed: { deviationPct: 0.4, jupiterImpliedUsd: 1.004, coingeckoUsd: 1.0, reference: "aggregated" },
      limit: "≤ 2 %",
      sourceEndpoint: "/simple/price",
      ageSeconds: 30,
      reason: "ok",
    },
    {
      id: "trade_to_liquidity",
      result: "MANUAL_CONFIRM",
      observed: { ratioPct: 4.2, reserveUsd: 5950, method: "routed_pool", dex: "raydium", pool: "Pool111" },
      limit: "≤ 2 %",
      sourceEndpoint: "/onchain/networks/solana/tokens/{mint}/pools",
      ageSeconds: 40,
      reason: "pool chosen by routed_pool",
    },
  ],
  policy_version: "2026-12-07.1",
  policy_hash: "ab".repeat(32),
  engine_version: "0.1.0",
  intent: { mint: "So11111111111111111111111111111111111111112", side: "buy", amountUsd: 250 },
  evaluatedAt: "2026-12-13T12:00:05.000Z",
  simulation: false,
});

const h = (n: number) => n.toString(16).padStart(64, "0");

test("receipt: same decision → same canonical JSON and hash; key order and whitespace do not matter", async () => {
  const a = await sealReceipt(buildReceipt(decision()));
  const b = await sealReceipt(buildReceipt(decision()));
  assert.equal(a.receipt_json, b.receipt_json);
  assert.equal(a.receipt_hash, b.receipt_hash);
  assert.match(a.receipt_hash, /^[0-9a-f]{64}$/);
  // reordered keys / pretty-printed copy recompute to the same hash
  const pretty = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(a.receipt_json)).reverse()), null, 2);
  assert.equal(await recomputeHash(pretty), a.receipt_hash);
  // one changed field → different hash (tamper)
  const t = JSON.parse(a.receipt_json);
  t.decision = "ALLOW";
  assert.notEqual(await recomputeHash(JSON.stringify(t)), a.receipt_hash);
});

test("receipt: schema fields, derived values only (no provider prices / reserves)", async () => {
  const r = buildReceipt(decision());
  assert.deepEqual(Object.keys(r).sort(), ["decision", "derived", "engine_version", "evaluatedAt", "intent", "policy_hash", "policy_version", "rule_results", "schema", "schema_version", "simulation"]);
  assert.deepEqual(r.derived.price_deviation, { value: { deviationPct: 0.4, reference: "aggregated" }, source_endpoint: "/simple/price", age_seconds: 30 });
  assert.deepEqual(r.derived.trade_to_liquidity!.value, { ratioPct: 4.2, poolSelection: "routed_pool", dex: "raydium" });
  assert.deepEqual(r.rule_results[0], { id: "sell_route", result: "BLOCK", limit: "sell quote must exist" });
  const json = (await sealReceipt(r)).receipt_json;
  assert.ok(!json.includes("coingeckoUsd") && !json.includes("reserveUsd") && !json.includes("jupiterImpliedUsd"));
});

test("memo: format, 566-byte limit, split past 6 hashes (compute margin), parse round trip", () => {
  const cycle = cycleIdFor("2026-12-13T12:00:07.123Z");
  assert.equal(cycle, "20261213T1200Z");
  assert.equal(maxHashesPerMemo(cycle), 8);
  const five = [1, 2, 3, 4, 5].map(h);
  const one = memosFor(cycle, five);
  assert.equal(one.length, 1);
  assert.equal(one[0]!.memo, `agentguard:v1:20261213T1200Z:${five.join(",")}`);
  assert.equal(utf8Bytes(one[0]!.memo), 353);
  const nine = memosFor(cycle, Array.from({ length: 9 }, (_, i) => h(i + 1)));
  assert.deepEqual(nine.map((m) => m.hashes.length), [6, 3]);
  for (const m of nine) assert.ok(utf8Bytes(m.memo) <= MEMO_MAX_BYTES);
  assert.deepEqual(parseMemo(one[0]!.memo), { cycleId: cycle, hashes: five });
  assert.equal(memoText(checkCycleId(42), [h(9)]), `agentguard:v1:check-42:${h(9)}`);
  assert.equal(parseMemo("hello"), null);
  assert.throws(() => memoText(cycle, ["XYZ"]));
  assert.throws(() => memoText("bad:cycle", [h(1)]));
});

test("memo transaction: signed v0 tx with the receipt key fits 1232 bytes; a foreign key is refused", async () => {
  const s = await generateKeyPairSigner(true);
  const pk = new Uint8Array(await crypto.subtle.exportKey("pkcs8", s.keyPair.privateKey)).slice(-32);
  const b64 = Buffer.from(pk).toString("base64");
  const signer = await receiptSigner(b64, s.address);
  assert.equal(signer.address, s.address);
  await assert.rejects(receiptSigner(b64), /does not match/); // not AgentGuard's published address
  const memo = memoText("20261213T1200Z", Array.from({ length: 8 }, (_, i) => h(i + 1))); // largest memo that fits 566 B
  const tx = await signedMemoTransaction(signer, { blockhash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", lastValidBlockHeight: 100n }, memo);
  assert.ok(tx.sizeBytes <= 1232, `size ${tx.sizeBytes}`);
  assert.match(tx.signature, /^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubRpc(genesis: string) {
  const methods: string[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body));
    methods.push(method);
    const result = method === "getGenesisHash" ? genesis : method === "sendTransaction" ? "sig" : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  }) as typeof fetch;
  return methods;
}

test("devnet only: mainnet or non-devnet hosts are refused before any request", async () => {
  assert.throws(() => assertDevnetUrl("https://mainnet.helius-rpc.com/?api-key=x"), NotDevnetError);
  assert.throws(() => assertDevnetUrl("https://api.mainnet-beta.solana.com"), NotDevnetError);
  assert.throws(() => assertDevnetUrl("https://solana-rpc.publicnode.com"), NotDevnetError);
  assert.doesNotThrow(() => assertDevnetUrl("https://devnet.helius-rpc.com/?api-key=x"));
  const methods = stubRpc(DEVNET_GENESIS);
  await assert.rejects(createDevnetRpc("https://mainnet.helius-rpc.com/?api-key=x").sendTransaction("AA=="), NotDevnetError);
  await assert.rejects(createDevnetRpc("https://api.mainnet-beta.solana.com").requestAirdrop("x", 1), NotDevnetError);
  assert.deepEqual(methods, []);
});

test("devnet only: a devnet-looking host whose genesis is mainnet never gets sendTransaction", async () => {
  const methods = stubRpc(MAINNET_GENESIS);
  await assert.rejects(createDevnetRpc("https://devnet.example-mainnet-proxy.test").sendTransaction("AA=="), NotDevnetError); // host names mainnet
  await assert.rejects(createDevnetRpc("https://devnet.proxy.test").sendTransaction("AA=="), /genesis is mainnet/);
  assert.deepEqual(methods, ["getGenesisHash"]);
  const ok = stubRpc(DEVNET_GENESIS);
  assert.equal(await createDevnetRpc("https://devnet.ok.test").sendTransaction("AA=="), "sig");
  assert.deepEqual(ok, ["getGenesisHash", "sendTransaction"]);
});

// In-memory ReceiptStore mirroring the D1 semantics.
function memStore(rows: (PendingReceipt & { status: "pending" | "confirmed" | "failed" })[]): ReceiptStore & { rows: typeof rows } {
  const find = (r: PendingReceipt) => rows.find((x) => x.table === r.table && x.id === r.id)!;
  return {
    rows,
    async pendingReceipts(limit) {
      return rows.filter((r) => r.status === "pending").slice(0, limit).map(({ status: _s, ...r }) => ({ ...r }));
    },
    async markSent(rs, sig, until) {
      for (const r of rs) Object.assign(find(r), { signature: sig, validUntil: until.toString(), attempts: find(r).attempts + 1 });
    },
    async markAttemptFailed(rs) {
      for (const r of rs) {
        const x = find(r);
        x.attempts++;
        if (x.attempts >= MAX_MEMO_ATTEMPTS) x.status = "failed";
      }
    },
    async markStatus(rs, st) {
      for (const r of rs) if (find(r).status === "pending") find(r).status = st;
    },
  };
}

const row = (id: number, cycle = "20261213T1200Z") => ({ table: "decisions" as const, id, hash: h(id), cycle, signature: null, attempts: 0, validUntil: null, status: "pending" as const });
const noSleep = async () => undefined;

test("pending → retry: a failed :00 send stays pending and the :30 retry confirms it", async () => {
  const store = memStore([row(1), row(2)]);
  let fail = true;
  const sent: string[] = [];
  const sender: MemoSender = {
    async send(memo) {
      if (fail) throw new Error("devnet rpc down");
      sent.push(memo);
      return { signature: `sig${sent.length}`, lastValidBlockHeight: 500n };
    },
    async statuses(sigs) {
      return sigs.map(() => ({ slot: 1, confirmationStatus: "confirmed" as const, err: null }));
    },
    async blockHeight() {
      return 10n;
    },
  };
  const first = await publishCycle(sender, store, await store.pendingReceipts(10), { sleep: noSleep });
  assert.equal(first.pending, 2);
  assert.deepEqual(store.rows.map((r) => [r.status, r.attempts, r.signature]), [["pending", 1, null], ["pending", 1, null]]);
  fail = false;
  const retry = await retryPending(sender, store, { sleep: noSleep });
  assert.equal(retry.confirmed, 2);
  assert.equal(sent.length, 1);
  assert.equal(sent[0], `agentguard:v1:20261213T1200Z:${h(1)},${h(2)}`);
  assert.deepEqual(store.rows.map((r) => [r.status, r.signature]), [["confirmed", "sig1"], ["confirmed", "sig1"]]);
});

test("retry: sent but unconfirmed waits until the blockhash expires, then resends; failed after 3 attempts", async () => {
  const store = memStore([{ ...row(7), signature: "old", attempts: 1, validUntil: "100" }]);
  let height = 50n;
  let sends = 0;
  const sender: MemoSender = {
    async send() {
      sends++;
      return { signature: `new${sends}`, lastValidBlockHeight: height + 150n };
    },
    async statuses(sigs) {
      return sigs.map(() => null); // never lands
    },
    async blockHeight() {
      return height;
    },
  };
  let r = await retryPending(sender, store, { sleep: noSleep, confirmTries: 1 });
  assert.equal(sends, 0); // still valid: in flight
  assert.equal(r.pending, 1);
  height = 101n;
  r = await retryPending(sender, store, { sleep: noSleep, confirmTries: 1 });
  assert.equal(sends, 1);
  assert.equal(store.rows[0]!.signature, "new1");
  assert.equal(store.rows[0]!.attempts, 2);
  height = 1000n;
  await retryPending(sender, store, { sleep: noSleep, confirmTries: 1 }); // attempt 3
  assert.equal(store.rows[0]!.attempts, 3);
  height = 5000n;
  await retryPending(sender, store, { sleep: noSleep, confirmTries: 1 });
  assert.equal(store.rows[0]!.status, "failed");
  assert.equal(sends, 2);
});
