// Live AgentGuard Worker API only. No keys in the panel; every value shown comes from these answers.
import type { CheckLike } from "../../src/mcp/format";
import type { ReceiptInfo } from "../../src/receipt/receipt";
import type { Verdict } from "../../src/engine/types";

// Same-origin API: the Vercel site proxies /api/* and /mcp to the Worker (vercel.json + api/proxy.ts).
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? "/api";
/** Public address shown in copy-paste snippets (MCP config, curl). */
export const PUBLIC_SITE = "https://agentguard-gate.vercel.app";
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const COINGECKO_API_URL = "https://www.coingecko.com/en/api";

export type { Verdict };

export interface SourceRow {
  role: string;
  provider: string;
  endpoint: string;
  network: string;
  status: string;
  httpStatus: number | null;
  durationMs: number | null;
  reference?: string;
  rpc?: string;
}

export interface CheckResult extends CheckLike {
  sources: SourceRow[];
  evidenceMs: number;
  network: { reads: string; mode: string; receipts: string };
  receipt?: ReceiptInfo;
}

export interface CheckOutcome {
  result: CheckResult;
  cache: string | null;
}

export interface RecentRow {
  id?: string | number;
  created_at: string;
  mint: string;
  source: string;
  decision: Verdict;
  action: string;
  action_text: string;
  triggered_rules: { id: string; result: Verdict }[];
  memo_status?: string | null;
  memo_signature?: string | null;
}

export interface Horizon {
  horizon_h: number;
  followed_up: number;
  measurable: number;
  collapsed: number;
  collapse_rate: number | null;
  unavailable: number;
}
export interface StatsGroup {
  decision: Verdict;
  decisions: number;
  followed_up: number;
  horizons: Horizon[];
}
export interface StatsView {
  definition: string;
  groups: StatsGroup[];
}
export interface Stats {
  groups: StatsGroup[];
  first_decision_at: string | null;
  last_decision_at: string | null;
  /** stricter views (Prompt 9): same follow-ups, narrower definition or a subset of decisions */
  liquidity_only?: StatsView;
  excl_no_route_at_decision?: StatsView & { excluded_decisions: number };
  by_source?: { new: StatsView; trending: StatsView };
  method: { collapsed: string; collapse_rate: string; schedule: string; intent: string; note: string; agent: string };
}

export interface ReceiptRecord {
  id: string;
  kind: string;
  created_at: string;
  mint: string;
  decision: Verdict;
  receipt_json: string;
  receipt_hash: string;
  memo_signature: string | null;
  memo_status: string;
  explorer: string | null;
  signer: string;
  memo_program: string;
  note: string;
}

export interface Health {
  ok: boolean;
  engine_version: string;
  policy_version: string;
  receipts?: { configured: boolean; balance_sol?: number | null; low?: boolean };
}

/** Error with a message meant for people (status kept for callers). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<{ body: T; res: Response }> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new ApiError("Could not reach the AgentGuard API. Check your connection and try again.", 0);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) throw new ApiError(humanError(res, body), res.status);
  return { body: body as T, res };
}

function humanError(res: Response, body: unknown): string {
  const b = (body ?? {}) as { error?: string; details?: string[] };
  if (res.status === 429) {
    const s = res.headers.get("retry-after") ?? "60";
    return `Rate limit reached (10 checks per minute per IP, shared with MCP). Try again in ${s} seconds.`;
  }
  if (res.status === 400) return `The API rejected the request: ${b.details?.join("; ") ?? b.error ?? "invalid request"}.`;
  if (res.status === 404) return b.error ? `Not found: ${b.error}.` : "Not found.";
  if (res.status === 500) return "Evidence gathering failed. No decision was made — treat this as not allowed.";
  if (res.status === 503) return "The evidence store is unavailable right now. Try again shortly.";
  return `The API answered HTTP ${res.status}${b.error ? `: ${b.error}` : ""}.`;
}

export async function postCheck(mint: string, amountUsd: number, receipt: boolean): Promise<CheckOutcome> {
  const { body, res } = await request<CheckResult>("/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(receipt ? { mint, amountUsd, receipt: true } : { mint, amountUsd }),
  });
  return { result: body, cache: res.headers.get("x-agentguard-cache") };
}

export const getRecent = (limit = 20) => request<{ decisions: RecentRow[] }>(`/evidence/recent?limit=${limit}`).then((r) => r.body.decisions);
export const getStats = () => request<Stats>("/evidence/stats").then((r) => r.body);
export const getHealth = () => request<Health>("/health").then((r) => r.body);
export const getReceipt = (id: string) => request<ReceiptRecord>(`/evidence/receipt/${encodeURIComponent(id)}`).then((r) => r.body);

// One request per page load for data several sections read (metric strip + evidence, problem cards + check presets).
let statsOnce: Promise<Stats> | null = null;
export const getStatsShared = () => (statsOnce ??= getStats().catch((e) => ((statsOnce = null), Promise.reject(e))));
let recentOnce: Promise<RecentRow[]> | null = null;
export const getRecentShared = () => (recentOnce ??= getRecent(100).catch((e) => ((recentOnce = null), Promise.reject(e))));

export const DEMO_VIDEO_URL = "https://youtu.be/nZ0DoMmUTv0";
export const GITHUB_URL = "https://github.com/devorun/agentguard";

export const isMint =(s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
export const mainnetAddressUrl = (a: string) => `https://explorer.solana.com/address/${a}`;
