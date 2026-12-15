import { useEffect, useRef, useState, type FormEvent } from "react";
// Shared with the server and `npm run verify` (scripts/verify.ts): same canonical JSON, same hash, same memo parser,
// same devnet RPC client. The signer address comes from this repository's constant, never from the API answer.
import { MEMO_PROGRAM_ADDRESS, parseMemo, RECEIPT_SIGNER_ADDRESS, RECEIPT_WORDING, recomputeHash } from "../../../src/receipt/receipt";
import { createDevnetRpc, PUBLIC_DEVNET_RPC } from "../../../src/receipt/devnet";
import { ApiError, getReceipt, type Verdict as VerdictType } from "../api";
import { shortMint } from "../format";
import { Verdict } from "./Common";

type State = "idle" | "run" | "pass" | "fail" | "warn";
interface Step {
  title: string;
  state: State;
  detail?: string;
}

const TITLES = [
  "Fetch the receipt from the API (GET /evidence/receipt/:id)",
  "Recompute SHA-256 in this browser (Web Crypto, canonical JSON)",
  "Read the memo transaction from Solana devnet (public RPC)",
  "Hash is in the agentguard memo and the signer is AgentGuard's address",
];
const fresh = (): Step[] => TITLES.map((title) => ({ title, state: "idle" }));

interface Outcome {
  verdict: "PASS" | "FAIL" | "INCOMPLETE";
  id: string;
  decision?: VerdictType;
  mint?: string;
  explorer?: string | null;
}

export function VerifyPanel({ requestId }: { requestId: { id: string; n: number } | null }) {
  const [id, setId] = useState("12");
  const [steps, setSteps] = useState<Step[]>(fresh);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const runRef = useRef(0);

  useEffect(() => {
    if (requestId) {
      setId(requestId.id);
      void verify(requestId.id);
    }
  }, [requestId]);

  async function verify(raw: string) {
    const rid = raw.trim();
    if (!/^c?\d{1,9}$/.test(rid)) {
      setOutcome(null);
      setSteps(fresh().map((s, i) => (i === 0 ? { ...s, state: "fail", detail: "Enter a decision id like 12 (Mallory) or c1 (/check receipt)." } : s)));
      return;
    }
    const run = ++runRef.current;
    const live = () => run === runRef.current;
    const cur = fresh();
    const set = (i: number, s: Partial<Step>) => {
      cur[i] = { ...cur[i]!, ...s };
      if (live()) setSteps([...cur]);
    };
    const done = (o: Outcome) => {
      if (live()) {
        setOutcome(o);
        setBusy(false);
      }
    };
    setBusy(true);
    setOutcome(null);
    setSteps([...cur]);

    // 1. receipt from the API
    set(0, { state: "run" });
    let rec;
    try {
      rec = await getReceipt(rid);
      set(0, { state: "pass", detail: `${rec.kind} decision ${rec.decision} for ${shortMint(rec.mint)} · receipt_json ${rec.receipt_json.length} bytes · memo ${rec.memo_status}` });
    } catch (e) {
      const missing = e instanceof ApiError && e.status === 404;
      set(0, { state: missing ? "warn" : "fail", detail: e instanceof ApiError ? e.message : "request failed" });
      return done({ verdict: missing ? "INCOMPLETE" : "FAIL", id: rid });
    }
    const base = { id: rid, decision: rec.decision, mint: rec.mint, explorer: rec.explorer };

    // 2. hash recomputed locally
    set(1, { state: "run" });
    let hash = "";
    try {
      hash = await recomputeHash(rec.receipt_json);
      set(1, { state: "pass", detail: `sha256 ${hash}${hash === rec.receipt_hash ? " (matches the API's receipt_hash)" : " — differs from the API's receipt_hash; the memo decides"}` });
    } catch {
      set(1, { state: "fail", detail: "receipt_json does not parse" });
      return done({ verdict: "FAIL", ...base });
    }

    // 3. memo transaction on devnet
    set(2, { state: "run" });
    if (!rec.memo_signature) {
      set(2, { state: "warn", detail: `No memo transaction yet (memo_status ${rec.memo_status}). Pending memos are retried by the next :30 run.` });
      set(3, { state: "warn", detail: "cannot be checked without the memo transaction" });
      return done({ verdict: "INCOMPLETE", ...base });
    }
    let tx: Record<string, any> | null;
    try {
      const rpc = createDevnetRpc(PUBLIC_DEVNET_RPC);
      await rpc.ensureDevnet(); // genesis hash must be devnet's
      tx = (await rpc.transaction(rec.memo_signature)) as Record<string, any> | null;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      set(2, {
        state: "warn",
        detail: `The browser could not read devnet (${why}). This is usually a public RPC limit or a blocked request (CORS / network), not a failed receipt. Check the memo on the explorer or run \`npm run verify -- ${rid}\`.`,
      });
      set(3, { state: "warn", detail: "not checked" });
      return done({ verdict: "INCOMPLETE", ...base });
    }
    if (!tx) {
      set(2, { state: "fail", detail: `${rec.memo_signature} not found on devnet` });
      set(3, { state: "fail", detail: "no transaction" });
      return done({ verdict: "FAIL", ...base });
    }
    const ok = tx.meta?.err === null;
    set(2, { state: ok ? "pass" : "fail", detail: `${rec.memo_signature} · ${ok ? "succeeded" : `err ${JSON.stringify(tx.meta?.err)}`}` });

    // 4. hash in memo + signer
    const keys: { pubkey: string; signer: boolean }[] = tx.transaction?.message?.accountKeys ?? [];
    const payer = keys[0];
    const signerOk = !!payer && payer.signer && payer.pubkey === RECEIPT_SIGNER_ADDRESS;
    const memos = ((tx.transaction?.message?.instructions ?? []) as { programId: string; parsed?: unknown }[])
      .filter((ix) => ix.programId === MEMO_PROGRAM_ADDRESS && typeof ix.parsed === "string")
      .map((ix) => parseMemo(ix.parsed as string))
      .filter((m): m is NonNullable<typeof m> => m !== null);
    const inMemo = memos.some((m) => m.hashes.includes(hash));
    const memoText = memos.map((m) => `cycle ${m.cycleId}, ${m.hashes.length} hash(es)`).join("; ") || "no agentguard:v1 memo";
    const pass = ok && signerOk && inMemo;
    set(3, {
      state: pass ? "pass" : "fail",
      detail: `${inMemo ? "hash found" : "hash NOT found"} in memo (${memoText}) · signer ${payer?.pubkey ?? "?"} ${signerOk ? "= AgentGuard receipt address" : `≠ expected ${RECEIPT_SIGNER_ADDRESS}`}`,
    });
    return done({ verdict: pass ? "PASS" : "FAIL", ...base });
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void verify(id);
  };

  return (
    <section className="block" id="verify" aria-labelledby="verify-title">
      <div className="section-head reveal">
        <div>
          <p className="eyebrow">Decision Receipt · verified in your browser</p>
          <h2 id="verify-title">Don't trust the API. Verify&nbsp;it.</h2>
          <p className="lede">
            Each decision is sealed as canonical JSON, hashed with SHA-256 and the hash is written to a Solana devnet memo by AgentGuard's receipt key. This page
            redoes the check without the server's word for it.
          </p>
        </div>
        <span className="chip devnet">devnet receipt</span>
      </div>
      <div className="verify-grid">
        <div className="card pad-lg verify-side reveal">
        <form className="form-row verify-form" onSubmit={submit}>
          <div className="field">
            <label htmlFor="rid">Decision id (e.g. 12 = Mallory decision, c1 = /check receipt)</label>
            <input id="rid" className="input" value={id} onChange={(e) => setId(e.target.value)} spellCheck={false} autoComplete="off" />
          </div>
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? "Verifying…" : "Verify"}
          </button>
        </form>
        <p className="note" style={{ margin: 0 }}>
          {RECEIPT_WORDING} A PASS proves this report was not changed after it was sealed; it does not prove that the market data was true.
        </p>
        <p className="hint">
          Signer checked against the address in the source code: <span className="mono">{RECEIPT_SIGNER_ADDRESS}</span> · memo program{" "}
          <span className="mono">{shortMint(MEMO_PROGRAM_ADDRESS)}</span> · CLI equivalent: <span className="mono">npm run verify -- {id || "12"}</span>
        </p>
        </div>
        <div className="card pad-lg verify-run reveal d1" aria-label="Verification steps">
        <ol className="verify-steps timeline">
          {steps.map((s, i) => (
            <li key={i} className={`vstep ${s.state}`}>
              <span className="dot" aria-hidden="true">
                {s.state === "pass" ? "✓" : s.state === "fail" ? "✕" : s.state === "warn" ? "!" : i + 1}
              </span>
              <div>
                <div className="vstep-title">
                  {s.title}
                  <span className="sr-only"> — {s.state}</span>
                </div>
                {s.detail && <div className="vstep-detail">{s.detail}</div>}
              </div>
            </li>
          ))}
        </ol>
        {outcome && (
          <div className={`result-banner ${outcome.verdict === "PASS" ? "pass" : outcome.verdict === "FAIL" ? "fail" : "warn"}`} role="status">
            <span className="big-verdict">{outcome.verdict}</span>
            <span>
              Receipt {outcome.id}
              {outcome.decision && (
                <>
                  {" "}
                  · <Verdict v={outcome.decision} /> for <span className="mono">{outcome.mint ? shortMint(outcome.mint) : ""}</span>
                </>
              )}
            </span>
            {outcome.explorer && (
              <a className="btn small" href={outcome.explorer} target="_blank" rel="noopener noreferrer">
                Memo on devnet explorer ↗
              </a>
            )}
          </div>
        )}
        </div>
      </div>
    </section>
  );
}
