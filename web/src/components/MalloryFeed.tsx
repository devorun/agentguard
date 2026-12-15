import { useEffect, useState } from "react";
import { API_BASE, getRecent, mainnetAddressUrl, type RecentRow } from "../api";
import { agoText, dateTimeText, RULE_LABEL, shortMint } from "../format";
import { Attribution, Verdict } from "./Common";

const REFRESH_MS = 60_000;

export function MalloryFeed({ onVerify }: { onVerify: (id: string) => void }) {
  const [rows, setRows] = useState<RecentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = () =>
      getRecent(12).then(
        (r) => {
          if (!alive) return;
          setRows(r);
          setError(null);
          setAt(Date.now());
        },
        (e: Error) => alive && setError(e.message),
      );
    void load();
    const t = setInterval(load, REFRESH_MS);
    const s = setInterval(() => tick((n) => n + 1), 15_000);
    return () => {
      alive = false;
      clearInterval(t);
      clearInterval(s);
    };
  }, []);

  return (
    <div className="sub" id="mallory" role="region" aria-labelledby="mallory-title">
      <div className="sub-head">
        <div>
          <p className="eyebrow">Autonomous test agent · GET /evidence/recent</p>
          <h3 id="mallory-title">Mallory runs on her own</h3>
          <p className="lede">
            Every :00 UTC a scheduled agent picks 3 new and 2 trending Solana pools, asks AgentGuard about a $250 buy and obeys the answer. Every :30 it re-measures
            older decisions. Mallory never trades: ALLOW means it <em>would</em> proceed.
          </p>
        </div>
        <span className="chip" aria-live="polite">
          <span className="live-dot" aria-hidden="true" />
          {at ? `updated ${agoText(new Date(at).toISOString())} · refreshes every 60 s` : "loading…"}
        </span>
      </div>
      {error && (
        <div className="error" role="alert">
          <strong>Feed unavailable.</strong> {error}
        </div>
      )}
      <div className="table-wrap feed">
        <table className="stack">
          <thead>
            <tr>
              <th>Time</th>
              <th>Token (mainnet)</th>
              <th>Source</th>
              <th>Decision</th>
              <th>Triggered rules</th>
              <th>Agent action</th>
              <th>Receipt</th>
            </tr>
          </thead>
          <tbody>
            {rows === null && !error && (
              <tr>
                <td colSpan={7} className="muted">
                  Loading Mallory's latest decisions…
                </td>
              </tr>
            )}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  No decisions yet.
                </td>
              </tr>
            )}
            {rows?.map((r) => {
              const id = r.id === undefined || r.id === null ? null : String(r.id);
              return (
                <tr key={`${r.created_at}-${r.mint}`}>
                  <td data-label="Time" className="mono" title={r.created_at}>
                    {dateTimeText(r.created_at)}
                  </td>
                  <td data-label="Token" className="mono">
                    <a href={mainnetAddressUrl(r.mint)} target="_blank" rel="noopener noreferrer" title={r.mint}>
                      {shortMint(r.mint)}
                    </a>
                  </td>
                  <td data-label="Source">
                    <span className="src-tag">{r.source}</span>
                  </td>
                  <td data-label="Decision">
                    <Verdict v={r.decision} />
                  </td>
                  <td data-label="Triggered rules" className="muted wide" style={{ fontSize: 12.5, maxWidth: 380 }}>
                    {r.triggered_rules.length === 0
                      ? "none"
                      : r.triggered_rules.map((t, i) => (
                          <span key={t.id}>
                            {i > 0 && ", "}
                            <span className={t.result === "BLOCK" ? "rule-block" : undefined}>{RULE_LABEL[t.id] ?? t.id}</span>
                          </span>
                        ))}
                  </td>
                  <td data-label="Agent action">
                    <span className={`action ${r.action}`}>{r.action_text}</span>
                  </td>
                  <td data-label="Receipt">
                    {id && r.memo_status !== null ? (
                      <span className="badges" style={{ flexWrap: "nowrap" }}>
                        <a className="mono" href={`${API_BASE}/evidence/receipt/${id}`} target="_blank" rel="noopener noreferrer" title={`memo ${r.memo_status ?? ""}`}>
                          #{id}
                        </a>
                        <button type="button" className="btn small" onClick={() => onVerify(id)}>
                          Verify
                        </button>
                      </span>
                    ) : (
                      <span className="faint" title={id ? "decided before Decision Receipts existed" : undefined}>
                        —
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 10 }}>
        Agent actions: <span className="action proceed">would proceed (no trade executed)</span> · <span className="action awaiting_human">awaiting human</span> ·{" "}
        <span className="action aborted">aborted</span>. Rules in <span className="rule-block">red</span> returned BLOCK, the others MANUAL_CONFIRM. Decisions are not safety
        ratings.
      </p>
      <Attribution />
    </div>
  );
}
