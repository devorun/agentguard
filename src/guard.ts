// Quota protection for the Worker: decision cache (isolate memory + Cache API) and per-IP rate limit.
// Workers-compatible; falls back gracefully where `caches` or the rate limiting binding is absent (tests).
import type { MintAccount } from "./data/solana-rpc.js";
import type { Sourced } from "./lib/sourced.js";

export const CACHE_TTL_SECONDS = 60; // = policy quote age limit
export const RATE_LIMIT = { limit: 10, periodSeconds: 60 } as const; // keep in sync with wrangler.toml [[ratelimits]]

export interface CheckKey {
  mint: string;
  amountUsd: number;
  sizes: boolean;
}

/** Cache key as a GET URL on the Worker's own origin (Cache API keys must be URLs). */
export function cacheKeyUrl(origin: string, k: CheckKey): string {
  const q = new URLSearchParams({ mint: k.mint, amountUsd: String(k.amountUsd), sizes: k.sizes ? "1" : "0" });
  return `${origin}/__cache/check?${q.toString()}`;
}

export type CacheLayer = "memory" | "edge";
export interface CachedBody {
  body: string;
  storedAt: number;
}

// Layer 1: per-isolate memory (not shared across isolates).
const MEMORY_MAX = 256;
const memory = new Map<string, CachedBody>();

function memGet(key: string, now: number): CachedBody | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (now - hit.storedAt >= CACHE_TTL_SECONDS * 1000) {
    memory.delete(key);
    return null;
  }
  return hit;
}

function memPut(key: string, v: CachedBody): void {
  if (memory.size >= MEMORY_MAX) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  memory.set(key, v);
}

function edgeCache(): Cache | null {
  return typeof caches !== "undefined" && caches.default ? caches.default : null;
}

export async function cacheGet(key: string): Promise<{ hit: CachedBody; layer: CacheLayer } | null> {
  const now = Date.now();
  const m = memGet(key, now);
  if (m) return { hit: m, layer: "memory" };
  const edge = edgeCache();
  if (!edge) return null;
  const res = await edge.match(key);
  if (!res) return null;
  const storedAt = Number(res.headers.get("x-agentguard-stored-at"));
  if (!Number.isFinite(storedAt) || now - storedAt >= CACHE_TTL_SECONDS * 1000) return null;
  const hit = { body: await res.text(), storedAt };
  memPut(key, hit);
  return { hit, layer: "edge" };
}

export async function cachePut(key: string, body: string): Promise<void> {
  const v: CachedBody = { body, storedAt: Date.now() };
  memPut(key, v);
  const edge = edgeCache();
  if (!edge) return;
  await edge.put(
    key,
    new Response(body, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": `public, max-age=${CACHE_TTL_SECONDS}`,
        "x-agentguard-stored-at": String(v.storedAt),
      },
    }),
  );
}

// Same-key requests already running in this isolate share one evidence gathering.
const inflight = new Map<string, Promise<unknown>>();
export async function coalesce<T>(key: string, fn: () => Promise<T>): Promise<{ value: T; shared: boolean }> {
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return { value: await running, shared: true };
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return { value: await p, shared: false };
}

// Rate limit: Workers Rate Limiting binding if bound; otherwise a fixed window per isolate (not shared).
const windows = new Map<string, { start: number; count: number }>();
export async function allowRequest(limiter: RateLimit | undefined, ip: string): Promise<{ ok: boolean; via: "binding" | "isolate" }> {
  if (limiter) {
    const { success } = await limiter.limit({ key: `check:${ip}` });
    return { ok: success, via: "binding" };
  }
  const now = Date.now();
  const w = windows.get(ip);
  if (!w || now - w.start >= RATE_LIMIT.periodSeconds * 1000) {
    if (windows.size > 10_000) windows.clear();
    windows.set(ip, { start: now, count: 1 });
    return { ok: true, via: "isolate" };
  }
  w.count++;
  return { ok: w.count <= RATE_LIMIT.limit, via: "isolate" };
}

// Mint accounts rarely change: successful RPC reads are kept per isolate for 10 minutes (keyed by RPC URL + mint).
// The returned Sourced keeps its original fetchedAt, so reported ages stay honest.
export const MINT_CACHE_TTL_SECONDS = 600;
const mintCache = new Map<string, { v: Sourced<MintAccount>; at: number }>();
export function cachedMintAccount(rpcUrl: string, load: (mint: string) => Promise<Sourced<MintAccount>>) {
  return async (mint: string): Promise<Sourced<MintAccount>> => {
    const key = `${rpcUrl}|${mint}`;
    const hit = mintCache.get(key);
    if (hit && Date.now() - hit.at < MINT_CACHE_TTL_SECONDS * 1000) return hit.v;
    const v = await load(mint);
    if (v.status === "ok") {
      if (mintCache.size >= 1000) mintCache.clear();
      mintCache.set(key, { v, at: Date.now() });
    }
    return v;
  };
}
