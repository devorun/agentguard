// npm run verify -- <decisionId> [--api <url>] [--receipt-file <path>] [--rpc <devnet url>]
// Recomputes a Decision Receipt's SHA-256 from receipt_json and checks it against the devnet memo transaction:
// (1) the hash is in an agentguard:v1 memo of that transaction, (2) the transaction was signed (fee payer) by
// AgentGuard's published receipt address, (3) the transaction succeeded on devnet.
// "Decision Receipt verifies report integrity, not the correctness of market data."
// The signer address comes from this repository, never from the API answer. No key is needed.
import { readFileSync } from "node:fs";
import { createDevnetRpc, PUBLIC_DEVNET_RPC } from "../src/receipt/devnet.js";
import { MEMO_PROGRAM_ADDRESS, parseMemo, RECEIPT_SIGNER_ADDRESS, RECEIPT_WORDING, recomputeHash } from "../src/receipt/receipt.js";

const DEFAULT_API = "https://agentguard-api.devorun.workers.dev";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

type Check = { name: string; pass: boolean; detail: string };

async function main() {
  const id = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && !(i > 0 && all[i - 1]!.startsWith("--")));
  if (!id) {
    console.error("usage: npm run verify -- <decisionId> [--api <url>] [--receipt-file <path>] [--rpc <devnet url>]");
    process.exitCode = 2;
    return;
  }
  const api = (arg("--api") ?? DEFAULT_API).replace(/\/$/, "");
  const res = await fetch(`${api}/evidence/receipt/${encodeURIComponent(id)}`);
  const body = (await res.json()) as Record<string, any>;
  if (!res.ok) {
    console.log(`FAIL  receipt ${id}: API ${res.status} ${body.error ?? ""}`);
    process.exitCode = 1;
    return;
  }
  const file = arg("--receipt-file");
  const receiptJson = file ? readFileSync(file, "utf8") : String(body.receipt_json);
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, detail: string) => checks.push({ name, pass, detail });

  let computed = "";
  try {
    computed = await recomputeHash(receiptJson);
    add("receipt_json parses, SHA-256 recomputed", true, computed);
  } catch (e) {
    add("receipt_json parses, SHA-256 recomputed", false, e instanceof Error ? e.message : "parse error");
  }
  const notes: string[] = [];
  if (body.receipt_hash !== computed) notes.push(`NOTE  API receipt_hash ${body.receipt_hash} differs from the recomputed hash (the memo decides)`);

  const sig: string | null = body.memo_signature ?? null;
  if (!sig) {
    add("memo transaction", false, `no memo signature yet (memo_status ${body.memo_status})`);
  } else {
    const rpc = createDevnetRpc(arg("--rpc") ?? PUBLIC_DEVNET_RPC);
    await rpc.ensureDevnet(); // the RPC really is devnet (genesis hash)
    const tx = await rpc.transaction(sig);
    if (!tx) {
      add("memo transaction found on devnet", false, `${sig} not found (memo_status ${body.memo_status})`);
    } else {
      add("memo transaction found on devnet", true, sig);
      add("transaction succeeded", tx.meta?.err === null, `err=${JSON.stringify(tx.meta?.err ?? null)}`);
      const keys: { pubkey: string; signer: boolean }[] = tx.transaction?.message?.accountKeys ?? [];
      const payer = keys[0];
      add("signed by AgentGuard receipt address", !!payer && payer.signer && payer.pubkey === RECEIPT_SIGNER_ADDRESS, `fee payer ${payer?.pubkey ?? "?"} (expected ${RECEIPT_SIGNER_ADDRESS})`);
      const memos = ((tx.transaction?.message?.instructions ?? []) as { programId: string; parsed?: unknown }[])
        .filter((ix) => ix.programId === MEMO_PROGRAM_ADDRESS && typeof ix.parsed === "string")
        .map((ix) => parseMemo(ix.parsed as string))
        .filter((m): m is NonNullable<typeof m> => m !== null);
      add("agentguard:v1 memo present", memos.length > 0, memos.map((m) => `cycle ${m.cycleId}, ${m.hashes.length} hash(es)`).join("; ") || "none");
      add("recomputed hash is in the memo", computed !== "" && memos.some((m) => m.hashes.includes(computed)), computed);
    }
  }

  for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}: ${c.detail}`);
  for (const n of notes) console.log(n);
  const ok = checks.every((c) => c.pass);
  console.log(`\n${ok ? "PASS" : "FAIL"}  receipt ${id}${body.decision ? ` (${body.decision}, ${body.mint})` : ""}${body.explorer ? `\n${body.explorer}` : ""}`);
  console.log(RECEIPT_WORDING);
  process.exitCode = ok ? 0 : 1;
}

void main().catch((e: unknown) => {
  console.log(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
