// AgentGuard public API (Cloudflare Worker, Free plan).
// GET /health, POST /check. Reuses the evidence gatherer and the pure engine unchanged.
// Never returns raw provider responses: only the decision, rule results, derived values and attribution.
import policyJson from "../policy/default.json" with { type: "json" };
import { loadConfig } from "./config.js";
import { evaluate } from "./engine/evaluate.js";
import { roundTripLossPct } from "./engine/rules.js";
import { ENGINE_VERSION, type Decision, type Policy, type TradeIntent } from "./engine/types.js";
import { gatherEvidence } from "./evidence/gather.js";
import type { Sourced } from "./lib/sourced.js";
import { createSolanaRpc } from "./data/solana-rpc.js";
import { allowRequest, cacheGet, cacheKeyUrl, cachedMintAccount, cachePut, coalesce, RATE_LIMIT } from "./guard.js";
import { d1Store, evidenceStats, recentDecisions } from "./evidence/store.js";
import { ACTION_TEXT, COLLAPSE, HORIZONS_H, MALLORY_AMOUNT_USD, phaseFor, type Action } from "./mallory/logic.js";
import { runMallory, type RunReport } from "./mallory/run.js";

const policy = policyJson as Policy;
const SIZES_USD = [100, 1000, 10000];
const MAX_BODY_BYTES = 2048;
const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Wording: CoinGecko Builder Kit ("Data by Coingecko API"); links per https://brand.coingecko.com/resources/attribution-guide
export const ATTRIBUTION = {
  coingecko: { text: "Data by Coingecko API", url: "https://www.coingecko.com/en/api/" },
  onchain: { text: "On-chain data provided by GeckoTerminal", url: "https://www.geckoterminal.com" },
  guide: "https://brand.coingecko.com/resources/attribution-guide",
} as const;

export const NETWORK = {
  reads: "solana-mainnet",
  mode: "read-only: Jupiter quotes without taker, CoinGecko onchain data, Solana RPC mint account; no signing, no swaps",
} as const;

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-expose-headers": "x-agentguard-cache, x-agentguard-cache-layer, age, retry-after",
  "access-control-max-age": "86400",
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS, ...headers },
  });
}

export interface CheckRequest {
  mint: string;
  amountUsd: number;
  sizes: boolean;
}

/** Validates the POST /check body; returns the parsed request or a list of problems. */
export function validateCheck(body: unknown): { ok: true; value: CheckRequest } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, errors: ["body must be a JSON object { mint, amountUsd, sizes? }"] };
  }
  const b = body as Record<string, unknown>;
  if (typeof b.mint !== "string" || !BASE58_MINT.test(b.mint)) errors.push("mint must be a base58 string of 32-44 characters");
  if (typeof b.amountUsd !== "number" || !Number.isFinite(b.amountUsd) || b.amountUsd < 1 || b.amountUsd > 100000) {
    errors.push("amountUsd must be a number between 1 and 100000");
  }
  if (b.sizes !== undefined && typeof b.sizes !== "boolean") errors.push("sizes must be a boolean if given");
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { mint: b.mint as string, amountUsd: b.amountUsd as number, sizes: b.sizes === true } };
}

export interface SizeRow {
  amountUsd: number;
  lossPct: number | null;
  buy: string;
  sell: string;
}

export interface SourceStatusRow {
  role: string;
  provider: string;
  endpoint: string;
  network: string;
  status: string;
  httpStatus: number | null;
  error: string | null;
  durationMs: number | null;
  /** price row only: aggregated | onchain_fallback */
  reference?: string;
  /** mint_account row only: which RPC answered (no URL) */
  rpc?: "primary" | "fallback";
}

function sourceRow(role: string, s: Sourced<unknown> | null): SourceStatusRow | null {
  if (!s) return null;
  return {
    role,
    provider: s.source.provider,
    endpoint: s.source.endpoint,
    network: s.source.network,
    status: s.status,
    httpStatus: s.http?.httpStatus ?? null,
    error: s.http?.error ?? null,
    durationMs: s.http?.durationMs ?? null,
    ...(s.http?.via ? { rpc: s.http.via } : {}),
  };
}

export interface CheckResponse extends Decision {
  /** informational round trips (100 / 1,000 / 10,000 USD); never used for the decision */
  sizeTable?: SizeRow[];
  /** per-source status only (no provider payloads) */
  sources: SourceStatusRow[];
  requests: { jupiter: number; coingecko: number; solanaRpc: number; note: string } | null;
  evidenceMs: number;
  network: typeof NETWORK;
  attribution: typeof ATTRIBUTION;
  disclaimer: string;
}

export async function runCheck(req: CheckRequest, env: Env): Promise<CheckResponse> {
  const cfg = loadConfig(env as unknown as Record<string, string | undefined>);
  const intent: TradeIntent = { mint: req.mint, side: "buy", amountUsd: req.amountUsd };
  const t0 = Date.now();
  const rpc = createSolanaRpc(cfg);
  const mintAccount = cachedMintAccount((m) => rpc.getMintAccount(m));
  const snap = await gatherEvidence(intent, cfg, req.sizes ? { sizesUsd: SIZES_USD, mintAccount } : { mintAccount });
  const evidenceMs = Date.now() - t0;
  const decision = await evaluate(intent, snap, policy, new Date().toISOString());
  const out: CheckResponse = {
    ...decision,
    sources: [
      { ...sourceRow("price", snap.price)!, reference: snap.price.value?.reference ?? (snap.price.source.endpoint === "/simple/price" ? "aggregated" : "onchain_fallback") },
      sourceRow("pools", snap.pools),
      sourceRow("token_info", snap.tokenInfo),
      sourceRow("mint_account", snap.mintAccount),
      sourceRow("buy_quote", snap.roundTrip.buy),
      sourceRow("sell_quote", snap.roundTrip.sell),
    ].filter((r): r is SourceStatusRow => r !== null),
    requests: snap.requests ? { ...snap.requests, note: "per-isolate counters; concurrent checks in one isolate may overlap" } : null,
    evidenceMs,
    network: NETWORK,
    attribution: ATTRIBUTION,
    disclaimer: "ALLOW means the intent does not violate the policy with the evidence available; it is not a safety claim and not an executed trade. Quotes are estimated instant exit costs, not execution guarantees.",
  };
  if (snap.sizeTable) {
    out.sizeTable = snap.sizeTable.map((rt) => ({
      amountUsd: rt.amountUsd,
      lossPct: roundTripLossPct(rt.buy, rt.sell),
      buy: rt.buy.status === "ok" ? "ok" : (rt.buy.http?.error ?? rt.buy.status),
      sell: rt.sell === null ? "not attempted" : rt.sell.status === "ok" ? "ok" : (rt.sell.http?.error ?? rt.sell.status),
    }));
  }
  return out;
}

async function handleCheck(request: Request, env: Env): Promise<Response> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const rl = await allowRequest(env.CHECK_LIMITER, ip);
  if (!rl.ok) {
    return json({ error: `rate limit: ${RATE_LIMIT.limit} /check per ${RATE_LIMIT.periodSeconds} s per IP` }, 429, { "retry-after": String(RATE_LIMIT.periodSeconds) });
  }
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > MAX_BODY_BYTES) return json({ error: "body too large" }, 413);
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: "body too large" }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "invalid JSON", expected: { mint: "base58 mint (32-44 chars)", amountUsd: "1..100000", sizes: "optional boolean" } }, 400);
  }
  const v = validateCheck(body);
  if (!v.ok) return json({ error: "invalid request", details: v.errors }, 400);
  const key = cacheKeyUrl(new URL(request.url).origin, v.value);
  try {
    const cached = await cacheGet(key);
    if (cached) {
      const age = Math.max(0, Math.floor((Date.now() - cached.hit.storedAt) / 1000));
      return new Response(cached.hit.body, {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS, "x-agentguard-cache": "HIT", "x-agentguard-cache-layer": cached.layer, age: String(age) },
      });
    }
    // Concurrent identical requests in this isolate share one evidence gathering.
    const { value: body, shared } = await coalesce(key, async () => {
      const text = JSON.stringify(await runCheck(v.value, env));
      await cachePut(key, text);
      return text;
    });
    return new Response(body, {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS, "x-agentguard-cache": shared ? "HIT" : "MISS", ...(shared ? { "x-agentguard-cache-layer": "inflight" } : {}) },
    });
  } catch (e) {
    // Not a decision: callers must treat this as "no ALLOW".
    return json({ error: "evidence gathering failed; treat as not allowed", detail: e instanceof Error ? e.name : "Error" }, 500);
  }
}

/** Mallory loop (cron "0,30 * * * *"): :00 new decisions, :30 follow-ups. Logs one JSON line per run. */
export async function runScheduled(phase: "decisions" | "followups", env: Env): Promise<RunReport> {
  const cfg = loadConfig(env as unknown as Record<string, string | undefined>);
  const rpc = createSolanaRpc(cfg);
  return runMallory(phase, {
    cfg,
    store: d1Store(env.EVIDENCE_DB),
    mintAccount: cachedMintAccount((m) => rpc.getMintAccount(m)),
    log: (msg, data) => console.log(JSON.stringify({ msg, ...data })),
  });
}

const ENDPOINTS = ["GET /health", "POST /check", "GET /evidence/stats", "GET /evidence/recent?limit=20"];

const EVIDENCE_METHOD = {
  agent: "Mallory (test agent, no trades executed)",
  schedule: "cron 0,30 * * * * UTC: :00 = 5 new decisions (3 new_pools, 2 trending_pools), :30 = due follow-ups",
  intent: `USDC -> token buy, ${MALLORY_AMOUNT_USD} USD`,
  followup_hours: HORIZONS_H,
  collapsed: `liquidity dropped >= ${COLLAPSE.reserveDropPct}% vs decision time OR no sell route OR round-trip loss > ${COLLAPSE.rtLossPct}%`,
  collapse_rate: "collapsed / measurable; unavailable follow-ups are not counted as collapsed",
  note: "Compare groups side by side; no single-group claims. Decisions are not safety ratings.",
} as const;

/** GET /evidence/stats and /evidence/recent: aggregates and decisions only, never provider payloads. */
async function handleEvidence(pathname: string, params: URLSearchParams, env: Env): Promise<Response> {
  try {
    if (pathname === "/evidence/stats") {
      const stats = await evidenceStats(env.EVIDENCE_DB);
      return json({ ...stats, method: EVIDENCE_METHOD, attribution: ATTRIBUTION });
    }
    const raw = params.get("limit");
    const n = raw === null ? 20 : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 100) return json({ error: "limit must be an integer between 1 and 100" }, 400);
    const rows = await recentDecisions(env.EVIDENCE_DB, n);
    return json({
      decisions: rows.map((r) => ({ ...r, action_text: ACTION_TEXT[r.action as Action] ?? r.action })),
      method: EVIDENCE_METHOD,
      attribution: ATTRIBUTION,
    });
  } catch (e) {
    return json({ error: "evidence store unavailable", detail: e instanceof Error ? e.name : "Error" }, 503);
  }
}

export default {
  async scheduled(controller, env): Promise<void> {
    await runScheduled(phaseFor(controller.scheduledTime), env);
  },

  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (pathname === "/health") {
      if (request.method !== "GET") return json({ error: "method not allowed" }, 405, { allow: "GET" });
      return json({ ok: true, engine_version: ENGINE_VERSION, policy_version: policy.policy_version });
    }
    if (pathname === "/check") {
      if (request.method !== "POST") return json({ error: "method not allowed" }, 405, { allow: "POST" });
      return handleCheck(request, env);
    }
    if (pathname === "/evidence/stats" || pathname === "/evidence/recent") {
      if (request.method !== "GET") return json({ error: "method not allowed" }, 405, { allow: "GET" });
      return handleEvidence(pathname, new URL(request.url).searchParams, env);
    }
    return json({ error: "not found", endpoints: ENDPOINTS }, 404);
  },
} satisfies ExportedHandler<Env>;
