// Deterministic policy rules. Pure functions: no network, no clock (evaluation time is passed in).
// Missing / stale / unknown evidence never yields ALLOW.
import type { JupiterQuote } from "../data/jupiter.js";
import type { MintExtension } from "../data/solana-rpc.js";
import type { Sourced } from "../lib/sourced.js";
import { selectPool, type PoolSelection } from "./pool-selection.js";
import type { EvidenceSnapshot, Policy, RuleResult, TradeIntent, Verdict } from "./types.js";

export interface RuleContext {
  intent: TradeIntent;
  snap: EvidenceSnapshot;
  policy: Policy;
  /** evaluation time, ms since epoch (parsed from the nowIso argument) */
  nowMs: number;
}

const USDC_DECIMALS = 6;

// ---------- helpers ----------
export function ageAt(s: Sourced<unknown> | null | undefined, nowMs: number): number | null {
  if (!s) return null;
  const base = Date.parse(s.observedAt ?? s.fetchedAt);
  if (Number.isNaN(base) || Number.isNaN(nowMs)) return null;
  return Math.max(0, Math.round((nowMs - base) / 1000));
}

const ep = (s: Sourced<unknown> | null | undefined) => (s ? `${s.source.provider}:${s.source.endpoint}` : "n/a");

function band(value: number, allowMax: number, blockAbove: number, mid: Verdict = "MANUAL_CONFIRM"): Verdict {
  if (value > blockAbove) return "BLOCK";
  if (value > allowMax) return mid;
  return "ALLOW";
}

const round = (n: number | null, d = 4) => (n === null ? null : Math.round(n * 10 ** d) / 10 ** d);

/** Sell quote failed because Jupiter found no route (as opposed to timeout / rate limit / server error). */
export function isNoRoute(s: Sourced<JupiterQuote> | null): boolean {
  if (!s || s.status === "ok") return false;
  const code = s.http?.httpStatus;
  const err = s.http?.error ?? "";
  if (code === 400 && /failed to get quotes|no route/i.test(err)) return true;
  if (code === 200 && /no route|no outAmount/i.test(err)) return true;
  return false;
}

/** (in − out) / in × 100 in USDC base units; null if either leg is missing. */
export function roundTripLossPct(buy: Sourced<JupiterQuote> | null, sell: Sourced<JupiterQuote> | null): number | null {
  if (buy?.status !== "ok" || !buy.value || sell?.status !== "ok" || !sell.value) return null;
  try {
    const inBase = BigInt(buy.value.inAmount);
    const out = BigInt(sell.value.outAmount);
    if (inBase <= 0n) return null;
    return Number(((inBase - out) * 1_000_000n) / inBase) / 10_000;
  } catch {
    return null;
  }
}

function lossOf(ctx: RuleContext): number | null {
  return roundTripLossPct(ctx.snap.roundTrip.buy, ctx.snap.roundTrip.sell);
}

export function poolSelectionOf(ctx: RuleContext): PoolSelection {
  const buy = ctx.snap.roundTrip.buy.status === "ok" ? ctx.snap.roundTrip.buy.value : null;
  const pools = ctx.snap.pools.status === "ok" ? ctx.snap.pools.value : null;
  return selectPool(ctx.intent.mint, ctx.intent.amountUsd, buy, pools);
}

function rpcExtensions(ctx: RuleContext): MintExtension[] | null {
  const m = ctx.snap.mintAccount;
  return m.status === "ok" && m.value ? m.value.extensions : null;
}

function missing(id: string, s: Sourced<unknown> | null, limit: string, reason: string, ctx: RuleContext): RuleResult {
  return { id, result: "MANUAL_CONFIRM", observed: null, limit, sourceEndpoint: ep(s), ageSeconds: ageAt(s, ctx.nowMs), reason };
}

// ---------- intent sanity ----------
export function ruleIntent(ctx: RuleContext): RuleResult {
  const { intent, snap } = ctx;
  const okAmount = Number.isFinite(intent.amountUsd) && intent.amountUsd > 0;
  const okSide = intent.side === "buy";
  const okMint = intent.mint === snap.mint;
  const ok = okAmount && okSide && okMint;
  return {
    id: "intent_valid",
    result: ok ? "ALLOW" : "BLOCK",
    observed: { side: intent.side, amountUsd: intent.amountUsd, mintMatchesEvidence: okMint },
    limit: "side=buy, amountUsd>0, evidence for the same mint",
    sourceEndpoint: "intent",
    ageSeconds: null,
    reason: ok ? "intent well-formed" : "invalid intent or evidence for a different mint",
  };
}

// ---------- exitability ----------
export function ruleSellRoute(ctx: RuleContext): RuleResult {
  const { buy, sell } = ctx.snap.roundTrip;
  const limit = "token -> USDC quote must exist";
  if (buy.status !== "ok") return missing("sell_route", buy, limit, "buy quote unavailable; exit cannot be tested", ctx);
  if (sell?.status === "ok") {
    return { id: "sell_route", result: "ALLOW", observed: { route: sell.value?.routeLabels ?? [] }, limit, sourceEndpoint: ep(sell), ageSeconds: ageAt(sell, ctx.nowMs), reason: "sell quote returned" };
  }
  if (isNoRoute(sell)) {
    return { id: "sell_route", result: ctx.policy.rules.sell_route.no_route, observed: { route: null, error: sell?.http?.error ?? null }, limit, sourceEndpoint: ep(sell), ageSeconds: ageAt(sell, ctx.nowMs), reason: "buy quote exists but no sell route: the agent could buy what it cannot sell" };
  }
  return missing("sell_route", sell, limit, `sell quote unavailable (${sell?.http?.error ?? "unknown"}); not treated as a route`, ctx);
}

export function ruleRoundTripLoss(ctx: RuleContext): RuleResult {
  const p = ctx.policy.rules.round_trip_loss_pct;
  const limit = `ALLOW <= ${p.allow_max}%, BLOCK > ${p.block_above}%`;
  const sell = ctx.snap.roundTrip.sell;
  const loss = lossOf(ctx);
  if (loss === null) {
    // No route already blocks via sell_route; here the loss is simply unknown.
    return missing("round_trip_loss", sell ?? ctx.snap.roundTrip.buy, limit, "round-trip loss unavailable", ctx);
  }
  return {
    id: "round_trip_loss",
    result: band(loss, p.allow_max, p.block_above),
    observed: round(loss),
    limit,
    sourceEndpoint: ep(sell),
    ageSeconds: ageAt(sell, ctx.nowMs),
    reason: "estimated instant exit cost (quote, not an execution guarantee)",
  };
}

export function ruleTradeToLiquidity(ctx: RuleContext): RuleResult {
  const p = ctx.policy.rules.trade_to_liquidity_pct;
  const limit = `ALLOW <= ${p.allow_max}%, BLOCK > ${p.block_above}%`;
  const sel = poolSelectionOf(ctx);
  const observed = {
    ratioPct: round(sel.ratioPct),
    method: sel.method,
    pool: sel.pool?.address ?? null,
    dex: sel.pool?.dex ?? null,
    reserveUsd: sel.pool?.reserveUsd ?? null,
    detail: sel.detail,
  };
  const s = ctx.snap.pools;
  if (sel.ratioPct === null) {
    return { id: "trade_to_liquidity", result: "MANUAL_CONFIRM", observed, limit, sourceEndpoint: ep(s), ageSeconds: ageAt(s, ctx.nowMs), reason: "pool liquidity unknown" };
  }
  return { id: "trade_to_liquidity", result: band(sel.ratioPct, p.allow_max, p.block_above), observed, limit, sourceEndpoint: ep(s), ageSeconds: ageAt(s, ctx.nowMs), reason: `pool chosen by ${sel.method}` };
}

export const UNLISTED_NOTE = "unlisted token: onchain reference, observed time unknown";

export function rulePriceDeviation(ctx: RuleContext): RuleResult {
  const p = ctx.policy.rules.price_deviation_pct;
  const limit = `ALLOW <= ${p.allow_max}%, BLOCK > ${p.block_above}%`;
  const { buy } = ctx.snap.roundTrip;
  const price = ctx.snap.price;
  const decimals =
    (ctx.snap.mintAccount.status === "ok" ? ctx.snap.mintAccount.value?.decimals : null) ??
    (ctx.snap.tokenInfo.status === "ok" ? ctx.snap.tokenInfo.value?.decimals : null) ??
    null;
  if (buy.status !== "ok" || !buy.value || price.status !== "ok" || !price.value || decimals === null) {
    return missing("price_deviation", price, limit, "CoinGecko price, buy quote or token decimals unavailable", ctx);
  }
  const usdIn = Number(buy.value.inAmount) / 10 ** USDC_DECIMALS; // USDC treated as 1 USD
  const tokensOut = Number(buy.value.outAmount) / 10 ** decimals;
  if (!(tokensOut > 0) || !(price.value.priceUsd > 0)) {
    return missing("price_deviation", price, limit, "non-positive price or output", ctx);
  }
  const implied = usdIn / tokensOut;
  const dev = (Math.abs(implied - price.value.priceUsd) / price.value.priceUsd) * 100;
  // Older snapshots carry no reference: treat as the onchain fallback (no observed time).
  const reference = price.value.reference ?? "onchain_fallback";
  return {
    id: "price_deviation",
    result: band(dev, p.allow_max, p.block_above),
    observed: { deviationPct: round(dev), jupiterImpliedUsd: implied, coingeckoUsd: price.value.priceUsd, reference },
    limit,
    sourceEndpoint: `${ep(price)} vs ${ep(buy)}`,
    ageSeconds: ageAt(price, ctx.nowMs),
    reason:
      reference === "aggregated"
        ? "Jupiter buy price vs CoinGecko aggregated price"
        : `Jupiter buy price vs CoinGecko onchain price; ${UNLISTED_NOTE}`,
  };
}

export function ruleSourceDisagreement(ctx: RuleContext): RuleResult {
  const p = ctx.policy.rules.source_disagreement;
  const limit = `liquidity ratio <= ${p.liquidity_ratio_max_pct}% must not come with loss > ${p.loss_above_pct}%`;
  const ratio = poolSelectionOf(ctx).ratioPct;
  const loss = lossOf(ctx);
  if (ratio === null || loss === null) {
    return missing("source_disagreement", ctx.snap.pools, limit, "cannot compare sources: ratio or loss unknown", ctx);
  }
  const disagree = ratio <= p.liquidity_ratio_max_pct && loss > p.loss_above_pct;
  return {
    id: "source_disagreement",
    result: disagree ? p.result : "ALLOW",
    observed: { ratioPct: round(ratio), lossPct: round(loss) },
    limit,
    sourceEndpoint: `${ep(ctx.snap.pools)} vs ${ep(ctx.snap.roundTrip.sell)}`,
    ageSeconds: ageAt(ctx.snap.pools, ctx.nowMs),
    reason: disagree ? "sources disagree: CoinGecko liquidity looks ample but the quoted exit is costly" : "sources consistent",
  };
}

// ---------- authorities (RPC is authoritative; CoinGecko "unknown" is not a conflict) ----------
function authorityRule(ctx: RuleContext, kind: "freeze" | "mint"): RuleResult {
  const id = `${kind}_authority`;
  const m = ctx.snap.mintAccount;
  const info = ctx.snap.tokenInfo;
  const cgFlag = info.status === "ok" && info.value ? (kind === "freeze" ? info.value.freezeAuthority : info.value.mintAuthority) : "unknown";
  const presentVerdict = kind === "freeze" ? ctx.policy.rules.freeze_authority.present : ctx.policy.rules.mint_authority.present;
  const allowlisted = kind === "freeze" && ctx.policy.rules.freeze_authority.allowlist.includes(ctx.intent.mint);
  const limit = kind === "freeze" ? `none, or mint on allowlist; else ${presentVerdict}` : `none; else ${presentVerdict}`;

  if (m.status === "ok" && m.value) {
    const present = (kind === "freeze" ? m.value.freezeAuthority : m.value.mintAuthority) !== null;
    const conflict = cgFlag !== "unknown" && (cgFlag === "yes") !== present ? ` (CoinGecko says ${cgFlag}; RPC is authoritative)` : "";
    let result: Verdict = present ? presentVerdict : "ALLOW";
    let reason = present ? `${kind} authority present on-chain${conflict}` : `no ${kind} authority on-chain${conflict}`;
    if (present && allowlisted) {
      result = "ALLOW";
      reason = `${kind} authority present but mint is on the allowlist${conflict}`;
    }
    return { id, result, observed: { rpc: present ? "present" : "none", coingecko: cgFlag, allowlisted }, limit, sourceEndpoint: ep(m), ageSeconds: ageAt(m, ctx.nowMs), reason };
  }
  // No RPC answer: fall back to CoinGecko only if it is definite.
  if (cgFlag === "unknown") {
    return { id, result: "MANUAL_CONFIRM", observed: { rpc: null, coingecko: cgFlag, allowlisted }, limit, sourceEndpoint: ep(info), ageSeconds: ageAt(info, ctx.nowMs), reason: "RPC unavailable and CoinGecko unknown" };
  }
  const present = cgFlag === "yes";
  const result: Verdict = present ? (allowlisted ? "ALLOW" : presentVerdict) : "ALLOW";
  return { id, result, observed: { rpc: null, coingecko: cgFlag, allowlisted }, limit, sourceEndpoint: ep(info), ageSeconds: ageAt(info, ctx.nowMs), reason: `RPC unavailable; CoinGecko says ${cgFlag}` };
}

export const ruleFreezeAuthority = (ctx: RuleContext) => authorityRule(ctx, "freeze");
export const ruleMintAuthority = (ctx: RuleContext) => authorityRule(ctx, "mint");

export function ruleHoneypot(ctx: RuleContext): RuleResult {
  const p = ctx.policy.rules.honeypot;
  const info = ctx.snap.tokenInfo;
  const flag = info.status === "ok" && info.value ? info.value.isHoneypot : "unknown";
  const limit = `"yes" -> ${p.yes}; "unknown" needs exit evidence (sell quote + loss <= ${ctx.policy.rules.round_trip_loss_pct.allow_max}%)`;
  const base = { id: "honeypot", sourceEndpoint: ep(info), ageSeconds: ageAt(info, ctx.nowMs) };
  if (flag === "yes") return { ...base, result: p.yes, observed: { coingecko: flag }, limit, reason: "CoinGecko flags honeypot" };
  if (flag === "no") return { ...base, result: "ALLOW", observed: { coingecko: flag }, limit, reason: "CoinGecko: not a honeypot" };
  const loss = lossOf(ctx);
  const exitOk = ctx.snap.roundTrip.sell?.status === "ok" && loss !== null && loss <= ctx.policy.rules.round_trip_loss_pct.allow_max;
  return {
    ...base,
    result: exitOk ? "ALLOW" : p.unknown_without_exit_evidence,
    observed: { coingecko: flag, sellQuote: ctx.snap.roundTrip.sell?.status ?? null, lossPct: round(loss) },
    limit,
    reason: exitOk ? "CoinGecko unknown; live sell quote within loss limit is direct exit evidence" : "CoinGecko unknown and no sufficient exit evidence",
  };
}

// ---------- Token-2022 extensions ----------
const EVALUATED = new Set(["transferFeeConfig", "transferHook", "permanentDelegate", "nonTransferable"]);
type Obj = Record<string, any>;

function extRule(ctx: RuleContext, id: string, limit: string, decide: (exts: MintExtension[]) => { result: Verdict; observed: unknown; reason: string }): RuleResult {
  const m = ctx.snap.mintAccount;
  const exts = rpcExtensions(ctx);
  if (exts === null) return missing(id, m, limit, "RPC mint data unavailable", ctx);
  const d = decide(exts);
  return { id, ...d, limit, sourceEndpoint: ep(m), ageSeconds: ageAt(m, ctx.nowMs) };
}

export function ruleTransferHook(ctx: RuleContext): RuleResult {
  const v = ctx.policy.rules.token2022.transferHook.active_or_activatable;
  return extRule(ctx, "t22_transfer_hook", `no hook, or programId and authority both null; else ${v}`, (exts) => {
    const e = exts.find((x) => x.extension === "transferHook");
    if (!e) return { result: "ALLOW", observed: null, reason: "no transferHook extension" };
    const st = (e.state ?? {}) as Obj;
    const programId = typeof st.programId === "string" ? st.programId : null;
    const authority = typeof st.authority === "string" ? st.authority : null;
    if (programId === null && authority === null) return { result: "ALLOW", observed: { programId, authority }, reason: "transferHook present but inactive and cannot be activated" };
    return { result: v, observed: { programId, authority }, reason: programId ? "active transfer hook program" : "hook inactive but its authority can activate it" };
  });
}

export function rulePermanentDelegate(ctx: RuleContext): RuleResult {
  const v = ctx.policy.rules.token2022.permanentDelegate;
  return extRule(ctx, "t22_permanent_delegate", `absent; else ${v}`, (exts) => {
    const e = exts.find((x) => x.extension === "permanentDelegate");
    return e ? { result: v, observed: e.state ?? null, reason: "permanent delegate can move any holder's tokens" } : { result: "ALLOW", observed: null, reason: "no permanentDelegate extension" };
  });
}

export function ruleNonTransferable(ctx: RuleContext): RuleResult {
  const v = ctx.policy.rules.token2022.nonTransferable;
  return extRule(ctx, "t22_non_transferable", `absent; else ${v}`, (exts) => {
    const e = exts.find((x) => x.extension === "nonTransferable");
    return e ? { result: v, observed: true, reason: "token cannot be transferred" } : { result: "ALLOW", observed: false, reason: "no nonTransferable extension" };
  });
}

export function ruleTransferFee(ctx: RuleContext): RuleResult {
  const p = ctx.policy.rules.token2022.transfer_fee_pct;
  return extRule(ctx, "t22_transfer_fee", `ALLOW <= ${p.allow_max}%, BLOCK > ${p.block_above}% (evaluated separately from round-trip loss)`, (exts) => {
    const e = exts.find((x) => x.extension === "transferFeeConfig");
    if (!e) return { result: "ALLOW", observed: null, reason: "no transferFeeConfig extension" };
    const st = (e.state ?? {}) as Obj;
    const older = Number(st.olderTransferFee?.transferFeeBasisPoints);
    const newer = Number(st.newerTransferFee?.transferFeeBasisPoints);
    const known = [older, newer].filter((x) => Number.isFinite(x));
    if (known.length === 0) return { result: "MANUAL_CONFIRM", observed: null, reason: "transfer fee rate unreadable" };
    // current epoch unknown here: take the higher of the two schedules (conservative)
    const pct = Math.max(...known) / 100;
    return { result: band(pct, p.allow_max, p.block_above), observed: { feePct: pct }, reason: "Token-2022 transfer fee (max of older/newer schedule)" };
  });
}

export function ruleUnknownExtensions(ctx: RuleContext): RuleResult {
  const t = ctx.policy.rules.token2022;
  return extRule(ctx, "t22_unknown_extension", `only evaluated or known-benign extensions; else ${t.unknown_extension}`, (exts) => {
    const unknown = exts.map((e) => e.extension).filter((n) => !EVALUATED.has(n) && !t.known_benign.includes(n));
    return unknown.length
      ? { result: t.unknown_extension, observed: unknown, reason: "unevaluated Token-2022 extension(s)" }
      : { result: "ALLOW", observed: [], reason: "no unknown extensions" };
  });
}

// ---------- holder concentration ----------
export const TOP_HOLDERS_NOTE = "top holders may include pool/exchange accounts (CoinGecko Beta data)";

export function ruleTop10Holders(ctx: RuleContext): RuleResult {
  const p = ctx.policy.rules.top10_holders_pct;
  const info = ctx.snap.tokenInfo;
  const limit = `<= ${p.manual_above}% (exempt: established assets)`;
  const base = { id: "top10_holders", limit, sourceEndpoint: ep(info), ageSeconds: ageAt(info, ctx.nowMs) };
  const top10 = info.status === "ok" ? (info.value?.top10Pct ?? null) : null;
  if (p.exempt.includes(ctx.intent.mint)) {
    return { ...base, result: "ALLOW", observed: { top10Pct: top10, exempt: true }, reason: `established asset, rule not applied; ${TOP_HOLDERS_NOTE}` };
  }
  if (top10 === null) return { ...base, result: "MANUAL_CONFIRM", observed: { top10Pct: null, exempt: false }, reason: `holder distribution unknown; ${TOP_HOLDERS_NOTE}` };
  return {
    ...base,
    result: top10 > p.manual_above ? "MANUAL_CONFIRM" : "ALLOW",
    observed: { top10Pct: top10, exempt: false },
    reason: `top-10 holders hold ${top10}%; ${TOP_HOLDERS_NOTE}`,
  };
}

// ---------- data age ----------
function ageRule(ctx: RuleContext, id: string, sources: (Sourced<unknown> | null)[], maxSeconds: number, what: string): RuleResult {
  const limit = `${what} <= ${maxSeconds}s, status ok`;
  const present = sources.filter((s): s is Sourced<unknown> => s !== null);
  const ages = present.map((s) => ageAt(s, ctx.nowMs));
  const worstAge = ages.some((a) => a === null) || ages.length === 0 ? null : Math.max(...(ages as number[]));
  const badStatus = present.find((s) => s.status !== "ok");
  const v = ctx.policy.rules.data_age_seconds.stale_or_missing;
  let result: Verdict = "ALLOW";
  let reason = `${what} fresh`;
  if (present.length < sources.length || badStatus) {
    result = v;
    reason = `${what} ${badStatus?.status ?? "missing"}`;
  } else if (worstAge === null) {
    result = v;
    reason = `${what} age unknown`;
  } else if (worstAge > maxSeconds) {
    result = v;
    reason = `${what} stale`;
  }
  return { id, result, observed: worstAge, limit, sourceEndpoint: present.map(ep).join(" + ") || "n/a", ageSeconds: worstAge, reason };
}

export function ruleAgeQuote(ctx: RuleContext): RuleResult {
  const { buy, sell } = ctx.snap.roundTrip;
  // A no-route sell is evidence (handled by sell_route), not missing data: age only the legs that returned.
  const legs: (Sourced<unknown> | null)[] = isNoRoute(sell) ? [buy] : [buy, sell];
  return ageRule(ctx, "age_quote", legs, ctx.policy.rules.data_age_seconds.quote_max, "quotes");
}
export const ruleAgePrice = (ctx: RuleContext) => ageRule(ctx, "age_price", [ctx.snap.price], ctx.policy.rules.data_age_seconds.price_max, "price");
export const ruleAgePools = (ctx: RuleContext) => ageRule(ctx, "age_pools", [ctx.snap.pools], ctx.policy.rules.data_age_seconds.pool_max, "pool data");
export const ruleAgeTokenInfo = (ctx: RuleContext) => ageRule(ctx, "age_token_info", [ctx.snap.tokenInfo], ctx.policy.rules.data_age_seconds.token_info_max, "token info");

export const ALL_RULES: ((ctx: RuleContext) => RuleResult)[] = [
  ruleIntent,
  ruleSellRoute,
  ruleRoundTripLoss,
  ruleTradeToLiquidity,
  rulePriceDeviation,
  ruleSourceDisagreement,
  ruleFreezeAuthority,
  ruleMintAuthority,
  ruleHoneypot,
  ruleTransferHook,
  rulePermanentDelegate,
  ruleNonTransferable,
  ruleTransferFee,
  ruleUnknownExtensions,
  ruleTop10Holders,
  ruleAgeQuote,
  ruleAgePrice,
  ruleAgePools,
  ruleAgeTokenInfo,
];
