// Pure evidence statistics for GET /evidence/stats (no I/O; store.ts reads the rows from D1).
// Main view = the stored "collapsed" outcome. Stricter views (Prompt 9) re-derive from the same stored follow-up measurements:
// - liquidity_only: collapsed = liquidity dropped >= 50 % only (route and loss ignored)
// - excl_no_route_at_decision: main definition, decisions whose sell_route rule was BLOCK at decision time left out
//   (their "no sell route" follow-up would be circular)
// - by_source: main definition, split by pool source (new_pools / trending_pools)
import type { Verdict } from "../engine/types.js";
import { COLLAPSE, HORIZONS_H, type HorizonH, type PoolSource } from "../mallory/logic.js";

export const GROUPS: Verdict[] = ["ALLOW", "MANUAL_CONFIRM", "BLOCK"];

export interface HorizonStats {
  horizon_h: HorizonH;
  /** follow-ups stored (ok + unavailable) */
  followed_up: number;
  /** n: follow-ups where the view's outcome is measurable */
  measurable: number;
  collapsed: number;
  /** collapsed / measurable; null when nothing measurable yet */
  collapse_rate: number | null;
  /** follow-ups whose outcome is not measurable in this view (never counted as collapsed) */
  unavailable: number;
}

export interface GroupStats {
  decision: Verdict;
  decisions: number;
  followed_up: number;
  horizons: HorizonStats[];
}

export interface StatsDecisionRow {
  id: number;
  decision: Verdict;
  source: PoolSource;
  reserve_usd_at_decision: number | null;
  rules_json: string;
}

export interface StatsFollowupRow {
  decision_id: number;
  horizon_h: HorizonH;
  reserve_usd: number | null;
  /** 1 / 0 / null as stored */
  collapsed: number | null;
  status: "ok" | "unavailable";
}

export interface StatsView {
  definition: string;
  groups: GroupStats[];
}

export interface EvidenceStats {
  groups: GroupStats[];
  first_decision_at: string | null;
  last_decision_at: string | null;
  liquidity_only: StatsView;
  excl_no_route_at_decision: StatsView & { excluded_decisions: number };
  by_source: { new: StatsView; trending: StatsView };
}

/** Outcome of one follow-up in a view: true / false / null (not measurable). */
type Outcome = (d: StatsDecisionRow, f: StatsFollowupRow) => boolean | null;

const stored: Outcome = (_d, f) => (f.collapsed === null ? null : f.collapsed === 1);

/** Liquidity drop only: needs both reserve values (decision time > 0, follow-up not null). */
export const liquidityOutcome: Outcome = (d, f) => {
  if (d.reserve_usd_at_decision === null || d.reserve_usd_at_decision <= 0 || f.reserve_usd === null) return null;
  return (1 - f.reserve_usd / d.reserve_usd_at_decision) * 100 >= COLLAPSE.reserveDropPct;
};

/** true when the stored rule results say sell_route was BLOCK at decision time (unparseable rules_json → false). */
export function noRouteAtDecision(d: StatsDecisionRow): boolean {
  try {
    const rules = JSON.parse(d.rules_json) as { id?: unknown; result?: unknown }[];
    return Array.isArray(rules) && rules.some((r) => r?.id === "sell_route" && r?.result === "BLOCK");
  } catch {
    return false;
  }
}

const rate = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 10000) / 10000 : null);

function groupStats(decisions: StatsDecisionRow[], followups: StatsFollowupRow[], outcome: Outcome): GroupStats[] {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const fs = followups.filter((f) => byId.has(f.decision_id));
  return GROUPS.map((g) => {
    const mine = fs.filter((f) => byId.get(f.decision_id)!.decision === g);
    return {
      decision: g,
      decisions: decisions.filter((d) => d.decision === g).length,
      followed_up: new Set(mine.map((f) => f.decision_id)).size,
      horizons: HORIZONS_H.map((h) => {
        const at = mine.filter((f) => f.horizon_h === h);
        const outs = at.map((f) => outcome(byId.get(f.decision_id)!, f));
        const measurable = outs.filter((o) => o !== null).length;
        const collapsed = outs.filter((o) => o === true).length;
        return { horizon_h: h, followed_up: at.length, measurable, collapsed, collapse_rate: rate(collapsed, measurable), unavailable: at.length - measurable };
      }),
    };
  });
}

export const MAIN_DEFINITION = `liquidity dropped >= ${COLLAPSE.reserveDropPct}% vs decision time OR no sell route OR round-trip loss > ${COLLAPSE.rtLossPct}%`;

export function computeStats(decisions: StatsDecisionRow[], followups: StatsFollowupRow[], span: { first: string | null; last: string | null }): EvidenceStats {
  const kept = decisions.filter((d) => !noRouteAtDecision(d));
  return {
    groups: groupStats(decisions, followups, stored),
    first_decision_at: span.first,
    last_decision_at: span.last,
    liquidity_only: {
      definition: `collapsed = liquidity dropped >= ${COLLAPSE.reserveDropPct}% vs decision time only (sell route and round-trip loss ignored); n = follow-ups with both liquidity values`,
      groups: groupStats(decisions, followups, liquidityOutcome),
    },
    excl_no_route_at_decision: {
      definition: `main definition; decisions whose sell_route rule was BLOCK at decision time are excluded (their no-route follow-up would be circular)`,
      excluded_decisions: decisions.length - kept.length,
      groups: groupStats(kept, followups, stored),
    },
    by_source: {
      new: { definition: "main definition; pools from CoinGecko new_pools only", groups: groupStats(decisions.filter((d) => d.source === "new"), followups, stored) },
      trending: { definition: "main definition; pools from CoinGecko trending_pools only", groups: groupStats(decisions.filter((d) => d.source === "trending"), followups, stored) },
    },
  };
}
