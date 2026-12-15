// Display helpers. Rule values go through the server's own derivedObserved (shared module, not a copy):
// provider prices and pool reserves never reach the page, only derived figures.
import { derivedObserved, shortMint } from "../../src/mcp/format";
import type { RuleResult } from "../../src/engine/types";

export { shortMint };

export const RULE_LABEL: Record<string, string> = {
  intent_valid: "Intent well-formed",
  sell_route: "Sell route (token → USDC)",
  round_trip_loss: "Round-trip loss",
  trade_to_liquidity: "Trade size / pool liquidity",
  price_deviation: "Price deviation",
  source_disagreement: "Source consistency",
  freeze_authority: "Freeze authority",
  mint_authority: "Mint authority",
  honeypot: "Honeypot flag",
  t22_transfer_hook: "Token-2022 transfer hook",
  t22_permanent_delegate: "Token-2022 permanent delegate",
  t22_non_transferable: "Token-2022 non-transferable",
  t22_transfer_fee: "Token-2022 transfer fee",
  t22_unknown_extension: "Token-2022 unknown extension",
  top10_holders: "Top-10 holder share",
  age_quote: "Quote age",
  age_price: "Price age",
  age_pools: "Pool data age",
  age_token_info: "Token info age",
};

const KEY_LABEL: Record<string, string> = {
  ratioPct: "ratio",
  deviationPct: "deviation",
  lossPct: "loss",
  top10Pct: "top 10",
  poolSelection: "pool",
  mintMatchesEvidence: "mint matches",
  amountUsd: "usd",
  sellQuote: "sell quote",
};

function scalar(key: string, v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") return /pct$/i.test(key) ? `${round(v)} %` : String(round(v));
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v)) return v.length ? v.map((x) => scalar("", x)).join(" → ") : "none";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const round = (n: number) => (Math.abs(n) >= 100 ? Math.round(n * 10) / 10 : Math.round(n * 10000) / 10000);

/** Observed value as text (derived figures only). */
export function observedText(r: RuleResult): string {
  const v = derivedObserved(r);
  if (v === null || v === undefined) return "none";
  if (typeof v === "number") {
    if (r.id.startsWith("age_")) return ageText(v);
    if (r.id === "round_trip_loss") return `${round(v)} %`;
    return String(round(v));
  }
  if (typeof v !== "object" || Array.isArray(v)) return scalar(r.id, v);
  return Object.entries(v as Record<string, unknown>)
    .map(([k, x]) => `${KEY_LABEL[k] ?? k} ${scalar(k, x)}`)
    .join(" · ");
}

/** Short form for small cards: only the headline figure of a multi-part observed value (e.g. "ratio 0.0018 %"). */
export function compactObservedText(r: RuleResult): string {
  const v = derivedObserved(r);
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const first = Object.entries(v as Record<string, unknown>).find(([k, x]) => /pct$/i.test(k) && typeof x === "number");
    if (first) return `${KEY_LABEL[first[0]] ?? first[0]} ${scalar(first[0], first[1])}`;
  }
  return observedText(r);
}

export function ageText(s: number | null | undefined): string {
  if (s === null || s === undefined) return "—";
  if (s < 120) return `${s} s`;
  if (s < 7200) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

/** Endpoint paths carry the mint; shorten it so the column stays readable. */
export const endpointText = (e: string, mint: string) => e.split(mint).join(shortMint(mint));

export function timeText(iso: string): string {
  const d = new Date(iso);
  return d.toISOString().slice(11, 16) + " UTC";
}
export function dateTimeText(iso: string): string {
  const d = new Date(iso);
  return `${d.toISOString().slice(5, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}
export function agoText(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
