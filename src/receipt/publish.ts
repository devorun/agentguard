// Publishing Decision Receipts as devnet memos, and retrying the pending ones (TASARIM §6.1).
// The orchestration is I/O-free apart from the injected MemoSender / ReceiptStore (D1 in the Worker, fakes in tests).
import type { KeyPairSigner } from "@solana/kit";
import type { DevnetRpc, SignatureStatus } from "./devnet.js";
import { signedMemoTransaction } from "./memo-tx.js";
import { memosFor } from "./receipt.js";

export const MAX_MEMO_ATTEMPTS = 3;
export type ReceiptTable = "decisions" | "check_receipts";
export type MemoStatus = "pending" | "confirmed" | "failed";

export interface PendingReceipt {
  table: ReceiptTable;
  id: number;
  hash: string;
  cycle: string;
  signature: string | null;
  attempts: number;
  /** last valid block height of the sent transaction (decimal string) */
  validUntil: string | null;
}

export interface ReceiptStore {
  pendingReceipts(limit: number): Promise<PendingReceipt[]>;
  /** a send went out: signature + expiry stored, attempts + 1, status stays pending */
  markSent(rows: PendingReceipt[], signature: string, validUntil: bigint): Promise<void>;
  /** a send failed: attempts + 1; failed once attempts reach MAX_MEMO_ATTEMPTS */
  markAttemptFailed(rows: PendingReceipt[]): Promise<void>;
  markStatus(rows: PendingReceipt[], status: Exclude<MemoStatus, "pending">): Promise<void>;
}

export interface MemoSender {
  send(memo: string): Promise<{ signature: string; lastValidBlockHeight: bigint }>;
  statuses(signatures: string[]): Promise<(SignatureStatus | null)[]>;
  blockHeight(): Promise<bigint>;
}

export function createMemoSender(rpc: DevnetRpc, signer: () => Promise<KeyPairSigner>): MemoSender {
  return {
    async send(memo) {
      await rpc.ensureDevnet(); // host + genesis check before anything is signed or sent
      const s = await signer();
      const latest = await rpc.latestBlockhash();
      const tx = await signedMemoTransaction(s, latest, memo);
      const signature = await rpc.sendTransaction(tx.wireBase64);
      return { signature, lastValidBlockHeight: latest.lastValidBlockHeight };
    },
    statuses: (sigs) => rpc.signatureStatuses(sigs),
    blockHeight: () => rpc.blockHeight(),
  };
}

export interface PublishOptions {
  confirmTries?: number;
  confirmDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** stop sending once this many memos went out in this call */
  maxMemos?: number;
}

export interface PublishReport {
  memos: number;
  sent: string[];
  confirmed: number;
  failed: number;
  pending: number;
  errors: string[];
}

const emptyReport = (): PublishReport => ({ memos: 0, sent: [], confirmed: 0, failed: 0, pending: 0, errors: [] });
const isConfirmed = (s: SignatureStatus | null) => !!s && s.err === null && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized");
const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message.slice(0, 160)}` : "error");

/**
 * Sends one memo per ≤ 8 hashes of a cycle (rows must share the cycle id), then polls briefly for confirmation.
 * A failed send leaves the rows pending (retried later); nothing here throws.
 */
export async function publishCycle(sender: MemoSender, store: ReceiptStore, rows: PendingReceipt[], o: PublishOptions = {}, report = emptyReport()): Promise<PublishReport> {
  if (rows.length === 0) return report;
  const cycle = rows[0]!.cycle;
  if (rows.some((r) => r.cycle !== cycle)) throw new Error("publishCycle: rows of different cycles");
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out: { signature: string; rows: PendingReceipt[] }[] = [];
  for (const m of memosFor(cycle, rows.map((r) => r.hash))) {
    if (o.maxMemos !== undefined && report.memos >= o.maxMemos) {
      report.pending += m.hashes.length;
      continue;
    }
    const part = rows.filter((r) => m.hashes.includes(r.hash));
    report.memos++;
    try {
      const s = await sender.send(m.memo);
      await store.markSent(part, s.signature, s.lastValidBlockHeight);
      out.push({ signature: s.signature, rows: part.map((r) => ({ ...r, signature: s.signature, attempts: r.attempts + 1 })) });
      report.sent.push(s.signature);
    } catch (e) {
      await store.markAttemptFailed(part);
      if (part.some((r) => r.attempts + 1 >= MAX_MEMO_ATTEMPTS)) report.failed += part.length;
      else report.pending += part.length;
      report.errors.push(`memo ${cycle}: ${errText(e)}`);
    }
  }
  let waiting = out;
  for (let t = 0; t < (o.confirmTries ?? 2) && waiting.length > 0; t++) {
    await sleep(o.confirmDelayMs ?? 2500);
    let st: (SignatureStatus | null)[];
    try {
      st = await sender.statuses(waiting.map((w) => w.signature));
    } catch (e) {
      report.errors.push(`statuses: ${errText(e)}`);
      break;
    }
    const next: typeof waiting = [];
    for (const [i, w] of waiting.entries()) {
      const s = st[i] ?? null;
      if (isConfirmed(s)) {
        await store.markStatus(w.rows, "confirmed");
        report.confirmed += w.rows.length;
      } else if (s && s.err !== null) {
        // landed with an error: the memo is not on chain; retried later (or failed after the last attempt)
        if (w.rows.some((r) => r.attempts >= MAX_MEMO_ATTEMPTS)) {
          await store.markStatus(w.rows, "failed");
          report.failed += w.rows.length;
        } else report.pending += w.rows.length;
      } else next.push(w);
    }
    waiting = next;
  }
  for (const w of waiting) report.pending += w.rows.length; // sent, not yet confirmed: checked again in the next :30 run
  return report;
}

/**
 * :30 run (and lazily elsewhere): confirm sent receipts, resend expired / unsent ones (at most `maxMemos` memos).
 * Subrequests: 1 status call + ≤ 1 block height + per memo (blockhash + send + confirmation polls) + 1 genesis per isolate.
 */
export async function retryPending(sender: MemoSender, store: ReceiptStore, o: PublishOptions & { limit?: number } = {}): Promise<PublishReport> {
  const report = emptyReport();
  const rows = await store.pendingReceipts(o.limit ?? 40);
  if (rows.length === 0) return report;

  const sent = rows.filter((r) => r.signature !== null);
  const resend: PendingReceipt[] = rows.filter((r) => r.signature === null);
  if (sent.length) {
    const sigs = [...new Set(sent.map((r) => r.signature!))];
    let st: (SignatureStatus | null)[] = [];
    try {
      st = await sender.statuses(sigs);
    } catch (e) {
      report.errors.push(`statuses: ${errText(e)}`);
      report.pending += rows.length;
      return report;
    }
    let height: bigint | null = null;
    for (const [i, sig] of sigs.entries()) {
      const group = sent.filter((r) => r.signature === sig);
      const s = st[i] ?? null;
      if (isConfirmed(s)) {
        await store.markStatus(group, "confirmed");
        report.confirmed += group.length;
        continue;
      }
      let dead = s !== null && s.err !== null;
      if (!dead && s === null) {
        try {
          height ??= await sender.blockHeight();
        } catch (e) {
          report.errors.push(`blockHeight: ${errText(e)}`);
        }
        dead = height !== null && group.every((r) => r.validUntil !== null && height! > BigInt(r.validUntil));
      }
      if (!dead) {
        report.pending += group.length; // still in flight
      } else if (group.some((r) => r.attempts >= MAX_MEMO_ATTEMPTS)) {
        await store.markStatus(group, "failed");
        report.failed += group.length;
      } else resend.push(...group);
    }
  }

  const cycles = [...new Set(resend.map((r) => r.cycle))];
  for (const c of cycles) {
    await publishCycle(sender, store, resend.filter((r) => r.cycle === c), o, report);
  }
  return report;
}
