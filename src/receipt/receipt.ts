// Decision Receipt (TASARIM §6, §6.1): canonical JSON of a decision → SHA-256 → devnet memo.
// Pure (Web Crypto for the hash only). "Decision Receipt verifies report integrity, not the correctness of market data."
// The receipt carries no raw provider response: only the derived values the rules used, their source endpoint path and age.
import { canonicalJson, sha256Hex } from "../engine/canonical.js";
import type { Decision, Verdict } from "../engine/types.js";
import { derivedObserved } from "../mcp/format.js";

/** Public address of AgentGuard's devnet-only receipt signing key (the key itself is the Worker secret RECEIPT_SIGNER_KEY). */
export const RECEIPT_SIGNER_ADDRESS = "8jhVXd9PBpRbm8y2n3bDkzfHR2mAoHSiCh8xH3smaGwF";
/** Memo v2 (non-upgradeable loader); TASARIM §6.1 */
export const MEMO_PROGRAM_ADDRESS = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const RECEIPT_SCHEMA = "agentguard.decision_receipt";
export const RECEIPT_SCHEMA_VERSION = "1";
export const MEMO_PREFIX = "agentguard:v1";
/** Memo docs: an unsigned memo instruction supports up to 566 bytes of single-byte UTF-8. */
export const MEMO_MAX_BYTES = 566;
/**
 * Compute margin (devnet simulation 2026-12-13, Memo v2, default 200,000 CU): 1 hash 34,498 CU, 5 hashes (353 B) 125,457 CU,
 * 8 hashes (548 B) 193,830 CU. At most 6 hashes per memo keeps ≈ 25 % headroom.
 */
export const MAX_HASHES_PER_MEMO = 6;
export const RECEIPT_WORDING = "Decision Receipt verifies report integrity, not the correctness of market data.";
export const RECEIPT_NETWORK = "solana-devnet";

export interface ReceiptBody {
  schema: typeof RECEIPT_SCHEMA;
  schema_version: typeof RECEIPT_SCHEMA_VERSION;
  intent: { mint: string; side: "buy"; amountUsd: number };
  /** per rule: the derived value it used, the source endpoint path and the data age (no provider payloads) */
  derived: Record<string, { value: unknown; source_endpoint: string; age_seconds: number | null }>;
  rule_results: { id: string; result: Verdict; limit: string }[];
  decision: Verdict;
  policy_version: string;
  policy_hash: string;
  engine_version: string;
  evaluatedAt: string;
  simulation: boolean;
}

/** Builds the receipt from a decision (engine output or a /check response, which extends it). */
export function buildReceipt(d: Decision): ReceiptBody {
  const derived: ReceiptBody["derived"] = {};
  for (const r of d.rules) derived[r.id] = { value: derivedObserved(r) ?? null, source_endpoint: r.sourceEndpoint, age_seconds: r.ageSeconds };
  return {
    schema: RECEIPT_SCHEMA,
    schema_version: RECEIPT_SCHEMA_VERSION,
    intent: { mint: d.intent.mint, side: d.intent.side, amountUsd: d.intent.amountUsd },
    derived,
    rule_results: d.rules.map((r) => ({ id: r.id, result: r.result, limit: r.limit })),
    decision: d.decision,
    policy_version: d.policy_version,
    policy_hash: d.policy_hash,
    engine_version: d.engine_version,
    evaluatedAt: d.evaluatedAt,
    simulation: d.simulation,
  };
}

/** Canonical receipt JSON (recursively sorted keys) and its SHA-256 hex. Same input → same text → same hash. */
export async function sealReceipt(body: ReceiptBody): Promise<{ receipt_json: string; receipt_hash: string }> {
  const receipt_json = canonicalJson(body);
  return { receipt_json, receipt_hash: await sha256Hex(receipt_json) };
}

/** Recomputes the hash of a stored / downloaded receipt_json (re-canonicalised, so whitespace or key order do not matter). */
export async function recomputeHash(receiptJson: string): Promise<string> {
  return sha256Hex(canonicalJson(JSON.parse(receiptJson)));
}

const HASH = /^[0-9a-f]{64}$/;
const CYCLE = /^[A-Za-z0-9-]{1,40}$/;

/** Cycle id of a cron run: its start minute, e.g. 2026-12-13T12:00:07Z → 20261213T1200Z. */
export function cycleIdFor(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}Z`;
}

export const checkCycleId = (id: number) => `check-${id}`;

export function memoText(cycleId: string, hashes: string[]): string {
  if (!CYCLE.test(cycleId)) throw new Error("invalid cycle id");
  if (hashes.length === 0 || !hashes.every((h) => HASH.test(h))) throw new Error("invalid receipt hash");
  return `${MEMO_PREFIX}:${cycleId}:${hashes.join(",")}`;
}

export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

/** Most hashes that fit one memo for this cycle id (566-byte limit). */
export function maxHashesPerMemo(cycleId: string): number {
  const fixed = utf8Bytes(`${MEMO_PREFIX}:${cycleId}:`);
  return Math.floor((MEMO_MAX_BYTES - fixed + 1) / 65);
}

/** Splits a cycle's hashes into memos of ≤ 6 hashes that each fit the 566-byte limit (order kept). */
export function memosFor(cycleId: string, hashes: string[]): { memo: string; hashes: string[] }[] {
  const n = Math.min(maxHashesPerMemo(cycleId), MAX_HASHES_PER_MEMO);
  const out: { memo: string; hashes: string[] }[] = [];
  for (let i = 0; i < hashes.length; i += n) {
    const part = hashes.slice(i, i + n);
    const memo = memoText(cycleId, part);
    if (utf8Bytes(memo) > MEMO_MAX_BYTES) throw new Error("memo exceeds 566 bytes");
    out.push({ memo, hashes: part });
  }
  return out;
}

export function parseMemo(text: string): { cycleId: string; hashes: string[] } | null {
  const m = /^agentguard:v1:([A-Za-z0-9-]{1,40}):([0-9a-f,]+)$/.exec(text.trim());
  if (!m) return null;
  const hashes = m[2]!.split(",");
  return hashes.every((h) => HASH.test(h)) ? { cycleId: m[1]!, hashes } : null;
}

/** Receipt part of a /check or MCP answer (receipt: true). */
export interface ReceiptInfo {
  status: "pending" | "confirmed" | "failed" | "rate_limited" | "unavailable";
  network: typeof RECEIPT_NETWORK;
  id?: string;
  receipt_hash?: string;
  memo_signature?: string | null;
  explorer?: string | null;
  url?: string;
  verify?: string;
  reason?: string;
  note: typeof RECEIPT_WORDING;
}

export const explorerTxUrl = (signature: string) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
