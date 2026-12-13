// Every piece of external evidence carries where it came from and how old it is.
// "unknown" / "unavailable" are never coerced to false or 0: value stays null.

/** solana-devnet = Decision Receipt memo transactions only (never market data) */
export type Provider = "coingecko" | "jupiter" | "solana-rpc" | "solana-devnet";
export type Network = "mainnet" | "devnet";
export type SourceStatus = "ok" | "unavailable" | "stale" | "unknown";

export interface SourceRef {
  provider: Provider;
  /** Path without host, query secrets or keys, e.g. /onchain/networks/solana/pools/{addr} */
  endpoint: string;
  network: Network;
}

/** Transport diagnostics. Optional; never contains request headers or keys. */
export interface HttpMeta {
  httpStatus: number | null;
  durationMs: number;
  retried: boolean;
  error?: string;
  /** which configured endpoint answered (RPC failover); never the URL itself */
  via?: "primary" | "fallback";
}

export interface Sourced<T> {
  value: T | null;
  status: SourceStatus;
  source: SourceRef;
  /** ISO time the response was received. */
  fetchedAt: string;
  /** ISO time the provider says the data was observed (e.g. last_updated), if any. */
  observedAt?: string;
  /**
   * now - (observedAt ?? fetchedAt), in seconds, at creation time.
   * null = age cannot be determined (unparseable timestamp); such data is never treated as fresh.
   */
  ageSeconds: number | null;
  http?: HttpMeta;
}

function ageFrom(fetchedAt: string, observedAt?: string): number | null {
  const base = Date.parse(observedAt ?? fetchedAt);
  if (Number.isNaN(base)) return null;
  return Math.max(0, Math.round((Date.now() - base) / 1000));
}

export function sourcedOk<T>(
  value: T,
  source: SourceRef,
  fetchedAt: string,
  opts: { observedAt?: string; http?: HttpMeta } = {},
): Sourced<T> {
  const out: Sourced<T> = {
    value,
    status: "ok",
    source,
    fetchedAt,
    ageSeconds: ageFrom(fetchedAt, opts.observedAt),
  };
  if (opts.observedAt !== undefined) out.observedAt = opts.observedAt;
  if (opts.http !== undefined) out.http = opts.http;
  return out;
}

export function sourcedMissing<T>(
  status: Exclude<SourceStatus, "ok">,
  source: SourceRef,
  fetchedAt: string,
  opts: { observedAt?: string; http?: HttpMeta; value?: T | null } = {},
): Sourced<T> {
  const out: Sourced<T> = {
    value: opts.value ?? null,
    status,
    source,
    fetchedAt,
    ageSeconds: ageFrom(fetchedAt, opts.observedAt),
  };
  if (opts.observedAt !== undefined) out.observedAt = opts.observedAt;
  if (opts.http !== undefined) out.http = opts.http;
  return out;
}

/**
 * Marks an ok value as stale if older than maxAgeSeconds or if its age is unknown (null).
 * Never upgrades a missing value.
 */
export function withStaleness<T>(s: Sourced<T>, maxAgeSeconds: number): Sourced<T> {
  if (s.status !== "ok") return s;
  if (s.ageSeconds === null || s.ageSeconds > maxAgeSeconds) return { ...s, status: "stale" };
  return s;
}

/** Parses a numeric string/number; anything non-finite or missing becomes null (never 0). */
export function num(x: unknown): number | null {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (typeof x === "string" && x.trim() !== "") {
    const n = Number(x);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export const nowIso = () => new Date().toISOString();
