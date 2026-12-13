// Jupiter Swap API v2 quote adapter: GET /swap/v2/order WITHOUT taker (quote only, no transaction).
// Header x-api-key. Free plan: 1 request / 2 s (enforced in lib/http.ts).
// Field names verified against a live response (2026-12-07).

import type { AgentGuardConfig } from "../config.js";
import { httpJson } from "../lib/http.js";
import { num, nowIso, sourcedMissing, sourcedOk, type Sourced, type SourceRef } from "../lib/sourced.js";

export interface RouteLeg {
  /** pool / AMM account (for RFQ: the maker) */
  ammKey: string;
  label: string | null;
  inputMint: string;
  outputMint: string;
  percent: number | null;
  bps: number | null;
}

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  /** base units, as returned */
  inAmount: string;
  /** quoted output in base units — the quote price */
  outAmount: string;
  /** slippage floor in base units — NOT the quote price */
  otherAmountThreshold: string | null;
  slippageBps: number | null;
  /** raw string as returned; observed to be a fraction (0.00015 = 0.015 %) */
  priceImpactPct: string | null;
  /** number as returned; observed to be a percentage (priceImpactPct × 100) */
  priceImpact: number | null;
  routeLabels: string[];
  routeLegs: RouteLeg[];
  swapType: string | null;
  router: string | null;
  mode: string | null;
  feeBps: number | null;
  inUsdValue: number | null;
  outUsdValue: number | null;
}

type Obj = Record<string, any>;

export function createJupiter(cfg: AgentGuardConfig) {
  const { baseUrl, apiKey } = cfg.jupiter;
  const endpoint = "/swap/v2/order";

  return {
    /** amount is in base units of inputMint. */
    async order(inputMint: string, outputMint: string, amount: bigint | string): Promise<Sourced<JupiterQuote>> {
      const ref: SourceRef = { provider: "jupiter", endpoint, network: "mainnet" };
      if (!apiKey) {
        return sourcedMissing("unavailable", ref, nowIso(), {
          http: { httpStatus: null, durationMs: 0, retried: false, error: "JUPITER_API_KEY missing" },
        });
      }
      const qs = new URLSearchParams({ inputMint, outputMint, amount: String(amount) });
      const r = await httpJson<Obj>({ provider: "jupiter", url: `${baseUrl}${endpoint}?${qs}`, headers: { "x-api-key": apiKey }, ...(cfg.jupiter.minIntervalMs ? { minIntervalMs: cfg.jupiter.minIntervalMs } : {}) });
      const fetchedAt = nowIso();
      const b = r.body;
      if (!r.ok || !b || typeof b.outAmount !== "string" || b.outAmount === "") {
        const meta = { ...r.meta };
        const providerErr = b?.errorMessage ?? b?.error;
        if (typeof providerErr === "string") meta.error = `${meta.error ? meta.error + ": " : ""}${providerErr.slice(0, 200)}`;
        else if (!meta.error) meta.error = "no route / no outAmount";
        return sourcedMissing("unavailable", ref, fetchedAt, { http: meta });
      }
      const routeLabels: string[] = Array.isArray(b.routePlan)
        ? b.routePlan.map((s: Obj) => s?.swapInfo?.label).filter((l: unknown): l is string => typeof l === "string")
        : [];
      const quote: JupiterQuote = {
        inputMint: String(b.inputMint ?? inputMint),
        outputMint: String(b.outputMint ?? outputMint),
        inAmount: String(b.inAmount ?? amount),
        outAmount: b.outAmount,
        otherAmountThreshold: typeof b.otherAmountThreshold === "string" ? b.otherAmountThreshold : null,
        slippageBps: num(b.slippageBps),
        priceImpactPct: typeof b.priceImpactPct === "string" ? b.priceImpactPct : null,
        priceImpact: num(b.priceImpact),
        routeLabels,
        routeLegs: Array.isArray(b.routePlan)
          ? b.routePlan
              .filter((s: Obj) => typeof s?.swapInfo?.ammKey === "string")
              .map((s: Obj) => ({
                ammKey: s.swapInfo.ammKey,
                label: typeof s.swapInfo.label === "string" ? s.swapInfo.label : null,
                inputMint: String(s.swapInfo.inputMint ?? ""),
                outputMint: String(s.swapInfo.outputMint ?? ""),
                percent: num(s.percent),
                bps: num(s.bps),
              }))
          : [],
        swapType: b.swapType ?? null,
        router: b.router ?? null,
        mode: b.mode ?? null,
        feeBps: num(b.feeBps),
        inUsdValue: num(b.inUsdValue),
        outUsdValue: num(b.outUsdValue),
      };
      return sourcedOk(quote, ref, fetchedAt, { http: r.meta });
    },
  };
}

export type JupiterClient = ReturnType<typeof createJupiter>;
