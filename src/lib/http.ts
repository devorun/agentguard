// Workers-compatible HTTP helper: fetch + Web APIs only.
// - per-request timeout
// - a single retry on HTTP 429
// - per-provider minimum spacing between request starts (Jupiter free plan: 1 req / 2 s)

import type { HttpMeta, Provider } from "./sourced.js";

export const MIN_INTERVAL_MS: Record<Provider, number> = {
  jupiter: 2000,
  coingecko: 150,
  "solana-rpc": 250,
  "solana-devnet": 100,
};

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RETRY_WAIT_MS = 10_000;

const lastStart = new Map<Provider, number>();
const queues = new Map<Provider, Promise<void>>();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Serializes request starts per provider and enforces MIN_INTERVAL_MS between them. */
async function acquireSlot(provider: Provider, intervalMs = MIN_INTERVAL_MS[provider]): Promise<void> {
  const prev = queues.get(provider) ?? Promise.resolve();
  const mine = prev.then(async () => {
    const wait = (lastStart.get(provider) ?? 0) + Math.max(intervalMs, MIN_INTERVAL_MS[provider]) - Date.now();
    if (wait > 0) await sleep(wait);
    lastStart.set(provider, Date.now());
  });
  queues.set(provider, mine.catch(() => undefined));
  await mine;
}

/** Counts requests actually sent per provider (retries included). */
export const requestCounter: Record<Provider, number> = {
  jupiter: 0,
  coingecko: 0,
  "solana-rpc": 0,
  "solana-devnet": 0,
};

/**
 * Optional observer for raw responses (used by local scripts to write fixtures).
 * Receives the URL (keys are only ever in headers, never in the URL) and the raw body text.
 */
let responseTap: ((info: { provider: Provider; url: string; status: number; raw: string }) => void) | null = null;
export function setResponseTap(fn: typeof responseTap): void {
  responseTap = fn;
}

export interface HttpRequest {
  provider: Provider;
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** retry once on HTTP 429 (default true); off when the caller has its own failover */
  retry429?: boolean;
  /** slower spacing for this request (never faster than MIN_INTERVAL_MS), e.g. the Mallory cron's Jupiter share */
  minIntervalMs?: number;
}

export interface HttpResult<T = unknown> {
  ok: boolean;
  body: T | null;
  /** Raw text when the body was not JSON (truncated). */
  text?: string;
  meta: HttpMeta;
}

async function once(req: HttpRequest): Promise<{ res: Response | null; error?: string }> {
  await acquireSlot(req.provider, req.minIntervalMs);
  requestCounter[req.provider]++;
  try {
    const init: RequestInit = {
      method: req.method ?? "GET",
      headers: { accept: "application/json", ...(req.headers ?? {}) },
      signal: AbortSignal.timeout(req.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    };
    if (req.body !== undefined) init.body = req.body;
    const res = await fetch(req.url, init);
    return { res };
  } catch (e) {
    const name = e instanceof Error ? e.name : "Error";
    const error = name === "TimeoutError" || name === "AbortError" ? "timeout" : `network: ${name}`;
    return { res: null, error };
  }
}

function retryAfterMs(res: Response, provider: Provider): number {
  const h = res.headers.get("retry-after");
  const secs = h !== null ? Number(h) : NaN;
  const fromHeader = Number.isFinite(secs) ? secs * 1000 : 0;
  return Math.min(MAX_RETRY_WAIT_MS, Math.max(fromHeader, MIN_INTERVAL_MS[provider], 1000));
}

export async function httpJson<T = unknown>(req: HttpRequest): Promise<HttpResult<T>> {
  const started = Date.now();
  let retried = false;
  let { res, error } = await once(req);

  if (res && res.status === 429 && req.retry429 !== false) {
    await sleep(retryAfterMs(res, req.provider));
    retried = true;
    ({ res, error } = await once(req));
  }

  const durationMs = Date.now() - started;
  if (!res) {
    return { ok: false, body: null, meta: { httpStatus: null, durationMs, retried, error: error ?? "network" } };
  }

  const raw = await res.text();
  responseTap?.({ provider: req.provider, url: req.url, status: res.status, raw });
  let body: T | null = null;
  let text: string | undefined;
  try {
    body = raw.length ? (JSON.parse(raw) as T) : null;
  } catch {
    text = raw.slice(0, 500);
  }
  const meta: HttpMeta = { httpStatus: res.status, durationMs, retried };
  if (!res.ok) meta.error = `http ${res.status}`;
  else if (text !== undefined) meta.error = "non-json body";
  const result: HttpResult<T> = { ok: res.ok && text === undefined, body, meta };
  if (text !== undefined) result.text = text;
  return result;
}
