// Every piece of external evidence carries where it came from and how old it is.
// "unknown" / "unavailable" are never coerced to false or 0: value stays null.

export type Provider = "coingecko" | "jupiter" | "solana-rpc";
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
}

export interface Sourced<T> {
  value: T | null;
  status: SourceStatus;
  source: SourceRef;
  /** ISO time the response was received. */
  fetchedAt: string;
  /** ISO time the provider says the data was observed (e.g. last_updated), if any. */
  observedAt?: string;
  /** now - (observedAt ?? fetchedAt), in seconds, at creation time. */
  ageSeconds: number;
  http?: HttpMeta;
}

function ageFrom(fetchedAt: string, observedAt?: string): number {
  const base = Date.parse(observedAt ?? fetchedAt);
  if (Number.isNaN(base)) return 0;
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

/** Marks an ok value as stale if older than maxAgeSeconds. Never upgrades a missing value. */
export function withStaleness<T>(s: Sourced<T>, maxAgeSeconds: number): Sourced<T> {
  if (s.status === "ok" && s.ageSeconds > maxAgeSeconds) return { ...s, status: "stale" };
  return s;
}
