// Evidence statistics: main view keeps its old semantics; stricter views (liquidity only, no-route exclusion, by source).
import assert from "node:assert/strict";
import { test } from "node:test";
import { computeStats, noRouteAtDecision, type StatsDecisionRow, type StatsFollowupRow } from "../src/evidence/stats.ts";

const rules = (sellRoute: "ALLOW" | "BLOCK" | "MANUAL_CONFIRM", extra: { id: string; result: string }[] = []) =>
  JSON.stringify([{ id: "sell_route", result: sellRoute, value: null }, ...extra.map((e) => ({ ...e, value: null }))]);

const D = (id: number, decision: StatsDecisionRow["decision"], source: StatsDecisionRow["source"], reserve: number | null, sell: "ALLOW" | "BLOCK" | "MANUAL_CONFIRM" = "ALLOW"): StatsDecisionRow => ({
  id,
  decision,
  source,
  reserve_usd_at_decision: reserve,
  rules_json: rules(sell),
});
const F = (decision_id: number, horizon_h: 6 | 24 | 48, reserve_usd: number | null, collapsed: 0 | 1 | null): StatsFollowupRow => ({
  decision_id,
  horizon_h,
  reserve_usd,
  collapsed,
  status: collapsed === null ? "unavailable" : "ok",
});

const decisions = [
  D(1, "BLOCK", "new", 10_000, "BLOCK"), // no route at decision; follow-up collapsed by route only (liquidity -10 %)
  D(2, "BLOCK", "new", 10_000), // liquidity -60 %
  D(3, "BLOCK", "trending", 10_000), // fine
  D(4, "ALLOW", "trending", 50_000), // fine
  D(5, "MANUAL_CONFIRM", "new", null), // no reserve at decision: liquidity not measurable; collapsed by loss
  D(6, "MANUAL_CONFIRM", "trending", 20_000), // unavailable follow-up
];
const followups = [F(1, 6, 9_000, 1), F(2, 6, 4_000, 1), F(3, 6, 9_500, 0), F(4, 6, 49_000, 0), F(5, 6, 1_000, 1), F(6, 6, null, null), F(2, 24, 3_000, 1)];
const s = computeStats(decisions, followups, { first: "a", last: "b" });
const g = (groups: typeof s.groups, v: string) => groups.find((x) => x.decision === v)!;
const h = (groups: typeof s.groups, v: string, hz: number) => g(groups, v).horizons.find((x) => x.horizon_h === hz)!;

test("main view: stored collapsed, unavailable never counted", () => {
  assert.deepEqual(h(s.groups, "BLOCK", 6), { horizon_h: 6, followed_up: 3, measurable: 3, collapsed: 2, collapse_rate: 0.6667, unavailable: 0 });
  assert.deepEqual(h(s.groups, "MANUAL_CONFIRM", 6), { horizon_h: 6, followed_up: 2, measurable: 1, collapsed: 1, collapse_rate: 1, unavailable: 1 });
  assert.equal(h(s.groups, "ALLOW", 6).collapse_rate, 0);
  assert.equal(h(s.groups, "ALLOW", 48).collapse_rate, null);
  assert.equal(g(s.groups, "BLOCK").decisions, 3);
  assert.equal(g(s.groups, "BLOCK").followed_up, 3);
  assert.equal(s.first_decision_at, "a");
});

test("liquidity_only: only a >= 50 % liquidity drop counts; missing reserve is not measurable", () => {
  const L = s.liquidity_only.groups;
  assert.deepEqual(h(L, "BLOCK", 6), { horizon_h: 6, followed_up: 3, measurable: 3, collapsed: 1, collapse_rate: 0.3333, unavailable: 0 });
  assert.deepEqual(h(L, "MANUAL_CONFIRM", 6), { horizon_h: 6, followed_up: 2, measurable: 0, collapsed: 0, collapse_rate: null, unavailable: 2 });
  assert.equal(h(L, "BLOCK", 24).collapsed, 1);
});

test("liquidity_only: exactly -50 % counts as collapsed", () => {
  const x = computeStats([D(1, "ALLOW", "new", 100)], [F(1, 6, 50, 1)], { first: null, last: null });
  assert.equal(h(x.liquidity_only.groups, "ALLOW", 6).collapsed, 1);
  const y = computeStats([D(1, "ALLOW", "new", 100)], [F(1, 6, 50.01, 0)], { first: null, last: null });
  assert.equal(h(y.liquidity_only.groups, "ALLOW", 6).collapsed, 0);
});

test("excl_no_route_at_decision: decisions with sell_route BLOCK are left out", () => {
  const E = s.excl_no_route_at_decision;
  assert.equal(E.excluded_decisions, 1);
  assert.equal(g(E.groups, "BLOCK").decisions, 2);
  assert.deepEqual(h(E.groups, "BLOCK", 6), { horizon_h: 6, followed_up: 2, measurable: 2, collapsed: 1, collapse_rate: 0.5, unavailable: 0 });
  assert.equal(g(E.groups, "ALLOW").decisions, 1);
});

test("by_source: new and trending computed separately", () => {
  const N = s.by_source.new.groups;
  const T = s.by_source.trending.groups;
  assert.equal(g(N, "BLOCK").decisions, 2);
  assert.equal(h(N, "BLOCK", 6).collapse_rate, 1);
  assert.equal(g(T, "BLOCK").decisions, 1);
  assert.equal(h(T, "BLOCK", 6).collapse_rate, 0);
  assert.equal(g(N, "ALLOW").decisions, 0);
  assert.equal(h(N, "ALLOW", 6).collapse_rate, null);
});

test("noRouteAtDecision: only sell_route BLOCK; MANUAL_CONFIRM (timeout) and bad JSON are not", () => {
  assert.equal(noRouteAtDecision(D(1, "BLOCK", "new", 1, "BLOCK")), true);
  assert.equal(noRouteAtDecision(D(1, "MANUAL_CONFIRM", "new", 1, "MANUAL_CONFIRM")), false);
  assert.equal(noRouteAtDecision({ ...D(1, "BLOCK", "new", 1), rules_json: "{" }), false);
  assert.equal(noRouteAtDecision({ ...D(1, "BLOCK", "new", 1), rules_json: rules("ALLOW", [{ id: "round_trip_loss", result: "BLOCK" }]) }), false);
});
