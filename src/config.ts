// Workers-compatible: takes an env record (Worker bindings or process.env from scripts).
// Never logs or returns key values outside of the request header builders.

export type CoinGeckoPlan = "pro" | "demo";

export interface AgentGuardConfig {
  coingecko: {
    apiKey: string | null;
    plan: CoinGeckoPlan;
    baseUrl: string;
    keyHeader: "x-cg-pro-api-key" | "x-cg-demo-api-key";
  };
  jupiter: {
    apiKey: string | null;
    baseUrl: string;
    /** optional slower request spacing (Mallory cron: 4000 ms = half the free plan quota) */
    minIntervalMs?: number;
  };
  solana: {
    /** primary RPC; may embed a provider key (Worker secret / .env), never logged or returned */
    rpcUrl: string;
    /** optional keyless fallback, used on 429 / 5xx / timeout of the primary */
    fallbackRpcUrl: string | null;
  };
}

export const MINTS = {
  SOL: "So11111111111111111111111111111111111111112",
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
} as const;

export const USDC_DECIMALS = 6;

const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";

function clean(v: string | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

export function loadConfig(env: Record<string, string | undefined>): AgentGuardConfig {
  const planRaw = clean(env.COINGECKO_PLAN) ?? "pro";
  if (planRaw !== "pro" && planRaw !== "demo") {
    throw new Error(`COINGECKO_PLAN must be "pro" or "demo"`);
  }
  const plan: CoinGeckoPlan = planRaw;
  return {
    coingecko: {
      apiKey: clean(env.COINGECKO_API_KEY),
      plan,
      baseUrl: plan === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3",
      keyHeader: plan === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key",
    },
    jupiter: {
      apiKey: clean(env.JUPITER_API_KEY),
      baseUrl: "https://api.jup.ag",
    },
    solana: {
      rpcUrl: clean(env.SOLANA_RPC_URL) ?? DEFAULT_RPC,
      fallbackRpcUrl: clean(env.SOLANA_RPC_FALLBACK_URL),
    },
  };
}
