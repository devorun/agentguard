// D1 evidence store ("agentguard-evidence", migrations/0001_evidence.sql). Workers only.
// Stores decisions, rule results (id + result + derived value) and follow-up measurements; never provider payloads.
import type { Verdict } from "../engine/types.js";
import type { MemoStatus, PendingReceipt, ReceiptStore, ReceiptTable } from "../receipt/publish.js";
import { MAX_MEMO_ATTEMPTS } from "../receipt/publish.js";
import { HORIZONS_H, type DecisionRow, type DueFollowup, type EvidenceStore, type FollowupRow, type HorizonH, type StoredRule } from "../mallory/logic.js";

const b = (v: boolean | null): number | null => (v === null ? null : v ? 1 : 0);

export function d1Store(db: D1Database): EvidenceStore {
  return {
    async checkedMints(mints) {
      if (mints.length === 0) return new Set();
      const q = `SELECT mint FROM decisions WHERE mint IN (${mints.map(() => "?").join(",")})`;
      const r = await db.prepare(q).bind(...mints).all<{ mint: string }>();
      return new Set(r.results.map((x) => x.mint));
    },

    async insertDecision(d: DecisionRow) {
      const r = await db
        .prepare(
          `INSERT INTO decisions (created_at, mint, pool_address, source, amount_usd, decision, rules_json, action, policy_version, engine_version, reserve_usd_at_decision, rt_loss_pct_at_decision, token_amount_at_decision, receipt_json, receipt_hash, receipt_cycle, memo_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (mint) DO NOTHING RETURNING id`,
        )
        .bind(d.created_at, d.mint, d.pool_address, d.source, d.amount_usd, d.decision, d.rules_json, d.action, d.policy_version, d.engine_version, d.reserve_usd_at_decision, d.rt_loss_pct_at_decision, d.token_amount_at_decision, d.receipt_json ?? null, d.receipt_hash ?? null, d.receipt_cycle ?? null, d.receipt_hash ? "pending" : null)
        .first<{ id: number }>();
      return r?.id ?? null;
    },

    async dueFollowups(nowIso, limit) {
      const r = await db
        .prepare(
          `SELECT d.id AS decision_id, h.horizon_h, d.mint, d.pool_address, d.reserve_usd_at_decision, d.token_amount_at_decision, d.created_at
           FROM decisions d
           JOIN (SELECT 6 AS horizon_h UNION ALL SELECT 24 UNION ALL SELECT 48) h
           LEFT JOIN followups f ON f.decision_id = d.id AND f.horizon_h = h.horizon_h
           WHERE f.decision_id IS NULL AND datetime(d.created_at, '+' || h.horizon_h || ' hours') <= datetime(?)
           ORDER BY datetime(d.created_at, '+' || h.horizon_h || ' hours'), d.id
           LIMIT ?`,
        )
        .bind(nowIso, limit)
        .all<{ decision_id: number; horizon_h: HorizonH; mint: string; pool_address: string; reserve_usd_at_decision: number | null; token_amount_at_decision: string | null; created_at: string }>();
      return r.results.map(
        (x): DueFollowup => ({
          decisionId: x.decision_id,
          horizonH: x.horizon_h,
          mint: x.mint,
          poolAddress: x.pool_address,
          reserveAtDecision: x.reserve_usd_at_decision,
          tokenAmountAtDecision: x.token_amount_at_decision,
          createdAt: x.created_at,
        }),
      );
    },

    async insertFollowup(f: FollowupRow) {
      await db
        .prepare(
          `INSERT INTO followups (decision_id, horizon_h, measured_at, reserve_usd, sell_route, rt_loss_pct, collapsed, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (decision_id, horizon_h) DO NOTHING`,
        )
        .bind(f.decision_id, f.horizon_h, f.measured_at, f.reserve_usd, b(f.sell_route), f.rt_loss_pct, b(f.collapsed), f.status)
        .run();
    },
  };
}

const GROUPS: Verdict[] = ["ALLOW", "MANUAL_CONFIRM", "BLOCK"];

export interface HorizonStats {
  horizon_h: HorizonH;
  /** follow-ups stored (ok + unavailable) */
  followed_up: number;
  /** collapsed is not null */
  measurable: number;
  collapsed: number;
  /** collapsed / measurable; null when nothing measurable yet */
  collapse_rate: number | null;
  unavailable: number;
}

export interface GroupStats {
  decision: Verdict;
  decisions: number;
  followed_up: number;
  horizons: HorizonStats[];
}

export async function evidenceStats(db: D1Database): Promise<{ groups: GroupStats[]; first_decision_at: string | null; last_decision_at: string | null }> {
  const [byDecision, byHorizon, span] = await db.batch([
    db.prepare(`SELECT decision, COUNT(*) AS n FROM decisions GROUP BY decision`),
    db.prepare(
      `SELECT d.decision, f.horizon_h, COUNT(*) AS n,
              SUM(CASE WHEN f.collapsed IS NOT NULL THEN 1 ELSE 0 END) AS measurable,
              SUM(CASE WHEN f.collapsed = 1 THEN 1 ELSE 0 END) AS collapsed,
              SUM(CASE WHEN f.status = 'unavailable' THEN 1 ELSE 0 END) AS unavailable,
              COUNT(DISTINCT f.decision_id) AS decisions
       FROM followups f JOIN decisions d ON d.id = f.decision_id GROUP BY d.decision, f.horizon_h`,
    ),
    db.prepare(`SELECT MIN(created_at) AS first, MAX(created_at) AS last FROM decisions`),
  ]);
  const counts = new Map((byDecision!.results as { decision: Verdict; n: number }[]).map((r) => [r.decision, r.n]));
  const rows = byHorizon!.results as { decision: Verdict; horizon_h: HorizonH; n: number; measurable: number; collapsed: number; unavailable: number }[];
  const followed = await db.prepare(`SELECT d.decision, COUNT(DISTINCT f.decision_id) AS n FROM followups f JOIN decisions d ON d.id = f.decision_id GROUP BY d.decision`).all<{ decision: Verdict; n: number }>();
  const followedBy = new Map(followed.results.map((r) => [r.decision, r.n]));
  const s = (span!.results as { first: string | null; last: string | null }[])[0];
  return {
    groups: GROUPS.map((g) => ({
      decision: g,
      decisions: counts.get(g) ?? 0,
      followed_up: followedBy.get(g) ?? 0,
      horizons: HORIZONS_H.map((h) => {
        const r = rows.find((x) => x.decision === g && x.horizon_h === h);
        const measurable = r?.measurable ?? 0;
        const collapsed = r?.collapsed ?? 0;
        return {
          horizon_h: h,
          followed_up: r?.n ?? 0,
          measurable,
          collapsed,
          collapse_rate: measurable > 0 ? Math.round((collapsed / measurable) * 10000) / 10000 : null,
          unavailable: r?.unavailable ?? 0,
        };
      }),
    })),
    first_decision_at: s?.first ?? null,
    last_decision_at: s?.last ?? null,
  };
}

export interface RecentDecision {
  /** decision id: also the Decision Receipt id for GET /evidence/receipt/:id */
  id: string;
  created_at: string;
  mint: string;
  source: string;
  decision: Verdict;
  action: string;
  triggered_rules: { id: string; result: Verdict }[];
  /** null = decided before Decision Receipts existed (no receipt stored) */
  memo_status: MemoStatus | null;
  memo_signature: string | null;
}

export interface RecentRowDb {
  id: number;
  created_at: string;
  mint: string;
  source: string;
  decision: Verdict;
  action: string;
  rules_json: string;
  memo_status: MemoStatus | null;
  memo_signature: string | null;
}

/** D1 row → /evidence/recent row: decision, triggered rule ids + results and receipt status only (no derived values, no provider data). */
export function toRecentDecision(x: RecentRowDb): RecentDecision {
  let rules: StoredRule[] = [];
  try {
    rules = JSON.parse(x.rules_json) as StoredRule[];
  } catch {
    rules = [];
  }
  return {
    id: String(x.id),
    created_at: x.created_at,
    mint: x.mint,
    source: x.source,
    decision: x.decision,
    action: x.action,
    triggered_rules: rules.filter((ru) => ru.result !== "ALLOW").map((ru) => ({ id: ru.id, result: ru.result })),
    memo_status: x.memo_status ?? null,
    memo_signature: x.memo_signature ?? null,
  };
}

export async function recentDecisions(db: D1Database, limit: number): Promise<RecentDecision[]> {
  const r = await db
    .prepare(`SELECT id, created_at, mint, source, decision, action, rules_json, memo_status, memo_signature FROM decisions ORDER BY created_at DESC, id DESC LIMIT ?`)
    .bind(limit)
    .all<RecentRowDb>();
  return r.results.map(toRecentDecision);
}

// ---- Decision Receipts (Prompt 6) ----

const TABLES: ReceiptTable[] = ["decisions", "check_receipts"];
const byTable = (rows: PendingReceipt[]) => TABLES.map((t) => ({ t, ids: rows.filter((r) => r.table === t).map((r) => r.id) })).filter((x) => x.ids.length > 0);
const qs = (n: number) => Array.from({ length: n }, () => "?").join(",");

export function d1ReceiptStore(db: D1Database): ReceiptStore {
  return {
    async pendingReceipts(limit) {
      const r = await db
        .prepare(
          `SELECT * FROM (
             SELECT 'decisions' AS t, id, receipt_hash, receipt_cycle, memo_signature, memo_attempts, memo_valid_until, created_at FROM decisions WHERE memo_status = 'pending' AND receipt_hash IS NOT NULL
             UNION ALL
             SELECT 'check_receipts' AS t, id, receipt_hash, receipt_cycle, memo_signature, memo_attempts, memo_valid_until, created_at FROM check_receipts WHERE memo_status = 'pending' AND receipt_cycle <> ''
           ) ORDER BY created_at, t, id LIMIT ?`,
        )
        .bind(limit)
        .all<{ t: ReceiptTable; id: number; receipt_hash: string; receipt_cycle: string; memo_signature: string | null; memo_attempts: number; memo_valid_until: string | null }>();
      return r.results.map((x) => ({ table: x.t, id: x.id, hash: x.receipt_hash, cycle: x.receipt_cycle, signature: x.memo_signature, attempts: x.memo_attempts, validUntil: x.memo_valid_until }));
    },
    async markSent(rows, signature, validUntil) {
      const st = byTable(rows).map(({ t, ids }) =>
        db.prepare(`UPDATE ${t} SET memo_signature = ?, memo_valid_until = ?, memo_attempts = memo_attempts + 1 WHERE id IN (${qs(ids.length)})`).bind(signature, validUntil.toString(), ...ids),
      );
      if (st.length) await db.batch(st);
    },
    async markAttemptFailed(rows) {
      const st = byTable(rows).map(({ t, ids }) =>
        db
          .prepare(`UPDATE ${t} SET memo_attempts = memo_attempts + 1, memo_status = CASE WHEN memo_attempts + 1 >= ? THEN 'failed' ELSE memo_status END WHERE id IN (${qs(ids.length)})`)
          .bind(MAX_MEMO_ATTEMPTS, ...ids),
      );
      if (st.length) await db.batch(st);
    },
    async markStatus(rows, status) {
      const st = byTable(rows).map(({ t, ids }) => db.prepare(`UPDATE ${t} SET memo_status = ? WHERE memo_status = 'pending' AND id IN (${qs(ids.length)})`).bind(status, ...ids));
      if (st.length) await db.batch(st);
    },
  };
}

export interface StoredReceipt {
  id: string;
  kind: "mallory" | "check";
  created_at: string;
  mint: string;
  decision: Verdict;
  receipt_json: string | null;
  receipt_hash: string | null;
  memo_signature: string | null;
  memo_status: MemoStatus | null;
  memo_attempts: number;
  receipt_cycle: string | null;
}

/** id "123" → Mallory decision 123; "c45" → /check receipt 45. */
export function parseReceiptId(raw: string): { table: ReceiptTable; id: number } | null {
  const m = /^(c?)([1-9][0-9]{0,11})$/.exec(raw);
  if (!m) return null;
  return { table: m[1] ? "check_receipts" : "decisions", id: Number(m[2]) };
}

export async function getReceipt(db: D1Database, ref: { table: ReceiptTable; id: number }): Promise<StoredReceipt | null> {
  const r = await db
    .prepare(`SELECT id, created_at, mint, decision, receipt_json, receipt_hash, memo_signature, memo_status, memo_attempts, receipt_cycle FROM ${ref.table} WHERE id = ?`)
    .bind(ref.id)
    .first<{ id: number; created_at: string; mint: string; decision: Verdict; receipt_json: string | null; receipt_hash: string | null; memo_signature: string | null; memo_status: MemoStatus | null; memo_attempts: number; receipt_cycle: string | null }>();
  if (!r) return null;
  const check = ref.table === "check_receipts";
  return { ...r, id: check ? `c${r.id}` : String(r.id), kind: check ? "check" : "mallory" };
}

/** Per-IP and global receipt counts since `sinceIso` (quota for receipt: true). */
export async function receiptQuota(db: D1Database, ipHash: string, sinceIso: string): Promise<{ ip: number; global: number }> {
  const r = await db
    .prepare(`SELECT SUM(CASE WHEN ip_hash = ? THEN 1 ELSE 0 END) AS ip, COUNT(*) AS g FROM check_receipts WHERE created_at >= ?`)
    .bind(ipHash, sinceIso)
    .first<{ ip: number | null; g: number }>();
  return { ip: r?.ip ?? 0, global: r?.g ?? 0 };
}

export async function insertCheckReceipt(db: D1Database, row: { created_at: string; ip_hash: string; mint: string; decision: Verdict; receipt_hash: string; receipt_json: string }): Promise<number> {
  // The cycle id embeds the row id, so it is set right after the insert (rows with an empty cycle are never published).
  const r = await db
    .prepare(`INSERT INTO check_receipts (created_at, ip_hash, mint, decision, receipt_hash, receipt_json, memo_status, receipt_cycle) VALUES (?, ?, ?, ?, ?, ?, 'pending', '') RETURNING id`)
    .bind(row.created_at, row.ip_hash, row.mint, row.decision, row.receipt_hash, row.receipt_json)
    .first<{ id: number }>();
  if (!r) throw new Error("check receipt insert failed");
  await db.prepare(`UPDATE check_receipts SET receipt_cycle = ? WHERE id = ?`).bind(`check-${r.id}`, r.id).run();
  return r.id;
}
