// Live evidence collection (mainnet, read-only). Workers-compatible: uses only the adapters.
import { MINTS, USDC_DECIMALS, type AgentGuardConfig } from "../config.js";
import { createCoinGecko } from "../data/coingecko.js";
import { createJupiter } from "../data/jupiter.js";
import { createSolanaRpc, type MintAccount } from "../data/solana-rpc.js";
import { SNAPSHOT_SCHEMA_VERSION, type EvidenceSnapshot, type RoundTripEvidence, type TradeIntent } from "../engine/types.js";
import { requestCounter } from "../lib/http.js";
import { nowIso, type Sourced } from "../lib/sourced.js";

export interface GatherOptions {
  /** informational round trips (e.g. [100, 1000, 10000]); the decision always uses intent.amountUsd */
  sizesUsd?: number[];
  /** optional mint-account source (e.g. a cached RPC read in the Worker); defaults to a live RPC call */
  mintAccount?: (mint: string) => Promise<Sourced<MintAccount>>;
}

function usdcBase(amountUsd: number): bigint {
  return BigInt(Math.round(amountUsd * 10 ** USDC_DECIMALS));
}

export async function gatherEvidence(intent: TradeIntent, config: AgentGuardConfig, opts: GatherOptions = {}): Promise<EvidenceSnapshot> {
  const cg = createCoinGecko(config);
  const jup = createJupiter(config);
  const rpc = createSolanaRpc(config);
  const before = { ...requestCounter };

  async function roundTrip(amountUsd: number): Promise<RoundTripEvidence> {
    const buy = await jup.order(MINTS.USDC, intent.mint, usdcBase(amountUsd));
    if (buy.status !== "ok" || !buy.value) return { amountUsd, buy, sell: null };
    const sell = await jup.order(intent.mint, MINTS.USDC, buy.value.outAmount);
    return { amountUsd, buy, sell };
  }

  // CoinGecko / RPC run alongside the (rate-limited) Jupiter round trip.
  // Reference price: aggregated /simple/price when the token has a coingecko_coin_id, else onchain token price.
  const infoP = cg.tokenInfo(intent.mint);
  const priceP = infoP.then((i) => {
    const coinId = i.status === "ok" ? i.value?.coingeckoCoinId : null;
    return coinId ? cg.aggregatedPrice(coinId) : cg.tokenPrice(intent.mint);
  });
  const [price, pools, tokenInfo, mintAccount, rt] = await Promise.all([
    priceP,
    cg.tokenPools(intent.mint),
    infoP,
    opts.mintAccount ? opts.mintAccount(intent.mint) : rpc.getMintAccount(intent.mint),
    roundTrip(intent.amountUsd),
  ]);

  let sizeTable: RoundTripEvidence[] | undefined;
  if (opts.sizesUsd?.length) {
    sizeTable = [];
    for (const usd of opts.sizesUsd) sizeTable.push(usd === intent.amountUsd ? rt : await roundTrip(usd));
  }

  const snap: EvidenceSnapshot = {
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    simulation: false,
    mint: intent.mint,
    collectedAt: nowIso(),
    price,
    pools,
    roundTrip: rt,
    tokenInfo,
    mintAccount,
    // Counters are process-wide; concurrent gathers in one isolate would overlap.
    requests: {
      jupiter: requestCounter.jupiter - before.jupiter,
      coingecko: requestCounter.coingecko - before.coingecko,
      solanaRpc: requestCounter["solana-rpc"] - before["solana-rpc"],
    },
  };
  if (sizeTable) snap.sizeTable = sizeTable;
  return snap;
}
