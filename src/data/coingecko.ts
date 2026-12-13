// CoinGecko onchain (GeckoTerminal) adapter. Workers-compatible.
// Key goes only in the plan-specific header; endpoints recorded without host or key.
// Field names verified against live pro-api responses (2026-12-07).

import type { AgentGuardConfig } from "../config.js";
import { httpJson } from "../lib/http.js";
import { num, nowIso, sourcedMissing, sourcedOk, type HttpMeta, type Sourced, type SourceRef } from "../lib/sourced.js";

export const CG_NETWORK = "solana";

/** CoinGecko authority / honeypot flags arrive as strings; anything but "yes"/"no" stays unknown. */
export type Flag = "yes" | "no" | "unknown";
const flag = (x: unknown): Flag => (x === "yes" || x === "no" ? x : "unknown");

export interface PoolSummary {
  address: string;
  name: string | null;
  dex: string | null;
  baseMint: string | null;
  quoteMint: string | null;
  /** null when CoinGecko returns null — never coerced to 0. */
  reserveUsd: number | null;
  volumeUsdH24: number | null;
  baseTokenPriceUsd: number | null;
  quoteTokenPriceUsd: number | null;
  createdAt: string | null;
}

export interface Candle {
  /** unix seconds */
  t: number;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
}

export interface TokenInfo {
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  mintAuthority: Flag;
  freezeAuthority: Flag;
  isHoneypot: Flag;
  holdersCount: number | null;
  /** holders.distribution_percentage.top_10, null if absent */
  top10Pct: number | null;
  holdersLastUpdated: string | null;
  gtScore: number | null;
  gtVerified: boolean | null;
  /** CoinGecko aggregated coin id (e.g. "wrapped-solana"); null for unlisted tokens */
  coingeckoCoinId: string | null;
}

/**
 * Reference price for the deviation check.
 * aggregated: /simple/price for the token's coingecko_coin_id (observedAt = last_updated_at).
 * onchain_fallback: onchain token_price for unlisted tokens (no observed time in the response).
 */
export type PriceReference = "aggregated" | "onchain_fallback";
export interface PriceRef {
  priceUsd: number;
  reference: PriceReference;
  coinId: string | null;
}

export interface TopHolder {
  rank: number | null;
  address: string;
  label: string | null;
  amount: number | null;
  percentage: number | null;
  valueUsd: number | null;
}

export interface TopHolders {
  /** CoinGecko marks this endpoint Beta: never treat as safe evidence on its own. */
  beta: true;
  holders: TopHolder[];
}

const stripNet = (id: unknown): string | null =>
  typeof id === "string" ? (id.startsWith(`${CG_NETWORK}_`) ? id.slice(CG_NETWORK.length + 1) : id) : null;

// Minimal structural typing of the JSON:API payloads we read.
type Obj = Record<string, any>;

export function createCoinGecko(cfg: AgentGuardConfig) {
  const { baseUrl, apiKey, keyHeader } = cfg.coingecko;

  async function get(endpoint: string): Promise<{ body: Obj | null; meta: HttpMeta; fetchedAt: string; ref: SourceRef }> {
    const ref: SourceRef = { provider: "coingecko", endpoint: endpoint.split("?")[0]!, network: "mainnet" };
    if (!apiKey) {
      return { body: null, meta: { httpStatus: null, durationMs: 0, retried: false, error: "COINGECKO_API_KEY missing" }, fetchedAt: nowIso(), ref };
    }
    const r = await httpJson<Obj>({ provider: "coingecko", url: baseUrl + endpoint, headers: { [keyHeader]: apiKey } });
    return { body: r.ok ? r.body : null, meta: r.meta, fetchedAt: nowIso(), ref };
  }

  const pool = (d: Obj): PoolSummary => {
    const a: Obj = d.attributes ?? {};
    const rel: Obj = d.relationships ?? {};
    return {
      address: String(a.address ?? stripNet(d.id) ?? ""),
      name: a.name ?? null,
      dex: rel.dex?.data?.id ?? null,
      baseMint: stripNet(rel.base_token?.data?.id),
      quoteMint: stripNet(rel.quote_token?.data?.id),
      reserveUsd: num(a.reserve_in_usd),
      volumeUsdH24: num(a.volume_usd?.h24),
      baseTokenPriceUsd: num(a.base_token_price_usd),
      quoteTokenPriceUsd: num(a.quote_token_price_usd),
      createdAt: a.pool_created_at ?? null,
    };
  };

  return {
    async networks(page = 1): Promise<Sourced<{ id: string; name: string | null }[]>> {
      const r = await get(`/onchain/networks?page=${page}`);
      const data = r.body?.data;
      if (!Array.isArray(data)) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      return sourcedOk(
        data.map((n: Obj) => ({ id: String(n.id), name: n.attributes?.name ?? null })),
        r.ref,
        r.fetchedAt,
        { http: r.meta },
      );
    },

    async tokenPrice(mint: string): Promise<Sourced<PriceRef>> {
      const r = await get(`/onchain/simple/networks/${CG_NETWORK}/token_price/${mint}`);
      const prices: Obj | undefined = r.body?.data?.attributes?.token_prices;
      if (!prices) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      const p = num(prices[mint]);
      if (p === null) return sourcedMissing("unknown", r.ref, r.fetchedAt, { http: r.meta });
      return sourcedOk({ priceUsd: p, reference: "onchain_fallback" as const, coinId: null }, r.ref, r.fetchedAt, { http: r.meta });
    },

    /** Aggregated price for a listed coin; observedAt from last_updated_at (unix seconds). */
    async aggregatedPrice(coinId: string): Promise<Sourced<PriceRef>> {
      const r = await get(`/simple/price?ids=${encodeURIComponent(coinId)}&vs_currencies=usd&include_last_updated_at=true`);
      const entry: Obj | undefined = r.body?.[coinId];
      if (!entry) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      const p = num(entry.usd);
      if (p === null) return sourcedMissing("unknown", r.ref, r.fetchedAt, { http: r.meta });
      const opts: { http: HttpMeta; observedAt?: string } = { http: r.meta };
      const t = num(entry.last_updated_at);
      if (t !== null) opts.observedAt = new Date(t * 1000).toISOString();
      return sourcedOk({ priceUsd: p, reference: "aggregated" as const, coinId }, r.ref, r.fetchedAt, opts);
    },

    async tokenPools(mint: string, page = 1): Promise<Sourced<PoolSummary[]>> {
      const r = await get(`/onchain/networks/${CG_NETWORK}/tokens/${mint}/pools?page=${page}`);
      const data = r.body?.data;
      if (!Array.isArray(data)) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      return sourcedOk(data.map(pool), r.ref, r.fetchedAt, { http: r.meta });
    },

    async newPools(page = 1): Promise<Sourced<PoolSummary[]>> {
      const r = await get(`/onchain/networks/${CG_NETWORK}/new_pools?page=${page}`);
      const data = r.body?.data;
      if (!Array.isArray(data)) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      return sourcedOk(data.map(pool), r.ref, r.fetchedAt, { http: r.meta });
    },

    /** Trending pools on Solana (verified live 2026-12-13: 20 per page). */
    async trendingPools(page = 1): Promise<Sourced<PoolSummary[]>> {
      const r = await get(`/onchain/networks/${CG_NETWORK}/trending_pools?page=${page}`);
      const data = r.body?.data;
      if (!Array.isArray(data)) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      return sourcedOk(data.map(pool), r.ref, r.fetchedAt, { http: r.meta });
    },

    /** Several pools in one request (up to 30 addresses); unknown addresses are simply absent (verified live). */
    async poolsMulti(addresses: string[]): Promise<Sourced<PoolSummary[]>> {
      const r = await get(`/onchain/networks/${CG_NETWORK}/pools/multi/${addresses.map(encodeURIComponent).join(",")}`);
      const data = r.body?.data;
      if (!Array.isArray(data)) return sourcedMissing("unavailable", { ...r.ref, endpoint: `/onchain/networks/${CG_NETWORK}/pools/multi` }, r.fetchedAt, { http: r.meta });
      return sourcedOk(data.map(pool), { ...r.ref, endpoint: `/onchain/networks/${CG_NETWORK}/pools/multi` }, r.fetchedAt, { http: r.meta });
    },

    /** Candles newest-first, as CoinGecko returns them. */
    async poolOhlcv(poolAddress: string, timeframe: "day" | "hour" | "minute" = "day", limit?: number): Promise<Sourced<Candle[]>> {
      const q = limit ? `?limit=${limit}` : "";
      const r = await get(`/onchain/networks/${CG_NETWORK}/pools/${poolAddress}/ohlcv/${timeframe}${q}`);
      const list = r.body?.data?.attributes?.ohlcv_list;
      if (!Array.isArray(list)) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      const candles: Candle[] = list
        .filter((c: unknown): c is unknown[] => Array.isArray(c) && c.length >= 6)
        .map((c) => ({ t: Number(c[0]), open: num(c[1]), high: num(c[2]), low: num(c[3]), close: num(c[4]), volume: num(c[5]) }));
      const newest = candles[0];
      const opts: { http: HttpMeta; observedAt?: string } = { http: r.meta };
      if (newest && Number.isFinite(newest.t)) opts.observedAt = new Date(newest.t * 1000).toISOString();
      return sourcedOk(candles, r.ref, r.fetchedAt, opts);
    },

    async tokenInfo(mint: string): Promise<Sourced<TokenInfo>> {
      const r = await get(`/onchain/networks/${CG_NETWORK}/tokens/${mint}/info`);
      const a: Obj | undefined = r.body?.data?.attributes;
      if (!a) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      const lastUpdated: string | null = a.holders?.last_updated ?? null;
      const info: TokenInfo = {
        address: String(a.address ?? mint),
        name: a.name ?? null,
        symbol: a.symbol ?? null,
        decimals: num(a.decimals),
        mintAuthority: flag(a.mint_authority),
        freezeAuthority: flag(a.freeze_authority),
        isHoneypot: flag(a.is_honeypot),
        holdersCount: num(a.holders?.count),
        top10Pct: num(a.holders?.distribution_percentage?.top_10),
        holdersLastUpdated: lastUpdated,
        gtScore: num(a.gt_score),
        gtVerified: typeof a.gt_verified === "boolean" ? a.gt_verified : null,
        coingeckoCoinId: typeof a.coingecko_coin_id === "string" && a.coingecko_coin_id ? a.coingecko_coin_id : null,
      };
      const opts: { http: HttpMeta; observedAt?: string } = { http: r.meta };
      if (lastUpdated) opts.observedAt = lastUpdated;
      return sourcedOk(info, r.ref, r.fetchedAt, opts);
    },

    /** Beta endpoint. Solana returns up to 40 holders with ?holders=40 (verified). */
    async topHolders(mint: string, count = 40): Promise<Sourced<TopHolders>> {
      const r = await get(`/onchain/networks/${CG_NETWORK}/tokens/${mint}/top_holders?holders=${count}`);
      const a: Obj | undefined = r.body?.data?.attributes;
      if (!a || !Array.isArray(a.holders)) return sourcedMissing("unavailable", r.ref, r.fetchedAt, { http: r.meta });
      const holders: TopHolder[] = a.holders.map((h: Obj) => ({
        rank: num(h.rank),
        address: String(h.address ?? ""),
        label: h.label ?? null,
        amount: num(h.amount),
        percentage: num(h.percentage),
        valueUsd: num(h.value),
      }));
      const opts: { http: HttpMeta; observedAt?: string } = { http: r.meta };
      if (typeof a.last_updated_at === "string") opts.observedAt = a.last_updated_at;
      return sourcedOk({ beta: true as const, holders }, r.ref, r.fetchedAt, opts);
    },
  };
}

export type CoinGeckoClient = ReturnType<typeof createCoinGecko>;
