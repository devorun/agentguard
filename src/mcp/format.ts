// MCP tool output shaping (pure; no I/O, no Workers types).
// Only derived values leave this module: provider prices and reserves are dropped (TASARIM §11).
import type { Decision, RuleResult, Verdict } from "../engine/types.js";
import type { ReceiptInfo } from "../receipt/receipt.js";

export const INSTRUCTION: Record<Verdict, string> = {
  BLOCK: "Do not proceed.",
  MANUAL_CONFIRM: "Ask the human before proceeding.",
  ALLOW: "May proceed; no trade was executed by AgentGuard.",
};

export const COINGECKO_ATTRIBUTION_TEXT = "Data by Coingecko API";

/** Structural subset of the /check response this module reads (worker.ts CheckResponse satisfies it). */
export interface CheckLike extends Decision {
  sources: { role: string; provider: string; status: string; reference?: string; rpc?: string }[];
  sizeTable?: { amountUsd: number; lossPct: number | null; buy: string; sell: string }[];
  network: { reads: string; mode: string };
  attribution: { coingecko: { text: string; url: string }; onchain: { text: string; url: string } };
  disclaimer: string;
  receipt?: ReceiptInfo;
}

export interface McpRule {
  id: string;
  result: Verdict;
  observed: unknown;
  limit: string;
  ageSeconds: number | null;
  reason: string;
}

export interface CheckSummary {
  [key: string]: unknown;
  tool: "agentguard_check";
  decision: Verdict;
  instruction: string;
  intent: { mint: string; side: "buy"; pair: "USDC -> token"; amountUsd: number };
  triggered_rules: McpRule[];
  rules_evaluated: number;
  data_ages_seconds: { quote: number | null; price: number | null; pools: number | null; token_info: number | null };
  reference_price: string | null;
  sources: { role: string; provider: string; status: string }[];
  size_table?: { amountUsd: number; lossPct: number | null; buy: string; sell: string }[];
  network: { reads: string; mode: string; decision_receipt: string };
  policy_version: string;
  policy_hash: string;
  engine_version: string;
  evaluated_at: string;
  simulation: boolean;
  cache: string;
  disclaimer: string;
  attribution: CheckLike["attribution"];
  receipt?: ReceiptInfo;
}

/** Rule value for MCP: provider prices / reserves are replaced by the derived figures. */
export function derivedObserved(r: RuleResult): unknown {
  const o = r.observed;
  if (!o || typeof o !== "object" || Array.isArray(o)) return o;
  const v = o as Record<string, unknown>;
  if (r.id === "price_deviation") return { deviationPct: v.deviationPct ?? null, reference: v.reference ?? null };
  if (r.id === "trade_to_liquidity") return { ratioPct: v.ratioPct ?? null, poolSelection: v.method ?? null, dex: v.dex ?? null };
  return o;
}

const AGE_IDS = { quote: "age_quote", price: "age_price", pools: "age_pools", token_info: "age_token_info" } as const;

export function summarizeCheck(r: CheckLike, cache: string): CheckSummary {
  const byId = new Map(r.rules.map((x) => [x.id, x]));
  const age = (id: string) => byId.get(id)?.ageSeconds ?? null;
  const out: CheckSummary = {
    tool: "agentguard_check",
    decision: r.decision,
    instruction: INSTRUCTION[r.decision],
    intent: { mint: r.intent.mint, side: "buy", pair: "USDC -> token", amountUsd: r.intent.amountUsd },
    triggered_rules: r.rules
      .filter((x) => x.result !== "ALLOW")
      .map((x) => ({ id: x.id, result: x.result, observed: derivedObserved(x), limit: x.limit, ageSeconds: x.ageSeconds, reason: x.reason })),
    rules_evaluated: r.rules.length,
    data_ages_seconds: { quote: age(AGE_IDS.quote), price: age(AGE_IDS.price), pools: age(AGE_IDS.pools), token_info: age(AGE_IDS.token_info) },
    reference_price: r.sources.find((s) => s.role === "price")?.reference ?? null,
    sources: r.sources.map((s) => ({ role: s.role, provider: s.provider, status: s.status })),
    network: { reads: r.network.reads, mode: r.network.mode, decision_receipt: r.receipt ? `${r.receipt.status}${r.receipt.id ? ` (${r.receipt.id})` : ""} on ${r.receipt.network}` : "not requested (receipt: true publishes a devnet memo)" },
    policy_version: r.policy_version,
    policy_hash: r.policy_hash,
    engine_version: r.engine_version,
    evaluated_at: r.evaluatedAt,
    simulation: r.simulation,
    cache,
    disclaimer: r.disclaimer,
    attribution: r.attribution,
  };
  if (r.sizeTable) out.size_table = r.sizeTable;
  if (r.receipt) out.receipt = r.receipt;
  return out;
}

const fmt = (v: unknown): string => (v === null || v === undefined ? "unknown" : typeof v === "string" ? v : JSON.stringify(v));

export function checkText(s: CheckSummary): string {
  const lines = [
    `AgentGuard decision: ${s.decision}`,
    `Instruction: ${s.instruction}`,
    `Intent: buy ${s.intent.amountUsd} USD of ${s.intent.mint} (USDC -> token)`,
  ];
  if (s.triggered_rules.length === 0) {
    lines.push(`Triggered rules: none (${s.rules_evaluated} rules evaluated, all ALLOW)`);
  } else {
    lines.push(`Triggered rules (${s.triggered_rules.length} of ${s.rules_evaluated}):`);
    for (const r of s.triggered_rules) {
      lines.push(`- ${r.id} = ${r.result}: ${r.reason}; observed ${fmt(r.observed)}; limit ${r.limit}; data age ${fmt(r.ageSeconds)} s`);
    }
  }
  const a = s.data_ages_seconds;
  lines.push(`Data ages (s): quote ${fmt(a.quote)}, price ${fmt(a.price)}, pools ${fmt(a.pools)}, token info ${fmt(a.token_info)}`);
  lines.push(`Reference price: ${fmt(s.reference_price)}`);
  if (s.size_table) {
    lines.push(`Round-trip loss by size (informational): ${s.size_table.map((x) => `${x.amountUsd} USD ${x.lossPct === null ? `unavailable (buy ${x.buy}, sell ${x.sell})` : `${x.lossPct}%`}`).join("; ")}`);
  }
  lines.push(`Network: reads ${s.network.reads} (${s.network.mode}); decision receipt ${s.network.decision_receipt}`);
  if (s.receipt) {
    const x = s.receipt;
    lines.push(`Decision Receipt: ${x.status}${x.id ? ` ${x.id}` : ""}${x.receipt_hash ? `, sha256 ${x.receipt_hash}` : ""}${x.explorer ? `, ${x.explorer}` : ""}${x.reason ? ` (${x.reason})` : ""}. ${x.note}`);
  }
  lines.push(`Policy ${s.policy_version}, engine ${s.engine_version}${s.simulation ? ", SIMULATION" : ""}`);
  lines.push(s.disclaimer);
  lines.push(`${s.attribution.coingecko.text} (${s.attribution.coingecko.url}) · ${s.attribution.onchain.text} (${s.attribution.onchain.url})`);
  return lines.join("\n");
}

// ---- agentguard_evidence ----

/** Structural subsets of evidenceStats / recentDecisions (src/evidence/store.ts). */
export interface StatsLike {
  groups: { decision: Verdict; decisions: number; followed_up: number; horizons: { horizon_h: number; measurable: number; collapsed: number; collapse_rate: number | null; unavailable: number }[] }[];
  first_decision_at: string | null;
  last_decision_at: string | null;
}
export interface RecentLike {
  created_at: string;
  mint: string;
  decision: Verdict;
  action: string;
}

export interface EvidenceSummary {
  [key: string]: unknown;
  tool: "agentguard_evidence";
  groups: {
    decision: Verdict;
    decisions: number;
    followed_up: number;
    followup_rate: number | null;
    collapse: { horizon_h: number; measurable: number; collapsed: number; collapse_rate: number | null; unavailable: number }[];
  }[];
  first_decision_at: string | null;
  last_decision_at: string | null;
  recent: { created_at: string; mint: string; decision: Verdict; action: string }[];
  method: string;
  attribution: CheckLike["attribution"];
}

export const shortMint = (m: string): string => (m.length > 10 ? `${m.slice(0, 4)}…${m.slice(-4)}` : m);
const rate = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 10000) / 10000 : null);
const pct = (r: number | null): string => (r === null ? "n/a" : `${Math.round(r * 1000) / 10}%`);

export function summarizeEvidence(stats: StatsLike, recent: RecentLike[], attribution: CheckLike["attribution"]): EvidenceSummary {
  return {
    tool: "agentguard_evidence",
    groups: stats.groups.map((g) => ({
      decision: g.decision,
      decisions: g.decisions,
      followed_up: g.followed_up,
      followup_rate: rate(g.followed_up, g.decisions),
      collapse: g.horizons.map((h) => ({ horizon_h: h.horizon_h, measurable: h.measurable, collapsed: h.collapsed, collapse_rate: h.collapse_rate, unavailable: h.unavailable })),
    })),
    first_decision_at: stats.first_decision_at,
    last_decision_at: stats.last_decision_at,
    recent: recent.slice(0, 5).map((r) => ({ created_at: r.created_at, mint: shortMint(r.mint), decision: r.decision, action: r.action })),
    method:
      "Mallory test agent (no trades executed) records 250 USD buy intents and re-measures them 6/24/48 h later. Collapsed = liquidity -50% OR no sell route OR round-trip loss > 50%. Collapse rate = collapsed / measurable; compare groups side by side.",
    attribution,
  };
}

export function evidenceText(s: EvidenceSummary): string {
  const lines = [`AgentGuard evidence log (${s.first_decision_at ?? "no decisions yet"} .. ${s.last_decision_at ?? "-"})`];
  for (const g of s.groups) {
    const h = g.collapse.map((x) => `${x.horizon_h}h ${pct(x.collapse_rate)} (${x.collapsed}/${x.measurable}${x.unavailable ? `, ${x.unavailable} unavailable` : ""})`).join(", ");
    lines.push(`- ${g.decision}: ${g.decisions} decisions, followed up ${g.followed_up} (${pct(g.followup_rate)}); collapse ${h}`);
  }
  lines.push("Last 5 decisions:");
  if (s.recent.length === 0) lines.push("- none yet");
  for (const r of s.recent) lines.push(`- ${r.created_at} ${r.mint} ${r.decision} -> ${r.action}`);
  lines.push(s.method);
  lines.push(`${s.attribution.coingecko.text} (${s.attribution.coingecko.url}) · ${s.attribution.onchain.text} (${s.attribution.onchain.url})`);
  return lines.join("\n");
}
