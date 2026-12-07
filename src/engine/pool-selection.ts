// Picks the pool used for the trade-to-liquidity ratio. Highest reserve_in_usd is NEVER the criterion.
import type { PoolSummary } from "../data/coingecko.js";
import type { JupiterQuote } from "../data/jupiter.js";

export type PoolSelectionMethod = "routed_pool" | "fallback_top_volume" | "none";

export interface PoolSelection {
  method: PoolSelectionMethod;
  pool: PoolSummary | null;
  /** amountUsd / reserveUsd × 100; null when unknown */
  ratioPct: number | null;
  detail: string;
}

export function ratioPct(amountUsd: number, reserveUsd: number | null): number | null {
  if (reserveUsd === null || !(reserveUsd > 0)) return null;
  return (amountUsd / reserveUsd) * 100;
}

/**
 * 1. Legs of the buy route that touch the target mint → match ammKey to a CoinGecko pool address.
 *    Several matches → the highest ratio (most conservative).
 * 2. Otherwise (RFQ route, unknown AMM) → the pool with the highest 24h volume.
 */
export function selectPool(mint: string, amountUsd: number, buy: JupiterQuote | null, pools: PoolSummary[] | null): PoolSelection {
  if (!pools || pools.length === 0) {
    return { method: "none", pool: null, ratioPct: null, detail: "no CoinGecko pools available" };
  }
  const byAddress = new Map(pools.map((p) => [p.address, p]));
  const legs = (buy?.routeLegs ?? []).filter((l) => l.inputMint === mint || l.outputMint === mint);
  const matched = legs.map((l) => byAddress.get(l.ammKey)).filter((p): p is PoolSummary => p !== undefined);

  if (matched.length > 0) {
    let best: PoolSummary = matched[0]!;
    let bestRatio = ratioPct(amountUsd, best.reserveUsd);
    for (const p of matched.slice(1)) {
      const r = ratioPct(amountUsd, p.reserveUsd);
      // unknown reserve is the most conservative outcome
      if (bestRatio !== null && (r === null || r > bestRatio)) {
        best = p;
        bestRatio = r;
      }
    }
    return { method: "routed_pool", pool: best, ratioPct: bestRatio, detail: `${matched.length} route leg(s) matched CoinGecko pools` };
  }

  const fallback = [...pools]
    .filter((p) => p.volumeUsdH24 !== null)
    .sort((a, b) => (b.volumeUsdH24 as number) - (a.volumeUsdH24 as number) || a.address.localeCompare(b.address))[0];
  if (!fallback) {
    return { method: "none", pool: null, ratioPct: null, detail: "no pool with known 24h volume" };
  }
  const why = legs.length === 0 ? "no route leg touches the token" : buy?.swapType === "rfq" ? "RFQ route" : "route AMM not listed in CoinGecko pools";
  return { method: "fallback_top_volume", pool: fallback, ratioPct: ratioPct(amountUsd, fallback.reserveUsd), detail: why };
}
