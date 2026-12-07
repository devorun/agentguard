// npm run smoke:data — proves CoinGecko, Jupiter and Solana RPC return the data we expect.
// Mainnet read-only. No signing, no swaps. Raw responses go to fixtures/ (gitignored) only.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig, MINTS, USDC_DECIMALS } from "../src/config.js";
import { createCoinGecko, type PoolSummary, type TokenInfo } from "../src/data/coingecko.js";
import { createJupiter, type JupiterQuote } from "../src/data/jupiter.js";
import { createSolanaRpc, type MintAccount } from "../src/data/solana-rpc.js";
import { requestCounter, setResponseTap } from "../src/lib/http.js";
import type { Sourced } from "../src/lib/sourced.js";
import { ROOT, readEnvFile } from "./lib/env.js";

const env = readEnvFile();
const cfg = loadConfig(env);
const cg = createCoinGecko(cfg);
const jup = createJupiter(cfg);
const rpc = createSolanaRpc(cfg);

// ---------- fixtures (raw, gitignored, checked for secrets before writing) ----------
const FIX = resolve(ROOT, "fixtures", "smoke");
rmSync(FIX, { recursive: true, force: true });
mkdirSync(FIX, { recursive: true });
const secrets = [env.COINGECKO_API_KEY, env.JUPITER_API_KEY]
  .map((s) => s?.trim())
  .filter((s): s is string => !!s && s.length >= 8);
let label = "misc";
let seq = 0;
let fixturesWritten = 0;
let fixturesRefused = 0;
setResponseTap(({ provider, url, status, raw }) => {
  if (secrets.some((s) => raw.includes(s) || url.includes(s))) {
    fixturesRefused++;
    return;
  }
  const name = `${String(++seq).padStart(3, "0")}_${provider}_${label}`.replace(/[^\w.-]+/g, "_").slice(0, 120);
  writeFileSync(resolve(FIX, `${name}.json`), JSON.stringify({ status, path: new URL(url).pathname, raw }));
  fixturesWritten++;
});

// ---------- table ----------
type Row = { step: string; endpoint: string; network: string; http: string; ms: string; status: string; fields: string };
const rows: Row[] = [];
const notes: string[] = [];
function row(step: string, s: Sourced<unknown>, fields: string, alwaysShowFields = false) {
  rows.push({
    step,
    endpoint: s.source.endpoint,
    network: s.source.network,
    http: s.http?.httpStatus != null ? String(s.http.httpStatus) : "-",
    ms: s.http ? String(s.http.durationMs) : "-",
    status: s.status + (s.http?.retried ? " (retried)" : ""),
    fields: s.status === "ok" || alwaysShowFields ? fields : `${s.http?.error ?? "no data"}`,
  });
  const code = s.http?.httpStatus;
  if (code === 401 || code === 403) notes.push(`${step}: HTTP ${code} on ${s.source.endpoint} — plan restriction or key problem`);
}
const fmt = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? "null" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const short = (a: string | null) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "null");

// ---------- round trip helper (exitability probe) ----------
interface RoundTrip {
  usd: number;
  buy: Sourced<JupiterQuote>;
  sell: Sourced<JupiterQuote> | null;
  lossPct: number | null;
}
async function roundTrip(mint: string, usd: number, tag: string): Promise<RoundTrip> {
  const inBase = BigInt(usd) * 10n ** BigInt(USDC_DECIMALS);
  label = `${tag}_buy_${usd}`;
  const buy = await jup.order(MINTS.USDC, mint, inBase);
  if (buy.status !== "ok" || !buy.value) return { usd, buy, sell: null, lossPct: null };
  label = `${tag}_sell_${usd}`;
  const sell = await jup.order(mint, MINTS.USDC, buy.value.outAmount);
  if (sell.status !== "ok" || !sell.value) return { usd, buy, sell, lossPct: null };
  const out = BigInt(sell.value.outAmount);
  // loss% = (in − out) / in × 100, computed in base units
  const lossPct = Number(((inBase - out) * 1_000_000n) / inBase) / 10_000;
  return { usd, buy, sell, lossPct };
}
function rtFields(rt: RoundTrip): string {
  const b = rt.buy.value;
  const s = rt.sell?.value;
  const parts = [`loss=${rt.lossPct === null ? "UNAVAILABLE" : rt.lossPct.toFixed(4) + "%"}`];
  if (b) parts.push(`buy[impact=${fmt(b.priceImpact, 4)}% route=${b.routeLabels.join("+") || "-"} out=${b.outAmount} thr=${b.otherAmountThreshold} slip=${b.slippageBps}bps]`);
  else parts.push(`buy UNAVAILABLE (${rt.buy.http?.error ?? "?"})`);
  if (s) parts.push(`sell[impact=${fmt(s.priceImpact, 4)}% route=${s.routeLabels.join("+") || "-"} out=${s.outAmount} thr=${s.otherAmountThreshold} slip=${s.slippageBps}bps]`);
  else if (rt.sell) parts.push(`sell UNAVAILABLE (${rt.sell.http?.error ?? "?"})`);
  return parts.join(" ");
}

// ---------- authority cross-check CoinGecko vs RPC ----------
function crossCheck(info: TokenInfo | null, mint: MintAccount | null): string[] {
  if (!info || !mint) return ["cross-check skipped (missing side)"];
  const out: string[] = [];
  const pairs: [string, "yes" | "no" | "unknown", string | null][] = [
    ["mint", info.mintAuthority, mint.mintAuthority],
    ["freeze", info.freezeAuthority, mint.freezeAuthority],
  ];
  for (const [name, cgFlag, rpcVal] of pairs) {
    const rpcHas = rpcVal !== null;
    if (cgFlag === "unknown") out.push(`${name}: CG unknown / RPC ${rpcHas ? "present" : "none"}`);
    else if ((cgFlag === "yes") === rpcHas) out.push(`${name}: agree (${rpcHas ? "present" : "none"})`);
    else out.push(`${name}: CONFLICT CG=${cgFlag} RPC=${rpcHas ? "present" : "none"}`);
  }
  return out;
}

// Token-2022 extensions named in the design; everything else is reported as "other".
function extensionFlags(m: MintAccount): string[] {
  const flags: string[] = [];
  for (const e of m.extensions) {
    const st = (e.state ?? {}) as Record<string, any>;
    switch (e.extension) {
      case "transferFeeConfig": {
        const bps = st.newerTransferFee?.transferFeeBasisPoints ?? st.olderTransferFee?.transferFeeBasisPoints;
        flags.push(`transferFee(${bps ?? "?"}bps)`);
        break;
      }
      case "transferHook":
        flags.push(`transferHook(${st.programId ? "ACTIVE" : "programId=null"})`);
        break;
      case "permanentDelegate":
        flags.push("permanentDelegate");
        break;
      case "nonTransferable":
        flags.push("nonTransferable");
        break;
      default:
        flags.push(`other:${e.extension}`);
    }
  }
  return flags;
}

// =====================================================================================
const t0 = Date.now();
console.log(`AgentGuard smoke-data — CoinGecko plan=${cfg.coingecko.plan}, RPC=${cfg.solana.rpcUrl === "https://api.mainnet-beta.solana.com" ? "public mainnet" : "custom"}\n`);

// network id
let solanaFound = false;
for (let page = 1; page <= 3 && !solanaFound; page++) {
  label = `networks_p${page}`;
  const n = await cg.networks(page);
  solanaFound = !!n.value?.some((x) => x.id === "solana");
  row(`net p${page}`, n, `${n.value?.length ?? 0} networks; solana ${solanaFound ? "FOUND" : "not on this page"}`);
  if (n.status !== "ok" || !n.value?.length) break;
}
if (!solanaFound) notes.push("network id 'solana' NOT verified in /onchain/networks");

// (a) price
label = "a_price_SOL";
const price = await cg.tokenPrice(MINTS.SOL);
row("a price", price, `SOL=$${fmt(price.value?.priceUsd, 4)}`);

// (b) pools
label = "b_pools_SOL";
const pools = await cg.tokenPools(MINTS.SOL);
const p3 = (pools.value ?? []).slice(0, 3);
row("b pools", pools, `${pools.value?.length ?? 0} pools; first3: ` + p3.map((p) => `${p.name}@${p.dex} ${short(p.address)} reserve=$${fmt(p.reserveUsd, 0)} vol24=$${fmt(p.volumeUsdH24, 0)}`).join(" | "));

// (c) OHLCV for deepest pool (by reserve_in_usd) + deepest SOL/USDC pool as reference
const byReserve = (a: PoolSummary, b: PoolSummary) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1);
const deepest = [...(pools.value ?? [])].sort(byReserve)[0];
const isSolUsdc = (p: PoolSummary) =>
  (p.baseMint === MINTS.SOL && p.quoteMint === MINTS.USDC) || (p.baseMint === MINTS.USDC && p.quoteMint === MINTS.SOL);
const deepestSolUsdc = [...(pools.value ?? [])].filter(isSolUsdc).sort(byReserve)[0];
for (const [tag, p] of [["deepest", deepest], ["SOL/USDC", deepestSolUsdc]] as const) {
  if (!p) continue;
  if (tag === "SOL/USDC" && p.address === deepest?.address) continue;
  label = `c_ohlcv_${tag}`;
  const o = await cg.poolOhlcv(p.address, "day");
  const last7 = (o.value ?? []).slice(0, 7);
  row(
    `c ohlcv ${tag}`,
    o,
    `${p.name}@${p.dex} ${short(p.address)} reserve=$${fmt(p.reserveUsd, 0)} created=${p.createdAt}; ${o.value?.length ?? 0} candles; last7 close: ` +
      last7.map((c) => `${new Date(c.t * 1000).toISOString().slice(5, 10)}=${fmt(c.close, 2)}`).join(" "),
  );
}
if (deepest && deepestSolUsdc && deepest.address !== deepestSolUsdc.address) {
  notes.push(
    `(c) Deepest pool by reserve_in_usd is "${deepest.name}" ($${fmt(deepest.reserveUsd, 0)}, created ${deepest.createdAt}), ` +
      `not SOL/USDC ($${fmt(deepestSolUsdc.reserveUsd, 0)}). reserve_in_usd alone is not a reliable depth signal.`,
  );
}

// (d) token info
label = "d_info_SOL";
const info = await cg.tokenInfo(MINTS.SOL);
const iv = info.value;
row("d info", info, iv ? `mint_auth=${iv.mintAuthority} freeze_auth=${iv.freezeAuthority} honeypot=${iv.isHoneypot} holders=${fmt(iv.holdersCount, 0)} gt_score=${fmt(iv.gtScore, 1)} last_updated=${iv.holdersLastUpdated} age=${info.ageSeconds ?? "null"}s` : "");

// (e) top holders (Beta)
label = "e_top_holders_SOL";
const th = await cg.topHolders(MINTS.SOL, 40);
const top = th.value?.holders ?? [];
const top10 = top.slice(0, 10).reduce((s, h) => s + (h.percentage ?? 0), 0);
row("e top_holders", th, `BETA; ${top.length} holders; top1=${fmt(top[0]?.percentage, 2)}% (${top[0]?.label ?? "no label"}); top10 sum=${fmt(top10, 2)}%; last_updated=${th.observedAt ?? "null"}`);

// (f) Jupiter round trips
const jupBefore = requestCounter.jupiter;
const tJup = Date.now();
const rts: RoundTrip[] = [];
for (const usd of [100, 1000, 10000]) {
  const rt = await roundTrip(MINTS.SOL, usd, "f_SOL");
  rts.push(rt);
  row(`f rt $${usd}`, rt.sell ?? rt.buy, rtFields(rt), true);
}
const jupReqs = requestCounter.jupiter - jupBefore;
const jupMs = Date.now() - tJup;

// (g) implied price deviation
const b100 = rts[0]?.buy.value;
if (b100 && price.value) {
  const solOut = Number(b100.outAmount) / 1e9; // SOL has 9 decimals
  const implied = 100 / solOut;
  const dev = ((implied - price.value.priceUsd) / price.value.priceUsd) * 100;
  rows.push({ step: "g deviation", endpoint: "derived (f $100 buy vs a)", network: "mainnet", http: "-", ms: "-", status: "ok", fields: `jup_implied=$${fmt(implied, 4)} cg=$${fmt(price.value.priceUsd, 4)} dev=${dev.toFixed(3)}%` });
} else {
  rows.push({ step: "g deviation", endpoint: "derived", network: "mainnet", http: "-", ms: "-", status: "unavailable", fields: "missing (a) or (f)" });
}

// (h) RPC mint + cross-check
label = "h_rpc_SOL";
const mintSol = await rpc.getMintAccount(MINTS.SOL);
const mv = mintSol.value;
row("h rpc mint", mintSol, mv ? `program=${mv.program} mintAuth=${mv.mintAuthority ?? "none"} freezeAuth=${mv.freezeAuthority ?? "none"} ext=[${mv.extensions.map((e) => e.extension).join(",")}] | ${crossCheck(iv, mv).join("; ")}` : "");

// (i) demo candidates from new_pools
label = "i_new_pools";
const np = await cg.newPools();
const all = np.value ?? [];
const nullReserve = all.filter((p) => p.reserveUsd === null).length;
const small = all.filter((p) => p.reserveUsd !== null && p.reserveUsd < 50_000);
row("i new_pools", np, `${all.length} pools; reserve<50k: ${small.length}; reserve=null (unknown, excluded): ${nullReserve}`);

const QUOTES = new Set<string>([MINTS.SOL, MINTS.USDC]);
const seenMints = new Set<string>();
const candidates: { pool: PoolSummary; mint: string }[] = [];
for (const p of small) {
  const mint = p.baseMint && !QUOTES.has(p.baseMint) ? p.baseMint : p.quoteMint && !QUOTES.has(p.quoteMint) ? p.quoteMint : null;
  if (!mint || seenMints.has(mint)) continue;
  seenMints.add(mint);
  candidates.push({ pool: p, mint });
  if (candidates.length >= 5) break;
}

const candidateReport: string[] = [];
const conflicts: string[] = [];
for (const [idx, c] of candidates.entries()) {
  const tag = `i${idx + 1}`;
  label = `${tag}_info`;
  const ci = await cg.tokenInfo(c.mint);
  const rt = await roundTrip(c.mint, 1000, tag);
  label = `${tag}_rpc`;
  const cm = await rpc.getMintAccount(c.mint);
  const civ = ci.value;
  const cmv = cm.value;
  row(`${tag} info`, ci, civ ? `${civ.symbol} mint_auth=${civ.mintAuthority} freeze_auth=${civ.freezeAuthority} honeypot=${civ.isHoneypot} holders=${fmt(civ.holdersCount, 0)}` : "");
  row(`${tag} rt $1000`, rt.sell ?? rt.buy, rtFields(rt), true);
  const xc = crossCheck(civ, cmv);
  row(`${tag} rpc`, cm, cmv ? `program=${cmv.program} mintAuth=${cmv.mintAuthority ? "present" : "none"} freezeAuth=${cmv.freezeAuthority ? "present" : "none"} ext=[${extensionFlags(cmv).join(",")}] | ${xc.join("; ")}` : "");

  const flags: string[] = [];
  if (rt.buy.status !== "ok") flags.push("NO BUY ROUTE");
  else if (rt.sell && rt.sell.status !== "ok") flags.push("NO SELL ROUTE");
  if (rt.lossPct !== null && rt.lossPct >= 10) flags.push(`HIGH ROUND-TRIP LOSS ${rt.lossPct.toFixed(2)}%`);
  if (cmv?.freezeAuthority) flags.push("FREEZE AUTHORITY (RPC)");
  if (cmv?.mintAuthority) flags.push("MINT AUTHORITY (RPC)");
  const ext = cmv ? extensionFlags(cmv) : [];
  const risky = ext.filter((e) => !/^transferFee\(0bps\)$/.test(e) && e !== "transferHook(programId=null)" && !e.startsWith("other:metadata") && !e.startsWith("other:tokenMetadata"));
  if (risky.length) flags.push(`EXTENSIONS ${risky.join(",")}`);
  if (civ?.isHoneypot === "yes") flags.push("CG is_honeypot=yes");
  if (cm.status !== "ok") flags.push(`RPC ${cm.status}`);
  if (ci.status !== "ok") flags.push(`CG info ${ci.status}`);
  if (xc.some((x) => x.includes("CONFLICT"))) conflicts.push(`${c.mint} (${civ?.symbol ?? "?"}): ${xc.filter((x) => x.includes("CONFLICT")).join("; ")}`);
  candidateReport.push(
    `${tag} ${civ?.symbol ?? c.pool.name} mint=${c.mint} pool=${c.pool.address} dex=${c.pool.dex} reserve=$${fmt(c.pool.reserveUsd, 0)} created=${c.pool.createdAt}\n    flags: ${flags.length ? flags.join(" | ") : "none observed (not a safety claim)"}`,
  );
}
// SOL cross-check conflict too
if (crossCheck(iv, mv).some((x) => x.includes("CONFLICT"))) conflicts.push(`SOL: ${crossCheck(iv, mv).join("; ")}`);

// =====================================================================================
console.log("step            | endpoint                                                | network | HTTP | ms    | status      | fields");
console.log("-".repeat(170));
for (const r of rows) {
  console.log(`${r.step.padEnd(15)} | ${r.endpoint.padEnd(55)} | ${r.network.padEnd(7)} | ${r.http.padEnd(4)} | ${r.ms.padEnd(5)} | ${r.status.padEnd(11)} | ${r.fields}`);
}
console.log("\n== Demo candidates (new_pools, reserve < $50k; $1,000 round trip) ==");
console.log(candidateReport.length ? candidateReport.join("\n") : "none");
console.log("\n== CoinGecko vs RPC authority conflicts ==");
console.log(conflicts.length ? conflicts.join("\n") : "none");
console.log("\n== Notes ==");
console.log(notes.length ? notes.map((n) => `- ${n}`).join("\n") : "- none");
console.log(`\nJupiter per full check (3 sizes × buy+sell): ${jupReqs} requests in ${(jupMs / 1000).toFixed(1)} s`);
console.log(`Requests sent: coingecko=${requestCounter.coingecko} jupiter=${requestCounter.jupiter} solana-rpc=${requestCounter["solana-rpc"]}; total ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(`Fixtures written: ${fixturesWritten} (refused for secret match: ${fixturesRefused}) → fixtures/smoke/ (gitignored)`);
const failed = rows.filter((r) => r.status !== "ok" && !r.status.startsWith("ok")).length;
console.log(failed ? `${failed} row(s) not ok — see fields column for reasons` : "all rows ok");
