// Engine types. Pure data; no I/O.
import type { PoolSummary, PriceRef, TokenInfo } from "../data/coingecko.js";
import type { JupiterQuote } from "../data/jupiter.js";
import type { MintAccount } from "../data/solana-rpc.js";
import type { Sourced } from "../lib/sourced.js";

export const ENGINE_VERSION = "0.1.0";
export const SNAPSHOT_SCHEMA_VERSION = "1";

export type Verdict = "ALLOW" | "MANUAL_CONFIRM" | "BLOCK";

export interface TradeIntent {
  mint: string;
  /** This version only evaluates USDC -> token buys. */
  side: "buy";
  amountUsd: number;
}

export interface RoundTripEvidence {
  amountUsd: number;
  /** USDC -> token */
  buy: Sourced<JupiterQuote>;
  /** token -> USDC using buy.outAmount; null when the buy leg failed */
  sell: Sourced<JupiterQuote> | null;
}

export interface RequestCounts {
  jupiter: number;
  coingecko: number;
  solanaRpc: number;
}

export interface EvidenceSnapshot {
  schema_version: typeof SNAPSHOT_SCHEMA_VERSION;
  /** true when any part is synthetic or injected; such snapshots are labelled SIMULATION everywhere */
  simulation: boolean;
  mint: string;
  collectedAt: string;
  /** reference price: aggregated (listed coin) or onchain token price (unlisted) */
  price: Sourced<PriceRef>;
  pools: Sourced<PoolSummary[]>;
  /** round trip for the intent amount — the one the decision uses */
  roundTrip: RoundTripEvidence;
  /** optional informational round trips (e.g. 100 / 1,000 / 10,000 USD); never used for the decision */
  sizeTable?: RoundTripEvidence[];
  tokenInfo: Sourced<TokenInfo>;
  mintAccount: Sourced<MintAccount>;
  requests?: RequestCounts;
}

export interface Policy {
  policy_version: string;
  description?: string;
  combine?: string;
  rules: {
    sell_route: { no_route: Verdict };
    round_trip_loss_pct: { allow_max: number; block_above: number };
    trade_to_liquidity_pct: { allow_max: number; block_above: number };
    price_deviation_pct: { allow_max: number; block_above: number };
    source_disagreement: { liquidity_ratio_max_pct: number; loss_above_pct: number; result: Verdict };
    freeze_authority: { present: Verdict; allowlist: string[] };
    mint_authority: { present: Verdict };
    honeypot: { yes: Verdict; unknown_without_exit_evidence: Verdict };
    token2022: {
      known_benign: string[];
      transferHook: { active_or_activatable: Verdict };
      permanentDelegate: Verdict;
      nonTransferable: Verdict;
      unknown_extension: Verdict;
      transfer_fee_pct: { allow_max: number; block_above: number };
    };
    top10_holders_pct: { manual_above: number; exempt: string[] };
    data_age_seconds: {
      quote_max: number;
      price_max: number;
      pool_max: number;
      token_info_max: number;
      stale_or_missing: Verdict;
    };
  };
}

export interface RuleResult {
  id: string;
  result: Verdict;
  /** JSON-serialisable observed value; null when unknown */
  observed: unknown;
  limit: string;
  sourceEndpoint: string;
  ageSeconds: number | null;
  reason: string;
}

export interface Decision {
  decision: Verdict;
  rules: RuleResult[];
  policy_version: string;
  policy_hash: string;
  engine_version: string;
  intent: TradeIntent;
  evaluatedAt: string;
  simulation: boolean;
}
