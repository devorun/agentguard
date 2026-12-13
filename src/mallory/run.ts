// Mallory loop: one scheduled run. :00 → 5 new decisions, :30 → due follow-ups (TASARIM §7.1).
// Calls the evidence gatherer and the engine directly (no HTTP to itself). No trades are ever executed.
// Every pool / follow-up is independent: an error is logged and the loop goes on.
import policyJson from "../../policy/default.json" with { type: "json" };
import { MINTS, USDC_DECIMALS, type AgentGuardConfig } from "../config.js";
import { createCoinGecko, type PoolSummary } from "../data/coingecko.js";
import { createJupiter } from "../data/jupiter.js";
import type { MintAccount } from "../data/solana-rpc.js";
import { evaluate } from "../engine/evaluate.js";
import { isNoRoute, roundTripLossPct } from "../engine/rules.js";
import type { Policy, TradeIntent } from "../engine/types.js";
import { gatherEvidence } from "../evidence/gather.js";
import { requestCounter } from "../lib/http.js";
import type { Sourced } from "../lib/sourced.js";
import { publishCycle, retryPending, type MemoSender, type PendingReceipt, type PublishReport, type ReceiptStore } from "../receipt/publish.js";
import { buildReceipt, cycleIdFor, sealReceipt } from "../receipt/receipt.js";
import {
  actionFor,
  compactRules,
  CRON_JUPITER_INTERVAL_MS,
  followupOutcome,
  MALLORY_AMOUNT_USD,
  PICK,
  pickCandidates,
  RunBudget,
  SUBREQUEST_BUDGET,
  type Candidate,
  type EvidenceStore,
} from "./logic.js";

const policy = policyJson as Policy;
const AMOUNT_BASE = BigInt(MALLORY_AMOUNT_USD * 10 ** USDC_DECIMALS);
/** a new decision: ≈ 3 CoinGecko + 1 RPC + 2 Jupiter */
const DECISION_COST = { jupiter: 2, external: 6 };
/** a follow-up: 2 Jupiter (pool reserves come from one shared pools/multi call) */
const FOLLOWUP_COST = { jupiter: 2, external: 2 };
const MAX_FOLLOWUPS_PER_RUN = 15;
/** :00 receipt memo: genesis (once per isolate) + blockhash + send + 2 confirmation polls + 1 spare */
export const RECEIPT_RESERVE = 6;
/** :30 retry: at most 2 memos (≈ 1 status + 1 block height + 1 genesis + 2 × (blockhash + send + 2 polls) = 11 subrequests) */
export const RETRY_MAX_MEMOS = 2;

export interface MalloryDeps {
  cfg: AgentGuardConfig;
  store: EvidenceStore;
  nowIso?: () => string;
  mintAccount?: (mint: string) => Promise<Sourced<MintAccount>>;
  log?: (msg: string, data?: Record<string, unknown>) => void;
  /** Decision Receipts (devnet memo); absent → decisions are stored without receipts */
  receipts?: { sender: MemoSender; store: ReceiptStore; sleep?: (ms: number) => Promise<void> };
}

export interface DecisionSummary {
  mint: string;
  source: Candidate["source"];
  decision: string;
  action: string;
  stored: boolean;
}

export interface RunReport {
  phase: "decisions" | "followups";
  startedAt: string;
  durationMs: number;
  requests: { jupiter: number; coingecko: number; solanaRpc: number; solanaDevnet: number; external: number };
  budget: { jupiter: number; subrequests: number };
  decisions: DecisionSummary[];
  followups: { measured: number; ok: number; unavailable: number; collapsed: number; deferred: number };
  skipped: string[];
  errors: string[];
  /** receipt memo publishing (:00) or retry (:30) */
  receipts?: PublishReport & { cycle?: string };
}

const externalCount = () => ({
  jupiter: requestCounter.jupiter,
  external: requestCounter.jupiter + requestCounter.coingecko + requestCounter["solana-rpc"] + requestCounter["solana-devnet"],
});

function errName(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message.slice(0, 120)}` : "error";
}

export async function runMallory(phase: "decisions" | "followups", deps: MalloryDeps): Promise<RunReport> {
  const now = deps.nowIso ?? (() => new Date().toISOString());
  const log = deps.log ?? (() => undefined);
  // Cron share of the Jupiter free plan: 1 request / 4 s (half the quota; public /check keeps the rest).
  const cfg: AgentGuardConfig = { ...deps.cfg, jupiter: { ...deps.cfg.jupiter, minIntervalMs: CRON_JUPITER_INTERVAL_MS } };
  const t0 = Date.now();
  const c0 = { jupiter: requestCounter.jupiter, coingecko: requestCounter.coingecko, rpc: requestCounter["solana-rpc"], devnet: requestCounter["solana-devnet"] };
  // :00 keeps RECEIPT_RESERVE subrequests for the cycle's memo (total stays under the Free plan's 50).
  const budget = new RunBudget(externalCount, undefined, phase === "decisions" && deps.receipts ? SUBREQUEST_BUDGET - RECEIPT_RESERVE : SUBREQUEST_BUDGET);
  const report: RunReport = {
    phase,
    startedAt: now(),
    durationMs: 0,
    requests: { jupiter: 0, coingecko: 0, solanaRpc: 0, solanaDevnet: 0, external: 0 },
    budget: { jupiter: budget.jupiterLimit, subrequests: budget.subrequestLimit },
    decisions: [],
    followups: { measured: 0, ok: 0, unavailable: 0, collapsed: 0, deferred: 0 },
    skipped: [],
    errors: [],
  };

  try {
    if (phase === "decisions") await decisionsPhase(cfg, deps, budget, report, now);
    else await followupsPhase(cfg, deps, budget, report, now);
  } catch (e) {
    report.errors.push(`phase: ${errName(e)}`);
  }

  report.durationMs = Date.now() - t0;
  report.requests = {
    jupiter: requestCounter.jupiter - c0.jupiter,
    coingecko: requestCounter.coingecko - c0.coingecko,
    solanaRpc: requestCounter["solana-rpc"] - c0.rpc,
    solanaDevnet: requestCounter["solana-devnet"] - c0.devnet,
    external: 0,
  };
  report.requests.external = report.requests.jupiter + report.requests.coingecko + report.requests.solanaRpc + report.requests.solanaDevnet;
  log("mallory run", { ...report });
  return report;
}

async function decisionsPhase(cfg: AgentGuardConfig, deps: MalloryDeps, budget: RunBudget, report: RunReport, now: () => string) {
  const cg = createCoinGecko(cfg);
  const cycle = cycleIdFor(report.startedAt);
  const receiptRows: PendingReceipt[] = [];
  const taken = new Set<string>();
  const candidates: Candidate[] = [];

  // 3 new pools (up to 3 pages), then 2 trending pools.
  for (let page = 1; page <= PICK.newPoolsMaxPages && candidates.length < PICK.newPools; page++) {
    const r = await cg.newPools(page);
    if (r.status !== "ok" || !r.value) {
      report.errors.push(`new_pools page ${page}: ${r.http?.error ?? r.status}`);
      break;
    }
    const checked = await deps.store.checkedMints(mintsOf(r.value));
    candidates.push(...pickCandidates(r.value, "new", PICK.newPools - candidates.length, checked, taken));
  }
  if (candidates.length < PICK.newPools) report.skipped.push(`only ${candidates.length} eligible new pools`);
  const tr = await cg.trendingPools(1);
  if (tr.status === "ok" && tr.value) {
    const checked = await deps.store.checkedMints(mintsOf(tr.value));
    const picked = pickCandidates(tr.value, "trending", PICK.trending, checked, taken);
    if (picked.length < PICK.trending) report.skipped.push(`only ${picked.length} eligible trending pools`);
    candidates.push(...picked);
  } else {
    report.errors.push(`trending_pools: ${tr.http?.error ?? tr.status}`);
  }

  for (const c of candidates) {
    if (!budget.fits(DECISION_COST.jupiter, DECISION_COST.external)) {
      report.skipped.push(`budget: ${c.mint} moved to the next run`);
      continue;
    }
    try {
      const intent: TradeIntent = { mint: c.mint, side: "buy", amountUsd: MALLORY_AMOUNT_USD };
      const snap = await gatherEvidence(intent, cfg, deps.mintAccount ? { mintAccount: deps.mintAccount } : {});
      const createdAt = now();
      const d = await evaluate(intent, snap, policy, createdAt);
      const action = actionFor(d.decision);
      const buy = snap.roundTrip.buy;
      const sealed = deps.receipts ? await sealReceipt(buildReceipt(d)) : null;
      const id = await deps.store.insertDecision({
        created_at: createdAt,
        mint: c.mint,
        pool_address: c.poolAddress,
        source: c.source,
        amount_usd: MALLORY_AMOUNT_USD,
        decision: d.decision,
        rules_json: JSON.stringify(compactRules(d.rules)),
        action,
        policy_version: d.policy_version,
        engine_version: d.engine_version,
        reserve_usd_at_decision: c.reserveUsd,
        rt_loss_pct_at_decision: roundTripLossPct(buy, snap.roundTrip.sell),
        token_amount_at_decision: buy.status === "ok" && buy.value ? buy.value.outAmount : null,
        receipt_json: sealed?.receipt_json ?? null,
        receipt_hash: sealed?.receipt_hash ?? null,
        receipt_cycle: sealed ? cycle : null,
      });
      if (sealed && id !== null) receiptRows.push({ table: "decisions", id, hash: sealed.receipt_hash, cycle, signature: null, attempts: 0, validUntil: null });
      // Mallory stops on BLOCK: nothing past the decision is attempted (and no trade is ever executed).
      report.decisions.push({ mint: c.mint, source: c.source, decision: d.decision, action, stored: id !== null });
    } catch (e) {
      report.errors.push(`decision ${c.mint}: ${errName(e)}`);
    }
  }

  // One memo for the cycle's receipt hashes (split only past 8 hashes). A failure leaves them pending for the :30 retry.
  if (deps.receipts && receiptRows.length) {
    const r = deps.receipts;
    try {
      report.receipts = { cycle, ...(await publishCycle(r.sender, r.store, receiptRows, r.sleep ? { sleep: r.sleep } : {})) };
    } catch (e) {
      report.errors.push(`receipts: ${errName(e)}`);
    }
  }
}

function mintsOf(pools: PoolSummary[]): string[] {
  return [...new Set(pools.map((p) => p.baseMint).filter((m): m is string => !!m))];
}

async function followupsPhase(cfg: AgentGuardConfig, deps: MalloryDeps, budget: RunBudget, report: RunReport, now: () => string) {
  // Pending receipts first (confirm or resend, ≤ RETRY_MAX_MEMOS memos); the budget then counts these subrequests too.
  if (deps.receipts) {
    const r = deps.receipts;
    try {
      report.receipts = await retryPending(r.sender, r.store, { maxMemos: RETRY_MAX_MEMOS, ...(r.sleep ? { sleep: r.sleep } : {}) });
    } catch (e) {
      report.errors.push(`receipts retry: ${errName(e)}`);
    }
  }
  const due = await deps.store.dueFollowups(now(), MAX_FOLLOWUPS_PER_RUN + 30);
  if (due.length === 0) return;
  const batch = due.slice(0, MAX_FOLLOWUPS_PER_RUN);
  report.followups.deferred = due.length - batch.length;

  // One CoinGecko call for every pool's current reserve (≤ 30 addresses).
  const cg = createCoinGecko(cfg);
  const reserves = new Map<string, number | null>();
  const addrs = [...new Set(batch.map((f) => f.poolAddress))].slice(0, 30);
  const multi = await cg.poolsMulti(addrs);
  if (multi.status === "ok" && multi.value) for (const p of multi.value) reserves.set(p.address, p.reserveUsd);
  else report.errors.push(`pools/multi: ${multi.http?.error ?? multi.status}`);

  const jup = createJupiter(cfg);
  for (const f of batch) {
    if (!budget.fits(FOLLOWUP_COST.jupiter, FOLLOWUP_COST.external)) {
      report.followups.deferred++;
      continue;
    }
    try {
      let sellRoute: boolean | null = null;
      let rtLoss: number | null = null;
      const buy = await jup.order(MINTS.USDC, f.mint, AMOUNT_BASE);
      if (buy.status === "ok" && buy.value) {
        const sell = await jup.order(f.mint, MINTS.USDC, buy.value.outAmount);
        sellRoute = sell.status === "ok" ? true : isNoRoute(sell) ? false : null;
        rtLoss = roundTripLossPct(buy, sell);
      } else if (isNoRoute(buy) && f.tokenAmountAtDecision) {
        // No buy route now: decide exitability by selling the amount bought at decision time.
        const sell = await jup.order(f.mint, MINTS.USDC, f.tokenAmountAtDecision);
        sellRoute = sell.status === "ok" ? true : isNoRoute(sell) ? false : null;
      }
      const reserveNow = reserves.get(f.poolAddress) ?? null;
      const o = followupOutcome({ reserveAtDecision: f.reserveAtDecision, reserveNow, sellRoute, rtLossPct: rtLoss });
      await deps.store.insertFollowup({
        decision_id: f.decisionId,
        horizon_h: f.horizonH,
        measured_at: now(),
        reserve_usd: reserveNow,
        sell_route: sellRoute,
        rt_loss_pct: rtLoss,
        collapsed: o.collapsed,
        status: o.status,
      });
      report.followups.measured++;
      if (o.status === "ok") report.followups.ok++;
      else report.followups.unavailable++;
      if (o.collapsed === true) report.followups.collapsed++;
    } catch (e) {
      report.errors.push(`followup ${f.decisionId}/${f.horizonH}h: ${errName(e)}`);
    }
  }
}
