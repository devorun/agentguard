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
import { d1ReceiptStore, d1Store, evidenceStats, getReceipt, insertCheckReceipt, parseReceiptId, receiptQuota, recentDecisions } from "./evidence/store.js";
import { sha256Hex } from "./engine/canonical.js";
import { buildReceipt, explorerTxUrl, MEMO_PROGRAM_ADDRESS, RECEIPT_NETWORK, RECEIPT_SIGNER_ADDRESS, RECEIPT_WORDING, sealReceipt, type ReceiptInfo } from "./receipt/receipt.js";
import { LAMPORTS_PER_SOL } from "./receipt/devnet.js";
import type { KeyPairSigner } from "@solana/kit";
import { createDevnetRpc, type DevnetRpc } from "./receipt/devnet.js";
import { receiptSigner } from "./receipt/memo-tx.js";
import { createMemoSender, publishCycle, type MemoSender } from "./receipt/publish.js";
import { ACTION_TEXT, COLLAPSE, HORIZONS_H, MALLORY_AMOUNT_USD, phaseFor, type Action } from "./mallory/logic.js";
import { runMallory, type RunReport } from "./mallory/run.js";
import { handleMcp, MCP_PATH, type McpDeps } from "./mcp/server.js";
import type { CheckLike } from "./mcp/format.js";
import { clientIp, publicBase } from "./proxy-trust.js";

/** Public proxy (Prompt 8): shared key (Worker secret) and the public API base used in response URLs ([vars]). */
interface ProxyEnv {
  AGENTGUARD_PROXY_KEY?: string;
  PUBLIC_API_BASE?: string;
}
const proxyEnv = (env: Env) => env as unknown as ProxyEnv;

const policy = policyJson as Policy;
const SIZES_USD = [100, 1000, 10000];
const MAX_BODY_BYTES = 2048;

// Wording: CoinGecko Builder Kit ("Data by Coingecko API"); links per https://brand.coingecko.com/resources/attribution-guide
export const ATTRIBUTION = {
  coingecko: { text: "Data by Coingecko API", url: "https://www.coingecko.com/en/api/" },
  onchain: { text: "On-chain data provided by GeckoTerminal", url: "https://www.geckoterminal.com" },
  guide: "https://brand.coingecko.com/resources/attribution-guide",
} as const;

export const NETWORK = {
  reads: "solana-mainnet",
  mode: "read-only: Jupiter quotes without taker, CoinGecko onchain data, Solana RPC mint account; no mainnet signing, no swaps",
  receipts: "solana-devnet: Decision Receipt memos only (AgentGuard's devnet-only key)",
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

export { validateCheck, type CheckRequest } from "./validate.js";
import { validateCheck, type CheckRequest } from "./validate.js";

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
  /** only with receipt: true */
  receipt?: ReceiptInfo;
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
  const { ip } = await clientIp(request, proxyEnv(env).AGENTGUARD_PROXY_KEY);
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
  try {
    const origin = new URL(request.url).origin;
    const c = await cachedCheck(origin, v.value, env);
    let text = c.text;
    if (v.value.receipt) {
      const result = JSON.parse(c.text) as CheckResponse;
      result.receipt = await issueCheckReceipt(env, ip, publicBase(request, proxyEnv(env).PUBLIC_API_BASE), result);
      text = JSON.stringify(result);
    }
    return new Response(text, {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        ...CORS,
        "x-agentguard-cache": c.cache,
        ...(c.layer ? { "x-agentguard-cache-layer": c.layer } : {}),
        ...(c.ageSeconds !== undefined ? { age: String(c.ageSeconds) } : {}),
      },
    });
  } catch (e) {
    // Not a decision: callers must treat this as "no ALLOW".
    return json({ error: "evidence gathering failed; treat as not allowed", detail: e instanceof Error ? e.name : "Error" }, 500);
  }
}

/** Decision via the shared 60 s cache (isolate memory + Cache API + in-flight coalescing). Used by POST /check and MCP. */
export async function cachedCheck(origin: string, req: CheckRequest, env: Env): Promise<{ text: string; cache: "HIT" | "MISS"; layer?: string; ageSeconds?: number }> {
  const key = cacheKeyUrl(origin, req);
  const cached = await cacheGet(key);
  if (cached) {
    return { text: cached.hit.body, cache: "HIT", layer: cached.layer, ageSeconds: Math.max(0, Math.floor((Date.now() - cached.hit.storedAt) / 1000)) };
  }
  // Concurrent identical requests in this isolate share one evidence gathering.
  const { value: text, shared } = await coalesce(key, async () => {
    const t = JSON.stringify(await runCheck(req, env));
    await cachePut(key, t);
    return t;
  });
  return shared ? { text, cache: "HIT", layer: "inflight" } : { text, cache: "MISS" };
}

/** Receipt secrets (Worker secrets, never in wrangler.toml): devnet-only signing key + Helius devnet RPC URL. */
interface ReceiptEnv {
  RECEIPT_SIGNER_KEY?: string;
  RECEIPT_RPC_URL?: string;
}

// Signer imported once per isolate (pkcs8 import; refuses a key that does not match the published address).
let signerPromise: Promise<KeyPairSigner> | null = null;
function signer(key: string): Promise<KeyPairSigner> {
  signerPromise ??= receiptSigner(key).catch((e: unknown) => {
    signerPromise = null;
    throw e;
  });
  return signerPromise;
}

/** Devnet receipt RPC + memo sender, or null when the receipt secrets are not configured. */
export function receiptDeps(env: Env): { rpc: DevnetRpc; sender: MemoSender } | null {
  const e = env as unknown as ReceiptEnv;
  if (!e.RECEIPT_SIGNER_KEY || !e.RECEIPT_RPC_URL) return null;
  const key = e.RECEIPT_SIGNER_KEY;
  const rpc = createDevnetRpc(e.RECEIPT_RPC_URL);
  return { rpc, sender: createMemoSender(rpc, () => signer(key)) };
}

/** Mallory loop (cron "0,30 * * * *"): :00 new decisions (+ receipt memo), :30 follow-ups (+ receipt retry). Logs one JSON line per run. */
export async function runScheduled(phase: "decisions" | "followups", env: Env): Promise<RunReport> {
  const cfg = loadConfig(env as unknown as Record<string, string | undefined>);
  const rpc = createSolanaRpc(cfg);
  const rx = receiptDeps(env);
  return runMallory(phase, {
    cfg,
    store: d1Store(env.EVIDENCE_DB),
    mintAccount: cachedMintAccount((m) => rpc.getMintAccount(m)),
    log: (msg, data) => console.log(JSON.stringify({ msg, ...data })),
    ...(rx ? { receipts: { sender: rx.sender, store: d1ReceiptStore(env.EVIDENCE_DB) } } : {}),
  });
}

const ENDPOINTS = ["GET /health", "POST /check", "GET /evidence/stats", "GET /evidence/recent?limit=20", "GET /evidence/receipt/:id", "POST /mcp (MCP Streamable HTTP)"];

const EVIDENCE_METHOD = {
  agent: "Mallory (test agent, no trades executed)",
  schedule: "cron 0,30 * * * * UTC: :00 = 5 new decisions (3 new_pools, 2 trending_pools), :30 = due follow-ups",
  intent: `USDC -> token buy, ${MALLORY_AMOUNT_USD} USD`,
  followup_hours: HORIZONS_H,
  collapsed: `liquidity dropped >= ${COLLAPSE.reserveDropPct}% vs decision time OR no sell route OR round-trip loss > ${COLLAPSE.rtLossPct}%`,
  collapse_rate: "collapsed / measurable; unavailable follow-ups are not counted as collapsed",
  stricter_views:
    "liquidity_only, excl_no_route_at_decision and by_source re-read the same follow-ups with a narrower definition or a subset of decisions; n = measurable is shown next to every rate",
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

// ---- Decision Receipts (Prompt 6, TASARIM §6.1) ----

const RECEIPT_PATH = "/evidence/receipt/";
/** receipt: true quota: per IP per hour, plus a global cap that protects the devnet fee balance */
export const RECEIPT_QUOTA = { perIpPerHour: 3, globalPerHour: 30 } as const;
const LOW_BALANCE_SOL = 0.05;

const receiptBase = { network: RECEIPT_NETWORK, note: RECEIPT_WORDING } as const;

/** Opt-in receipt for one /check or MCP decision: single-hash memo. The decision is returned whatever happens here. */
async function issueCheckReceipt(env: Env, ip: string, base: string, result: CheckLike | CheckResponse): Promise<ReceiptInfo> {
  const rx = receiptDeps(env);
  if (!rx) return { ...receiptBase, status: "unavailable", reason: "receipts not configured" };
  try {
    const ipHash = (await sha256Hex(`agentguard-receipt-quota:${ip}`)).slice(0, 16);
    const q = await receiptQuota(env.EVIDENCE_DB, ipHash, new Date(Date.now() - 3600_000).toISOString());
    if (q.ip >= RECEIPT_QUOTA.perIpPerHour) return { ...receiptBase, status: "rate_limited", reason: `${RECEIPT_QUOTA.perIpPerHour} receipts per IP per hour` };
    if (q.global >= RECEIPT_QUOTA.globalPerHour) return { ...receiptBase, status: "rate_limited", reason: `${RECEIPT_QUOTA.globalPerHour} receipts per hour in total` };
    const sealed = await sealReceipt(buildReceipt(result));
    const id = await insertCheckReceipt(env.EVIDENCE_DB, { created_at: new Date().toISOString(), ip_hash: ipHash, mint: result.intent.mint, decision: result.decision, ...sealed });
    const row = { table: "check_receipts" as const, id, hash: sealed.receipt_hash, cycle: `check-${id}`, signature: null, attempts: 0, validUntil: null };
    const rep = await publishCycle(rx.sender, d1ReceiptStore(env.EVIDENCE_DB), [row], { confirmTries: 1, confirmDelayMs: 2000 });
    const sig = rep.sent[0] ?? null;
    return {
      ...receiptBase,
      status: rep.confirmed ? "confirmed" : rep.failed ? "failed" : "pending",
      id: `c${id}`,
      receipt_hash: sealed.receipt_hash,
      memo_signature: sig,
      explorer: sig ? explorerTxUrl(sig) : null,
      url: `${base}${RECEIPT_PATH}c${id}`,
      verify: `npm run verify -- c${id}`,
      ...(rep.errors.length ? { reason: "memo not sent yet; retried by the next :30 run" } : {}),
    };
  } catch (e) {
    return { ...receiptBase, status: "unavailable", reason: `receipt error: ${e instanceof Error ? e.name : "Error"}` };
  }
}

/** GET /evidence/receipt/:id — "123" = Mallory decision, "c45" = /check receipt. A pending memo is re-checked once. */
async function handleReceipt(rawId: string, base: string, env: Env): Promise<Response> {
  const ref = parseReceiptId(rawId);
  if (!ref) return json({ error: "receipt id must be a decision id (e.g. 12) or a check receipt id (e.g. c3)" }, 400);
  try {
    const r = await getReceipt(env.EVIDENCE_DB, ref);
    if (!r) return json({ error: "not found" }, 404);
    if (!r.receipt_json || !r.receipt_hash) return json({ error: "this decision predates Decision Receipts (no receipt stored)", id: r.id }, 404);
    let status = r.memo_status;
    const rx = receiptDeps(env);
    if (status === "pending" && r.memo_signature && rx) {
      try {
        const [s] = await rx.rpc.signatureStatuses([r.memo_signature]);
        if (s && s.err === null && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) {
          await d1ReceiptStore(env.EVIDENCE_DB).markStatus([{ table: ref.table, id: ref.id, hash: r.receipt_hash, cycle: r.receipt_cycle ?? "", signature: r.memo_signature, attempts: r.memo_attempts, validUntil: null }], "confirmed");
          status = "confirmed";
        }
      } catch {
        // keep the stored status; the :30 run confirms it later
      }
    }
    return json({
      id: r.id,
      kind: r.kind,
      created_at: r.created_at,
      mint: r.mint,
      decision: r.decision,
      receipt_json: r.receipt_json,
      receipt_hash: r.receipt_hash,
      hash_algorithm: "SHA-256 of receipt_json (canonical JSON, recursively sorted keys)",
      memo_cycle: r.receipt_cycle,
      memo_format: "agentguard:v1:<cycleId>:<hash1>,<hash2>,...",
      memo_signature: r.memo_signature,
      memo_status: status,
      memo_attempts: r.memo_attempts,
      network: RECEIPT_NETWORK,
      explorer: r.memo_signature ? explorerTxUrl(r.memo_signature) : null,
      signer: RECEIPT_SIGNER_ADDRESS,
      memo_program: MEMO_PROGRAM_ADDRESS,
      verify: `npm run verify -- ${r.id}`,
      url: `${base}${RECEIPT_PATH}${r.id}`,
      note: RECEIPT_WORDING,
      attribution: ATTRIBUTION,
    });
  } catch (e) {
    return json({ error: "evidence store unavailable", detail: e instanceof Error ? e.name : "Error" }, 503);
  }
}

// Receipt signer balance for /health, kept 60 s per isolate (one devnet request per isolate per minute at most).
let balanceCache: { at: number; lamports: number | null } | null = null;
async function receiptHealth(env: Env) {
  const rx = receiptDeps(env);
  const base = { network: RECEIPT_NETWORK, signer: RECEIPT_SIGNER_ADDRESS, memo_program: MEMO_PROGRAM_ADDRESS, note: RECEIPT_WORDING };
  if (!rx) return { ...base, configured: false };
  if (!balanceCache || Date.now() - balanceCache.at > 60_000) {
    let lamports: number | null = null;
    try {
      lamports = await rx.rpc.balanceLamports(RECEIPT_SIGNER_ADDRESS);
    } catch {
      lamports = null;
    }
    balanceCache = { at: Date.now(), lamports };
  }
  const sol = balanceCache.lamports === null ? null : balanceCache.lamports / LAMPORTS_PER_SOL;
  const low = sol !== null && sol < LOW_BALANCE_SOL;
  return {
    ...base,
    configured: true,
    balance_sol: sol,
    low,
    ...(sol === null ? { warning: "balance unavailable" } : low ? { warning: `low: below ${LOW_BALANCE_SOL} SOL; receipts may stop until the signer is funded on devnet` } : {}),
  };
}

/** MCP tools reuse the /check cache path, the CHECK_LIMITER key and the D1 evidence queries. */
function mcpDeps(request: Request, env: Env, ip: string): McpDeps {
  const origin = new URL(request.url).origin;
  const base = publicBase(request, proxyEnv(env).PUBLIC_API_BASE);
  return {
    allow: async () => (await allowRequest(env.CHECK_LIMITER, ip)).ok,
    check: async (req) => {
      const c = await cachedCheck(origin, req, env);
      return { result: JSON.parse(c.text) as CheckLike, cache: c.cache };
    },
    receipt: (result) => issueCheckReceipt(env, ip, base, result),
    evidence: async () => {
      const [stats, recent] = await Promise.all([evidenceStats(env.EVIDENCE_DB), recentDecisions(env.EVIDENCE_DB, 5)]);
      return { stats, recent };
    },
    attribution: ATTRIBUTION,
    rateLimit: RATE_LIMIT,
    log: (msg, data) => console.log(JSON.stringify({ msg, ...data })),
  };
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
      return json({ ok: true, engine_version: ENGINE_VERSION, policy_version: policy.policy_version, network: NETWORK, receipts: await receiptHealth(env) });
    }
    if (pathname === "/check") {
      if (request.method !== "POST") return json({ error: "method not allowed" }, 405, { allow: "POST" });
      return handleCheck(request, env);
    }
    if (pathname === "/evidence/stats" || pathname === "/evidence/recent") {
      if (request.method !== "GET") return json({ error: "method not allowed" }, 405, { allow: "GET" });
      return handleEvidence(pathname, new URL(request.url).searchParams, env);
    }
    if (pathname.startsWith(RECEIPT_PATH)) {
      if (request.method !== "GET") return json({ error: "method not allowed" }, 405, { allow: "GET" });
      return handleReceipt(pathname.slice(RECEIPT_PATH.length), publicBase(request, proxyEnv(env).PUBLIC_API_BASE), env);
    }
    if (pathname === MCP_PATH) {
      const { ip } = await clientIp(request, proxyEnv(env).AGENTGUARD_PROXY_KEY);
      // The public site's origin is ours too (requests relayed by the proxy keep the caller's Origin).
      const publicHost = proxyEnv(env).PUBLIC_API_BASE ? new URL(publicBase(request, proxyEnv(env).PUBLIC_API_BASE)).hostname : null;
      return handleMcp(request, mcpDeps(request, env, ip), publicHost ? [publicHost] : []);
    }
    return json({ error: "not found", endpoints: ENDPOINTS }, 404);
  },
} satisfies ExportedHandler<Env>;
