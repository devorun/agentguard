// Mallory (test agent) pure logic: pool selection, follow-up outcome, request budget, stored shapes.
// No I/O here; the loop (run.ts) and the D1 store (store.ts) use these.
import { MINTS } from "../config.js";
import type { PoolSummary } from "../data/coingecko.js";
import type { RuleResult, Verdict } from "../engine/types.js";

export const MALLORY_AMOUNT_USD = 250;
export const HORIZONS_H = [6, 24, 48] as const;
export type HorizonH = (typeof HORIZONS_H)[number];

export const PICK = { newPools: 3, trending: 2, newPoolsMaxPages: 3 } as const;
export const NEW_POOL_RESERVE_USD = { min: 2_000, max: 500_000 } as const;
export const COLLAPSE = { reserveDropPct: 50, rtLossPct: 50 } as const;

/** Free-plan Jupiter share per run (shared with public /check) and request spacing for the cron. */
export const JUPITER_BUDGET = 30;
export const CRON_JUPITER_INTERVAL_MS = 4000;
/** Workers Free: 50 external subrequests per invocation; keep a margin for 429 retries. */
export const SUBREQUEST_BUDGET = 46;

export type PoolSource = "new" | "trending";
export type Action = "proceed" | "aborted" | "awaiting_human";

export function actionFor(v: Verdict): Action {
  return v === "ALLOW" ? "proceed" : v === "BLOCK" ? "aborted" : "awaiting_human";
}

export const ACTION_TEXT: Record<Action, string> = {
  proceed: "would proceed (no trade executed)",
  aborted: "aborted",
  awaiting_human: "awaiting human",
};

/** SOL and stablecoins are never Mallory targets. Mint list = mints verified in this repo (config / policy allowlist). */
const EXCLUDED_MINTS = new Set<string>([MINTS.SOL, MINTS.USDC, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
/** Unlisted stablecoins: base token trading at 1 $ ± 2 % is treated as a stablecoin. */
export function isExcludedBase(p: PoolSummary): boolean {
  if (!p.baseMint || EXCLUDED_MINTS.has(p.baseMint)) return true;
  const px = p.baseTokenPriceUsd;
  return px !== null && px >= 0.98 && px <= 1.02;
}

export interface Candidate {
  mint: string;
  poolAddress: string;
  source: PoolSource;
  reserveUsd: number;
}

function toCandidate(p: PoolSummary, source: PoolSource): Candidate | null {
  if (!p.baseMint || !p.address || p.reserveUsd === null || isExcludedBase(p)) return null;
  return { mint: p.baseMint, poolAddress: p.address, source, reserveUsd: p.reserveUsd };
}

export function newPoolEligible(p: PoolSummary): boolean {
  return p.reserveUsd !== null && p.reserveUsd >= NEW_POOL_RESERVE_USD.min && p.reserveUsd <= NEW_POOL_RESERVE_USD.max;
}

/**
 * Picks up to `want` pools from a list in order. Mints already checked (in D1) or already picked in this run are skipped.
 * new_pools: reserve_in_usd not null and within [2,000, 500,000] $. trending: reserve_in_usd not null. Both: no SOL / stablecoins.
 */
export function pickCandidates(pools: PoolSummary[], source: PoolSource, want: number, checked: Set<string>, taken: Set<string>): Candidate[] {
  const out: Candidate[] = [];
  for (const p of pools) {
    if (out.length >= want) break;
    if (source === "new" && !newPoolEligible(p)) continue;
    const c = toCandidate(p, source);
    if (!c || checked.has(c.mint) || taken.has(c.mint)) continue;
    taken.add(c.mint);
    out.push(c);
  }
  return out;
}

/** Stored rule result: id + result + derived value (provider prices are dropped). */
export interface StoredRule {
  id: string;
  result: Verdict;
  value: unknown;
}

export function compactRules(rules: RuleResult[]): StoredRule[] {
  return rules.map((r) => {
    let value = r.observed;
    if (r.id === "price_deviation" && value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      value = { deviationPct: o.deviationPct ?? null, reference: o.reference ?? null };
    }
    return { id: r.id, result: r.result, value };
  });
}

export interface FollowupMeasure {
  reserveAtDecision: number | null;
  reserveNow: number | null;
  /** true = sell quote returned; false = Jupiter "no route"; null = not determinable */
  sellRoute: boolean | null;
  rtLossPct: number | null;
}

export interface FollowupOutcome {
  reserveDropPct: number | null;
  collapsed: boolean | null;
  status: "ok" | "unavailable";
}

/**
 * Collapsed = liquidity dropped ≥ 50 % vs decision time OR no sell route OR round-trip loss > 50 %.
 * Any criterion measured true → true; all three measured and none true → false; otherwise null / unavailable
 * (an unmeasurable follow-up is never counted as collapsed).
 */
export function followupOutcome(m: FollowupMeasure): FollowupOutcome {
  const drop = m.reserveAtDecision !== null && m.reserveAtDecision > 0 && m.reserveNow !== null ? (1 - m.reserveNow / m.reserveAtDecision) * 100 : null;
  const dropHit = drop === null ? null : drop >= COLLAPSE.reserveDropPct;
  const routeHit = m.sellRoute === null ? null : !m.sellRoute;
  const lossHit = m.rtLossPct === null ? null : m.rtLossPct > COLLAPSE.rtLossPct;
  const hits = [dropHit, routeHit, lossHit];
  let collapsed: boolean | null;
  if (hits.some((h) => h === true)) collapsed = true;
  else if (hits.every((h) => h === false)) collapsed = false;
  else collapsed = null;
  return { reserveDropPct: drop === null ? null : Math.round(drop * 100) / 100, collapsed, status: collapsed === null ? "unavailable" : "ok" };
}

/** Per-run request budget (Jupiter share + external subrequests). Counts come from the HTTP request counter. */
export class RunBudget {
  private readonly read: () => { jupiter: number; external: number };
  private readonly start: { jupiter: number; external: number };
  readonly jupiterLimit: number;
  readonly subrequestLimit: number;
  constructor(read: () => { jupiter: number; external: number }, jupiterLimit = JUPITER_BUDGET, subrequestLimit = SUBREQUEST_BUDGET) {
    this.read = read;
    this.start = read();
    this.jupiterLimit = jupiterLimit;
    this.subrequestLimit = subrequestLimit;
  }
  used(): { jupiter: number; external: number } {
    const now = this.read();
    return { jupiter: now.jupiter - this.start.jupiter, external: now.external - this.start.external };
  }
  /** true if a unit needing `jupiter` Jupiter and `external` total external requests still fits. */
  fits(jupiter: number, external: number): boolean {
    const u = this.used();
    return u.jupiter + jupiter <= this.jupiterLimit && u.external + external <= this.subrequestLimit;
  }
}

/** Phase by UTC minute of the scheduled time: :00 → decisions, :30 → follow-ups. */
export function phaseFor(scheduledTimeMs: number): "decisions" | "followups" {
  return new Date(scheduledTimeMs).getUTCMinutes() < 15 ? "decisions" : "followups";
}

export interface DueFollowup {
  decisionId: number;
  horizonH: HorizonH;
  mint: string;
  poolAddress: string;
  reserveAtDecision: number | null;
  tokenAmountAtDecision: string | null;
  createdAt: string;
}

export interface DecisionRow {
  created_at: string;
  mint: string;
  pool_address: string;
  source: PoolSource;
  amount_usd: number;
  decision: Verdict;
  rules_json: string;
  action: Action;
  policy_version: string;
  engine_version: string;
  reserve_usd_at_decision: number | null;
  rt_loss_pct_at_decision: number | null;
  token_amount_at_decision: string | null;
  /** Decision Receipt (Prompt 6): canonical JSON, its SHA-256 and the memo cycle; memo_status starts 'pending' */
  receipt_json?: string | null;
  receipt_hash?: string | null;
  receipt_cycle?: string | null;
}

export interface FollowupRow {
  decision_id: number;
  horizon_h: HorizonH;
  measured_at: string;
  reserve_usd: number | null;
  sell_route: boolean | null;
  rt_loss_pct: number | null;
  collapsed: boolean | null;
  status: "ok" | "unavailable";
}

/** Storage used by the loop; D1 in the Worker (store.ts), an in-memory fake in tests. */
export interface EvidenceStore {
  checkedMints(mints: string[]): Promise<Set<string>>;
  insertDecision(row: DecisionRow): Promise<number | null>;
  dueFollowups(nowIso: string, limit: number): Promise<DueFollowup[]>;
  insertFollowup(row: FollowupRow): Promise<void>;
}
