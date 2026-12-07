// SIMULATION: every snapshot in this file is synthetic test data, NOT real CoinGecko/Jupiter/RPC data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import type { PoolSummary, TokenInfo } from "../src/data/coingecko.js";
import type { JupiterQuote } from "../src/data/jupiter.js";
import type { MintAccount, MintExtension } from "../src/data/solana-rpc.js";
import { policyHash } from "../src/engine/canonical.js";
import { evaluate } from "../src/engine/evaluate.js";
import { TOP_HOLDERS_NOTE, UNLISTED_NOTE } from "../src/engine/rules.js";
import type { Decision, EvidenceSnapshot, Policy, TradeIntent, Verdict } from "../src/engine/types.js";
import { sourcedMissing, sourcedOk, type HttpMeta, type Sourced, type SourceRef } from "../src/lib/sourced.js";

const SIMULATION = true;
const policy: Policy = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", "policy", "default.json"), "utf8"));

const NOW = "2026-12-07T12:00:00.000Z";
const ago = (s: number) => new Date(Date.parse(NOW) - s * 1000).toISOString();
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = "So11111111111111111111111111111111111111112";
const SIM_MINT = "SimuLationMint1111111111111111111111111111";
const SIM_POOL = "SimuLationPooL1111111111111111111111111111";
const ok200: HttpMeta = { httpStatus: 200, durationMs: 1, retried: false };

const ref = (provider: SourceRef["provider"], endpoint: string): SourceRef => ({ provider, endpoint, network: "mainnet" });
const JUP = ref("jupiter", "/swap/v2/order");

function quote(inputMint: string, outputMint: string, inAmount: string, outAmount: string, ammKey = SIM_POOL, swapType = "aggregator"): JupiterQuote {
  return {
    inputMint, outputMint, inAmount, outAmount,
    otherAmountThreshold: outAmount, slippageBps: 0, priceImpactPct: "0", priceImpact: 0,
    routeLabels: ["SimDex"],
    routeLegs: [{ ammKey, label: "SimDex", inputMint, outputMint, percent: 100, bps: 10000 }],
    swapType, router: "sim", mode: "sim", feeBps: 0, inUsdValue: null, outUsdValue: null,
  };
}

interface Opts {
  mint?: string;
  amountUsd?: number;
  priceUsd?: number;
  /** reference price kind; default aggregated (listed coin) */
  priceRef?: "aggregated" | "onchain_fallback";
  reserveUsd?: number | null;
  sellOutUsd?: number | null; // null = no sell route
  sell?: Sourced<JupiterQuote> | null;
  buy?: Sourced<JupiterQuote>;
  quoteAgeS?: number;
  info?: Partial<TokenInfo>;
  infoStatus?: "ok" | "unavailable";
  rpc?: Partial<MintAccount>;
  rpcStatus?: "ok" | "unavailable";
  pools?: PoolSummary[];
}

/** SIMULATION snapshot builder: healthy defaults, override per scenario. */
function snap(o: Opts = {}): { intent: TradeIntent; snapshot: EvidenceSnapshot } {
  const mint = o.mint ?? SIM_MINT;
  const amountUsd = o.amountUsd ?? 1000;
  const inBase = String(amountUsd * 1e6);
  const tokensOut = String(amountUsd * 1e6); // 6 decimals, 1 token = 1 USD
  const qAge = o.quoteAgeS ?? 5;
  const buy = o.buy ?? sourcedOk(quote(USDC, mint, inBase, tokensOut), JUP, ago(qAge), { http: ok200 });
  let sell: Sourced<JupiterQuote> | null;
  if (o.sell !== undefined) sell = o.sell;
  else if (o.sellOutUsd === null) sell = sourcedMissing("unavailable", JUP, ago(qAge), { http: { httpStatus: 400, durationMs: 1, retried: false, error: "http 400: Failed to get quotes" } });
  else sell = sourcedOk(quote(mint, USDC, tokensOut, String(Math.round((o.sellOutUsd ?? amountUsd * 0.995) * 1e6))), JUP, ago(qAge), { http: ok200 });

  const pools: PoolSummary[] = o.pools ?? [
    { address: SIM_POOL, name: "SIM / USDC", dex: "simdex", baseMint: mint, quoteMint: USDC, reserveUsd: o.reserveUsd === undefined ? 10_000_000 : o.reserveUsd, volumeUsdH24: 5_000_000, baseTokenPriceUsd: 1, quoteTokenPriceUsd: 1, createdAt: "2026-01-01T00:00:00Z" },
  ];
  const info: TokenInfo = {
    address: mint, name: "Simulated", symbol: "SIM", decimals: 6,
    mintAuthority: "no", freezeAuthority: "no", isHoneypot: "no",
    holdersCount: 10_000, top10Pct: 20, holdersLastUpdated: ago(3600), gtScore: 80, gtVerified: true, coingeckoCoinId: "simulated-coin",
    ...o.info,
  };
  const rpc: MintAccount = {
    owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", program: "spl-token", tokenProgram: "token",
    mintAuthority: null, freezeAuthority: null, decimals: 6, supply: "1000000000000", isInitialized: true,
    extensions: [], slot: 1, ...o.rpc,
  };
  const snapshot: EvidenceSnapshot = {
    schema_version: "1",
    simulation: SIMULATION,
    mint,
    collectedAt: ago(1),
    price: (o.priceRef ?? "aggregated") === "aggregated"
      ? sourcedOk({ priceUsd: o.priceUsd ?? 1, reference: "aggregated" as const, coinId: "simulated-coin" }, ref("coingecko", "/simple/price"), ago(10), { observedAt: ago(30), http: ok200 })
      : sourcedOk({ priceUsd: o.priceUsd ?? 1, reference: "onchain_fallback" as const, coinId: null }, ref("coingecko", "/onchain/simple/networks/solana/token_price/{mint}"), ago(10), { http: ok200 }),
    pools: sourcedOk(pools, ref("coingecko", "/onchain/networks/solana/tokens/{mint}/pools"), ago(10), { http: ok200 }),
    roundTrip: { amountUsd, buy, sell },
    tokenInfo: o.infoStatus === "unavailable"
      ? sourcedMissing("unavailable", ref("coingecko", "/onchain/networks/solana/tokens/{mint}/info"), ago(10))
      : sourcedOk(info, ref("coingecko", "/onchain/networks/solana/tokens/{mint}/info"), ago(10), { observedAt: info.holdersLastUpdated ?? undefined as never, http: ok200 }),
    mintAccount: o.rpcStatus === "unavailable"
      ? sourcedMissing("unavailable", ref("solana-rpc", "getAccountInfo(jsonParsed)"), ago(2), { http: { httpStatus: null, durationMs: 10000, retried: false, error: "timeout" } })
      : sourcedOk(rpc, ref("solana-rpc", "getAccountInfo(jsonParsed)"), ago(2), { http: ok200 }),
  };
  return { intent: { mint, side: "buy", amountUsd }, snapshot };
}

async function run(o: Opts = {}): Promise<Decision> {
  const { intent, snapshot } = snap(o);
  return evaluate(intent, snapshot, policy, NOW);
}
function rule(d: Decision, id: string) {
  const r = d.rules.find((x) => x.id === id);
  assert.ok(r, `rule ${id} missing`);
  return r;
}
function expectRule(d: Decision, id: string, result: Verdict) {
  assert.equal(rule(d, id).result, result, `${id}: ${JSON.stringify(rule(d, id))}`);
}
const ext = (extension: string, state: unknown = {}): MintExtension => ({ extension, state });
const T22 = { owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", program: "spl-token-2022", tokenProgram: "token-2022" as const };

describe("engine matrix (SIMULATION data)", () => {
  it("1. deep liquidity, low loss -> ALLOW", async () => {
    const d = await run();
    assert.equal(d.simulation, true);
    assert.equal(d.decision, "ALLOW", JSON.stringify(d.rules.filter((r) => r.result !== "ALLOW")));
    expectRule(d, "round_trip_loss", "ALLOW");
  });

  it("2. no sell route -> BLOCK (sell_route)", async () => {
    const d = await run({ sellOutUsd: null });
    assert.equal(d.decision, "BLOCK");
    expectRule(d, "sell_route", "BLOCK");
    expectRule(d, "age_quote", "ALLOW"); // a no-route answer is evidence, not stale data
  });

  it("3. round-trip loss 5% -> MANUAL_CONFIRM", async () => {
    const d = await run({ sellOutUsd: 950 });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "round_trip_loss", "MANUAL_CONFIRM");
    assert.equal(rule(d, "round_trip_loss").observed, 5);
  });

  it("4. round-trip loss 25% -> BLOCK", async () => {
    const d = await run({ sellOutUsd: 750 });
    assert.equal(d.decision, "BLOCK");
    expectRule(d, "round_trip_loss", "BLOCK");
  });

  it("5. trade/liquidity 15% -> BLOCK", async () => {
    const d = await run({ reserveUsd: 1000 / 0.15 });
    assert.equal(d.decision, "BLOCK");
    expectRule(d, "trade_to_liquidity", "BLOCK");
    assert.equal((rule(d, "trade_to_liquidity").observed as any).method, "routed_pool");
  });

  it("6. price deviation 3% -> MANUAL_CONFIRM", async () => {
    const d = await run({ priceUsd: 1 / 1.03 });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "price_deviation", "MANUAL_CONFIRM");
  });

  it("7. sources disagree (ratio <= 2% but loss > 3%) -> MANUAL_CONFIRM", async () => {
    const d = await run({ sellOutUsd: 960 });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "source_disagreement", "MANUAL_CONFIRM");
    assert.match(rule(d, "source_disagreement").reason, /sources disagree/);
  });

  it("8. freeze authority, not allowlisted -> BLOCK", async () => {
    const d = await run({ rpc: { freezeAuthority: "SimFreezeAuth111111111111111111111111111111" } });
    assert.equal(d.decision, "BLOCK");
    expectRule(d, "freeze_authority", "BLOCK");
  });

  it("9. freeze authority on allowlisted USDC -> rule ALLOW", async () => {
    const d = await run({ mint: USDC, rpc: { freezeAuthority: "SimFreezeAuth111111111111111111111111111111" } });
    expectRule(d, "freeze_authority", "ALLOW");
    assert.equal((rule(d, "freeze_authority").observed as any).allowlisted, true);
  });

  it("10. mint authority -> MANUAL_CONFIRM", async () => {
    const d = await run({ rpc: { mintAuthority: "SimMintAuth11111111111111111111111111111111" } });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "mint_authority", "MANUAL_CONFIRM");
  });

  it("11a. transferHook (active) -> MANUAL_CONFIRM", async () => {
    const d = await run({ rpc: { ...T22, extensions: [ext("transferHook", { authority: "A1", programId: "P1" })] } });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "t22_transfer_hook", "MANUAL_CONFIRM");
  });

  it("11b. transferHook with programId and authority null -> rule ALLOW", async () => {
    const d = await run({ rpc: { ...T22, extensions: [ext("transferHook", { authority: null, programId: null })] } });
    expectRule(d, "t22_transfer_hook", "ALLOW");
  });

  it("11c. transferHook programId null but authority set -> MANUAL_CONFIRM", async () => {
    const d = await run({ rpc: { ...T22, extensions: [ext("transferHook", { authority: "A1", programId: null })] } });
    expectRule(d, "t22_transfer_hook", "MANUAL_CONFIRM");
  });

  it("11d. nonTransferable -> BLOCK", async () => {
    const d = await run({ rpc: { ...T22, extensions: [ext("nonTransferable")] } });
    assert.equal(d.decision, "BLOCK");
    expectRule(d, "t22_non_transferable", "BLOCK");
  });

  it("11e. metadata extensions are benign; unknown extension -> MANUAL_CONFIRM", async () => {
    const benign = await run({ rpc: { ...T22, extensions: [ext("metadataPointer"), ext("tokenMetadata")] } });
    assert.equal(benign.decision, "ALLOW");
    const unknown = await run({ rpc: { ...T22, extensions: [ext("confidentialTransferMint")] } });
    expectRule(unknown, "t22_unknown_extension", "MANUAL_CONFIRM");
  });

  it("11f. transfer fee 5% -> MANUAL_CONFIRM, 12% -> BLOCK; permanentDelegate -> MANUAL_CONFIRM", async () => {
    const fee = (bps: number) => ext("transferFeeConfig", { olderTransferFee: { transferFeeBasisPoints: 0 }, newerTransferFee: { transferFeeBasisPoints: bps } });
    expectRule(await run({ rpc: { ...T22, extensions: [fee(500)] } }), "t22_transfer_fee", "MANUAL_CONFIRM");
    expectRule(await run({ rpc: { ...T22, extensions: [fee(1200)] } }), "t22_transfer_fee", "BLOCK");
    expectRule(await run({ rpc: { ...T22, extensions: [ext("permanentDelegate", { delegate: "D1" })] } }), "t22_permanent_delegate", "MANUAL_CONFIRM");
  });

  it("12. top-10 share 70% -> MANUAL_CONFIRM, with Beta note", async () => {
    const d = await run({ info: { top10Pct: 70 } });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "top10_holders", "MANUAL_CONFIRM");
    assert.ok(rule(d, "top10_holders").reason.includes(TOP_HOLDERS_NOTE));
  });

  it("12b. top-10 share 70% on exempt SOL / USDC / USDT -> rule ALLOW, note kept", async () => {
    for (const mint of [SOL, USDC, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]) {
      const d = await run({ mint, info: { top10Pct: 70 } });
      expectRule(d, "top10_holders", "ALLOW");
      assert.equal((rule(d, "top10_holders").observed as any).exempt, true);
      assert.ok(rule(d, "top10_holders").reason.includes(TOP_HOLDERS_NOTE));
    }
  });

  it("12c. top-10 share unknown (non-exempt) -> MANUAL_CONFIRM", async () => {
    expectRule(await run({ info: { top10Pct: null } }), "top10_holders", "MANUAL_CONFIRM");
  });

  it("13. stale quote (90 s) -> MANUAL_CONFIRM", async () => {
    const d = await run({ quoteAgeS: 90 });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "age_quote", "MANUAL_CONFIRM");
    assert.equal(rule(d, "age_quote").ageSeconds, 90);
  });

  it("14a. Jupiter buy timeout -> never ALLOW", async () => {
    const buy = sourcedMissing<JupiterQuote>("unavailable", JUP, ago(1), { http: { httpStatus: null, durationMs: 10000, retried: false, error: "timeout" } });
    const d = await run({ buy, sell: null });
    assert.notEqual(d.decision, "ALLOW");
    expectRule(d, "sell_route", "MANUAL_CONFIRM");
  });

  it("14b. Jupiter sell timeout / 429 is not a no-route BLOCK, but never ALLOW", async () => {
    for (const http of [
      { httpStatus: null, durationMs: 10000, retried: false, error: "timeout" },
      { httpStatus: 429, durationMs: 10, retried: true, error: "http 429" },
    ]) {
      const sell = sourcedMissing<JupiterQuote>("unavailable", JUP, ago(1), { http });
      const d = await run({ sell });
      assert.notEqual(d.decision, "ALLOW");
      expectRule(d, "sell_route", "MANUAL_CONFIRM");
    }
  });

  it("15. CoinGecko unknown + RPC unavailable -> MANUAL_CONFIRM", async () => {
    const d = await run({ info: { mintAuthority: "unknown", freezeAuthority: "unknown" }, rpcStatus: "unavailable" });
    assert.equal(d.decision, "MANUAL_CONFIRM");
    expectRule(d, "freeze_authority", "MANUAL_CONFIRM");
    expectRule(d, "mint_authority", "MANUAL_CONFIRM");
  });

  it("15b. CoinGecko unknown but RPC definite -> RPC wins, no conflict", async () => {
    const d = await run({ info: { mintAuthority: "unknown", freezeAuthority: "unknown" } });
    expectRule(d, "freeze_authority", "ALLOW");
    expectRule(d, "mint_authority", "ALLOW");
  });

  it("15c. honeypot: yes -> BLOCK; unknown + good exit -> ALLOW; unknown + no sell quote -> MANUAL_CONFIRM", async () => {
    expectRule(await run({ info: { isHoneypot: "yes" } }), "honeypot", "BLOCK");
    expectRule(await run({ info: { isHoneypot: "unknown" } }), "honeypot", "ALLOW");
    const sell = sourcedMissing<JupiterQuote>("unavailable", JUP, ago(1), { http: { httpStatus: null, durationMs: 1, retried: false, error: "timeout" } });
    expectRule(await run({ info: { isHoneypot: "unknown" }, sell }), "honeypot", "MANUAL_CONFIRM");
  });

  it("17. listed token: aggregated reference price -> price_deviation ALLOW, decision ALLOW", async () => {
    const d = await run({ priceUsd: 1.005 });
    assert.equal(d.decision, "ALLOW");
    const r = rule(d, "price_deviation");
    assert.equal(r.result, "ALLOW");
    assert.equal((r.observed as { reference: string }).reference, "aggregated");
    assert.match(r.sourceEndpoint, /^coingecko:\/simple\/price vs /);
    assert.equal(r.ageSeconds, 30); // age from last_updated_at, not fetch time
  });

  it("18. unlisted token: onchain_fallback reference, reason says observed time unknown", async () => {
    const d = await run({ priceRef: "onchain_fallback", info: { coingeckoCoinId: null } });
    const r = rule(d, "price_deviation");
    assert.equal(r.result, "ALLOW");
    assert.equal((r.observed as { reference: string }).reference, "onchain_fallback");
    assert.ok(r.reason.includes(UNLISTED_NOTE), r.reason);
    assert.match(r.sourceEndpoint, /token_price/);
  });

  it("16. same input + same policy twice -> identical Decision and policy_hash", async () => {
    const { intent, snapshot } = snap({ sellOutUsd: 950 });
    const a = await evaluate(intent, snapshot, policy, NOW);
    const b = await evaluate(structuredClone(intent), structuredClone(snapshot), structuredClone(policy), NOW);
    assert.deepEqual(a, b);
    assert.equal(a.policy_hash, b.policy_hash);
    assert.match(a.policy_hash, /^[0-9a-f]{64}$/);
    const changed = structuredClone(policy);
    changed.rules.round_trip_loss_pct.allow_max = 4;
    assert.notEqual(await policyHash(changed), a.policy_hash);
  });
});

describe("pool selection (SIMULATION data)", () => {
  const fakeDeep: PoolSummary = { address: "SimFakeDeepPooL111111111111111111111111111", name: "FAKE / SIM", dex: "x", baseMint: SIM_MINT, quoteMint: SOL, reserveUsd: 2_000_000_000, volumeUsdH24: 1_000, baseTokenPriceUsd: 1, quoteTokenPriceUsd: 1, createdAt: null };
  const realPool: PoolSummary = { address: "SimRealPooL1111111111111111111111111111111", name: "SIM / USDC", dex: "y", baseMint: SIM_MINT, quoteMint: USDC, reserveUsd: 20_000, volumeUsdH24: 900_000, baseTokenPriceUsd: 1, quoteTokenPriceUsd: 1, createdAt: null };

  it("RFQ route -> fallback_top_volume, never the highest reserve", async () => {
    const buy = sourcedOk(quote(USDC, SIM_MINT, "1000000000", "1000000000", "SimRfqMaker1111111111111111111111111111111", "rfq"), JUP, ago(5), { http: ok200 });
    const d = await run({ buy, pools: [fakeDeep, realPool] });
    const obs = rule(d, "trade_to_liquidity").observed as any;
    assert.equal(obs.method, "fallback_top_volume");
    assert.equal(obs.pool, realPool.address);
    expectRule(d, "trade_to_liquidity", "MANUAL_CONFIRM"); // 1000 / 20000 = 5%
  });

  it("route through a CoinGecko pool -> routed_pool", async () => {
    const buy = sourcedOk(quote(USDC, SIM_MINT, "1000000000", "1000000000", realPool.address), JUP, ago(5), { http: ok200 });
    const d = await run({ buy, pools: [fakeDeep, realPool] });
    assert.equal((rule(d, "trade_to_liquidity").observed as any).method, "routed_pool");
  });

  it("null reserve -> ratio unknown -> MANUAL_CONFIRM", async () => {
    expectRule(await run({ reserveUsd: null }), "trade_to_liquidity", "MANUAL_CONFIRM");
  });
});
