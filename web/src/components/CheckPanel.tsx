import { useEffect, useState, type FormEvent } from "react";
import { ApiError, getRecentShared, isMint, postCheck, SOL_MINT, type CheckOutcome, type RecentRow } from "../api";
import { shortMint } from "../format";
import { DecisionCard } from "./DecisionCard";
import { NetworkBadges } from "./Common";

export function CheckPanel({ onVerify }: { onVerify: (id: string) => void }) {
  const [mint, setMint] = useState(SOL_MINT);
  const [amount, setAmount] = useState("250");
  const [receipt, setReceipt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [out, setOut] = useState<CheckOutcome | null>(null);
  const [latestBlock, setLatestBlock] = useState<RecentRow | null | undefined>(undefined);

  useEffect(() => {
    getRecentShared().then(
      (rows) => setLatestBlock(rows.find((r) => r.decision === "BLOCK") ?? null),
      () => setLatestBlock(null),
    );
  }, []);

  async function run(m: string, usd: number) {
    setError(null);
    if (!isMint(m)) return setError("Enter a Solana mint address (base58, 32–44 characters).");
    if (!Number.isFinite(usd) || usd < 1 || usd > 100000) return setError("Amount must be between 1 and 100,000 USD.");
    setBusy(true);
    setOut(null);
    try {
      setOut(await postCheck(m, usd, receipt));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error. No decision was made.");
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(mint.trim(), Number(amount));
  };
  const preset = (m: string, usd: number) => {
    setMint(m);
    setAmount(String(usd));
    void run(m, usd);
  };

  return (
    <section className="block" id="check" aria-labelledby="check-title">
      <div className="section-head reveal">
        <div>
          <p className="eyebrow">Live check · POST /check</p>
          <h2 id="check-title">Ask the gate before you buy.</h2>
          <p className="lede">A real USDC → token buy intent against live mainnet data. Nothing is signed, nothing is swapped.</p>
        </div>
        <NetworkBadges />
      </div>
      <div className="check-grid">
        <form className="card form pad-lg" onSubmit={submit} aria-label="Check a buy intent">
          <div className="form-row">
            <div className="field">
              <label htmlFor="mint">Token mint (Solana)</label>
              <input id="mint" className="input" value={mint} onChange={(e) => setMint(e.target.value)} spellCheck={false} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="amount">Buy amount (USD, paid in USDC)</label>
              <input id="amount" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <button className="btn primary" type="submit" disabled={busy}>
              {busy ? "Checking…" : "Check intent"}
            </button>
          </div>
          <div className="form-foot">
            <div className="presets">
              <span className="hint">Try:</span>
              <button type="button" className="btn small" disabled={busy} onClick={() => preset(SOL_MINT, 250)}>
                SOL $250
              </button>
              <button
                type="button"
                className="btn small"
                disabled={busy || !latestBlock}
                title={latestBlock ? `${latestBlock.mint} (Mallory, ${latestBlock.created_at})` : undefined}
                onClick={() => latestBlock && preset(latestBlock.mint, 250)}
              >
                Latest BLOCK from Mallory{latestBlock ? ` · ${shortMint(latestBlock.mint)}` : latestBlock === null ? " (none yet)" : ""}
              </button>
            </div>
            <label className="check">
              <input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} />
              Create devnet receipt (memo on Solana devnet, 3 per hour per IP)
            </label>
          </div>
          <p className="hint">Decisions use live data, so a token Mallory blocked earlier can answer differently now.</p>
        </form>

        <div>
          {busy && (
            <div className="card loading pad-lg" role="status">
              <strong>Gathering live evidence…</strong>
              <div className="progress">
                <span />
              </div>
              <ul className="steps-live">
                <li>
                  <span className="src-tag">Jupiter</span> buy quote and sell-back quote (mainnet, no taker)
                </li>
                <li>
                  <span className="src-tag">CoinGecko</span> price, pools, token info
                </li>
                <li>
                  <span className="src-tag">Solana RPC</span> mint account and Token-2022 extensions
                </li>
                <li>
                  <span className="src-tag">Policy</span> 19 deterministic rules → decision{receipt ? " → devnet memo" : ""}
                </li>
              </ul>
            </div>
          )}
          {error && !busy && (
            <div className="error" role="alert">
              <strong>No decision.</strong> {error}
            </div>
          )}
          {out && !busy && <DecisionCard r={out.result} cache={out.cache} onVerify={onVerify} />}
          {!out && !busy && !error && (
            <div className="card flat check-empty">
              <p className="muted">
                Pick a preset or enter a mint. The decision, the rule that triggered it, the observed value, the limit, the source endpoint and the data age
                appear here.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
