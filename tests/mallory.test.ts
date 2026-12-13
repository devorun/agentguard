// Mallory loop logic: pool selection filter, collapse computation, unavailable handling, request budget.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PoolSummary } from "../src/data/coingecko.ts";
import { actionFor, compactRules, followupOutcome, phaseFor, pickCandidates, RunBudget } from "../src/mallory/logic.ts";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const pool = (o: Partial<PoolSummary>): PoolSummary => ({
  address: "P" + Math.random().toString(36).slice(2, 10),
  name: null,
  dex: null,
  baseMint: "MintA",
  quoteMint: SOL,
  reserveUsd: 10_000,
  volumeUsdH24: 1,
  baseTokenPriceUsd: 0.0001,
  quoteTokenPriceUsd: 130,
  createdAt: null,
  ...o,
});

test("new pools: reserve must be non-null and within 2,000..500,000 $", () => {
  const pools = [
    pool({ baseMint: "nullRes", reserveUsd: null }),
    pool({ baseMint: "low", reserveUsd: 1999 }),
    pool({ baseMint: "high", reserveUsd: 500_001 }),
    pool({ baseMint: "min", reserveUsd: 2000 }),
    pool({ baseMint: "max", reserveUsd: 500_000 }),
    pool({ baseMint: "mid", reserveUsd: 40_000 }),
  ];
  const got = pickCandidates(pools, "new", 3, new Set(), new Set()).map((c) => c.mint);
  assert.deepEqual(got, ["min", "max", "mid"]);
});

test("selection skips checked mints, duplicates in the run, SOL, stablecoins; stops at want", () => {
  const taken = new Set<string>();
  const pools = [
    pool({ baseMint: SOL }),
    pool({ baseMint: USDC }),
    pool({ baseMint: "unlistedStable", baseTokenPriceUsd: 1.001 }),
    pool({ baseMint: "seen" }),
    pool({ baseMint: "A" }),
    pool({ baseMint: "A" }),
    pool({ baseMint: "B" }),
    pool({ baseMint: "C" }),
  ];
  const got = pickCandidates(pools, "trending", 2, new Set(["seen"]), taken);
  assert.deepEqual(got.map((c) => c.mint), ["A", "B"]);
  // a later list in the same run does not repeat a taken mint
  assert.deepEqual(pickCandidates([pool({ baseMint: "A" }), pool({ baseMint: "D" })], "new", 3, new Set(), taken).map((c) => c.mint), ["D"]);
});

test("trending pools: any non-null reserve (no band), null reserve skipped", () => {
  const got = pickCandidates([pool({ baseMint: "x", reserveUsd: null }), pool({ baseMint: "big", reserveUsd: 5_000_000 })], "trending", 2, new Set(), new Set());
  assert.deepEqual(got.map((c) => c.mint), ["big"]);
});

test("collapsed: reserve drop >= 50 %, no sell route, or round-trip loss > 50 %", () => {
  const base = { reserveAtDecision: 10_000, reserveNow: 9_000, sellRoute: true, rtLossPct: 5 };
  assert.deepEqual(followupOutcome(base), { reserveDropPct: 10, collapsed: false, status: "ok" });
  assert.equal(followupOutcome({ ...base, reserveNow: 5_000 }).collapsed, true); // exactly 50 %
  assert.equal(followupOutcome({ ...base, reserveNow: 5_001 }).collapsed, false);
  assert.equal(followupOutcome({ ...base, sellRoute: false, rtLossPct: null }).collapsed, true);
  assert.equal(followupOutcome({ ...base, rtLossPct: 50 }).collapsed, false);
  assert.equal(followupOutcome({ ...base, rtLossPct: 50.01 }).collapsed, true);
});

test("one measured hit is enough even if other criteria are unknown", () => {
  const o = followupOutcome({ reserveAtDecision: 10_000, reserveNow: 1_000, sellRoute: null, rtLossPct: null });
  assert.equal(o.collapsed, true);
  assert.equal(o.status, "ok");
});

test("unmeasurable follow-up is unavailable and NOT counted as collapsed", () => {
  for (const m of [
    { reserveAtDecision: 10_000, reserveNow: null, sellRoute: true, rtLossPct: 2 },
    { reserveAtDecision: null, reserveNow: 9_000, sellRoute: true, rtLossPct: 2 },
    { reserveAtDecision: 10_000, reserveNow: 9_000, sellRoute: null, rtLossPct: null },
    { reserveAtDecision: 10_000, reserveNow: 9_000, sellRoute: true, rtLossPct: null },
  ]) {
    const o = followupOutcome(m);
    assert.equal(o.collapsed, null, JSON.stringify(m));
    assert.equal(o.status, "unavailable");
  }
});

test("run budget: 30 Jupiter and the subrequest cap are never exceeded", () => {
  const c = { jupiter: 100, external: 200 }; // counters are process-wide; the budget counts from its start
  const b = new RunBudget(() => ({ ...c }), 30, 46);
  let units = 0;
  while (b.fits(2, 2)) {
    c.jupiter += 2;
    c.external += 2;
    units++;
  }
  assert.equal(units, 15);
  assert.equal(b.used().jupiter, 30);
  const b2 = new RunBudget(() => ({ ...c }), 30, 46);
  let decisions = 0;
  while (b2.fits(2, 6)) {
    c.jupiter += 2;
    c.external += 6;
    decisions++;
  }
  assert.equal(decisions, 7); // 7 × 6 = 42 ≤ 46 external
  assert.ok(b2.used().external <= 46 && b2.used().jupiter <= 30);
});

test("actions and phases", () => {
  assert.equal(actionFor("ALLOW"), "proceed");
  assert.equal(actionFor("BLOCK"), "aborted");
  assert.equal(actionFor("MANUAL_CONFIRM"), "awaiting_human");
  assert.equal(phaseFor(Date.parse("2026-12-13T12:00:00Z")), "decisions");
  assert.equal(phaseFor(Date.parse("2026-12-13T12:30:00Z")), "followups");
});

test("stored rules drop provider prices from price_deviation", () => {
  const r = compactRules([
    { id: "price_deviation", result: "ALLOW", observed: { deviationPct: 0.5, jupiterImpliedUsd: 1, coingeckoUsd: 1, reference: "aggregated" }, limit: "", sourceEndpoint: "", ageSeconds: 1, reason: "" },
    { id: "round_trip_loss", result: "BLOCK", observed: 12.5, limit: "", sourceEndpoint: "", ageSeconds: 1, reason: "" },
  ]);
  assert.deepEqual(r, [
    { id: "price_deviation", result: "ALLOW", value: { deviationPct: 0.5, reference: "aggregated" } },
    { id: "round_trip_loss", result: "BLOCK", value: 12.5 },
  ]);
});

test("/evidence/recent row: id + receipt status exposed, triggered rules without values, pre-receipt rows null", async () => {
  const { toRecentDecision } = await import("../src/evidence/store.ts");
  const rules = JSON.stringify([
    { id: "sell_route", result: "BLOCK", value: { route: null } },
    { id: "round_trip_loss", result: "ALLOW", value: 1.2 },
  ]);
  const base = { id: 12, created_at: "2026-12-13T12:06:23.626Z", mint: SOL, source: "new", decision: "BLOCK" as const, action: "aborted", rules_json: rules };
  const row = toRecentDecision({ ...base, memo_status: "confirmed", memo_signature: "sig1" });
  assert.equal(row.id, "12");
  assert.equal(row.memo_status, "confirmed");
  assert.equal(row.memo_signature, "sig1");
  assert.deepEqual(row.triggered_rules, [{ id: "sell_route", result: "BLOCK" }]);
  assert.ok(!JSON.stringify(row).includes("value"));
  const old = toRecentDecision({ ...base, id: 1, memo_status: null, memo_signature: null, rules_json: "not json" });
  assert.equal(old.memo_status, null);
  assert.deepEqual(old.triggered_rules, []);
});
