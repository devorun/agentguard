// RPC failover (primary -> fallback) with a stubbed fetch. No network.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createSolanaRpc, shouldFailover } from "../src/data/solana-rpc.ts";

const PRIMARY = "https://primary.example/?api-key=PRIMARYSECRETKEY0000000000";
const FALLBACK = "https://fallback.example/";
const MINT = "So11111111111111111111111111111111111111112";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const okBody = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  result: { context: { slot: 1 }, value: { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", data: { program: "spl-token", parsed: { type: "mint", info: { decimals: 9, mintAuthority: null, freezeAuthority: null, supply: "0", isInitialized: true } } } } },
});

function stub(handlers: Record<string, () => Response | Promise<Response>>) {
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const host = new URL(url).hostname;
    calls.push(host);
    const h = handlers[host];
    if (!h) throw new Error("unexpected host");
    return h();
  }) as typeof fetch;
  return calls;
}

const rpc = (fallback = true) =>
  createSolanaRpc(loadConfig({ SOLANA_RPC_URL: PRIMARY, ...(fallback ? { SOLANA_RPC_FALLBACK_URL: FALLBACK } : {}) }));

test("shouldFailover: 429, 5xx and timeout only", () => {
  assert.equal(shouldFailover(429), true);
  assert.equal(shouldFailover(503), true);
  assert.equal(shouldFailover(null), true);
  assert.equal(shouldFailover(400), false);
  assert.equal(shouldFailover(403), false);
});

test("primary ok -> via primary, fallback untouched", async () => {
  const calls = stub({ "primary.example": () => new Response(okBody, { status: 200 }) });
  const r = await rpc().getMintAccount(MINT);
  assert.equal(r.status, "ok");
  assert.equal(r.http?.via, "primary");
  assert.deepEqual(calls, ["primary.example"]);
});

test("primary 429 -> fallback answers immediately (no 429 retry), via fallback", async () => {
  const calls = stub({
    "primary.example": () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "rate limited for PRIMARYSECRETKEY0000000000" } }), { status: 429 }),
    "fallback.example": () => new Response(okBody, { status: 200 }),
  });
  const r = await rpc().getMintAccount(MINT);
  assert.equal(r.status, "ok");
  assert.equal(r.http?.via, "fallback");
  assert.deepEqual(calls, ["primary.example", "fallback.example"]);
});

test("primary timeout -> fallback", async () => {
  const calls = stub({
    "primary.example": () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    },
    "fallback.example": () => new Response(okBody, { status: 200 }),
  });
  const r = await rpc().getMintAccount(MINT);
  assert.equal(r.http?.via, "fallback");
  assert.deepEqual(calls, ["primary.example", "fallback.example"]);
});

test("primary 400 -> no failover; both failing -> unavailable (fail closed), key scrubbed from errors", async () => {
  let calls = stub({ "primary.example": () => new Response("{}", { status: 400 }) });
  let r = await rpc().getMintAccount(MINT);
  assert.equal(r.status, "unavailable");
  assert.deepEqual(calls, ["primary.example"]);

  calls = stub({
    "primary.example": () => new Response("{}", { status: 503 }),
    "fallback.example": () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "limit, key PRIMARYSECRETKEY0000000000" } }), { status: 429 }),
  });
  r = await rpc().getMintAccount(MINT);
  assert.equal(r.status, "unavailable");
  assert.equal(r.http?.via, "fallback");
  assert.ok(!JSON.stringify(r).includes("PRIMARYSECRETKEY"), "key must not appear in the result");
});
