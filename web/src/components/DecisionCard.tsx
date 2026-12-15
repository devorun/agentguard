import { useState } from "react";
import { INSTRUCTION } from "../../../src/mcp/format";
import type { CheckResult } from "../api";
import { mainnetAddressUrl } from "../api";
import { ageText, endpointText, observedText, RULE_LABEL, shortMint } from "../format";
import { Attribution, NetworkBadges, Verdict } from "./Common";

export const MEANING = {
  ALLOW: "The intent does not violate the policy with current data. This is not a safety rating, and no trade was executed.",
  MANUAL_CONFIRM: "Evidence is borderline, missing or stale. AgentGuard does not confuse missing evidence with safe evidence: a human decides.",
  BLOCK: "At least one rule blocks this intent. The agent stops here.",
} as const;

const ORDER = { BLOCK: 0, MANUAL_CONFIRM: 1, ALLOW: 2 } as const;

export function DecisionCard({ r, cache, onVerify }: { r: CheckResult; cache: string | null; onVerify: (id: string) => void }) {
  const mint = r.intent.mint;
  const rules = [...r.rules].sort((a, b) => ORDER[a.result] - ORDER[b.result]);
  const hits = rules.filter((x) => x.result !== "ALLOW").length;
  const [showAll, setShowAll] = useState(hits === 0);
  const shown = showAll ? rules : rules.filter((x) => x.result !== "ALLOW");
  const reference = r.sources.find((s) => s.role === "price")?.reference ?? "unknown";
  const rx = r.receipt;
  return (
    <article className={`card decision pad-lg d-${r.decision}`} aria-live="polite" aria-label={`Decision ${r.decision}`}>
      <div className="decision-head">
        <span className={`big-verdict ${r.decision}`}>{r.decision}</span>
        <div>
          <div className="instruction">{INSTRUCTION[r.decision]}</div>
          <div className="meaning">{MEANING[r.decision]}</div>
        </div>
      </div>

      <dl className="kv">
        <div>
          <dt>Intent</dt>
          <dd>
            buy ${r.intent.amountUsd} · USDC →{" "}
            <a href={mainnetAddressUrl(mint)} target="_blank" rel="noopener noreferrer" title={mint}>
              {shortMint(mint)}
            </a>
          </dd>
        </div>
        <div>
          <dt>Reference price</dt>
          <dd>{reference}</dd>
        </div>
        <div>
          <dt>Rules triggered</dt>
          <dd>
            {hits} of {r.rules.length}
          </dd>
        </div>
        <div>
          <dt>Evaluated</dt>
          <dd>
            {r.evaluatedAt.slice(11, 19)} UTC{cache ? ` · cache ${cache}` : ""}
          </dd>
        </div>
        <div>
          <dt>Policy · engine</dt>
          <dd>
            {r.policy_version} · {r.engine_version}
          </dd>
        </div>
      </dl>

      <div className="toggle-row">
        <h3>Rules</h3>
        <NetworkBadges />
      </div>
      <div className="table-wrap">
        <table className="stack">
          <thead>
            <tr>
              <th>Rule</th>
              <th>Result</th>
              <th>Observed (derived)</th>
              <th>Limit</th>
              <th>Source endpoint</th>
              <th>Data age</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.id} className={x.result !== "ALLOW" ? `hit hit-${x.result}` : undefined}>
                <td data-label="Rule" className="wide">
                  {RULE_LABEL[x.id] ?? x.id}
                  <span className="reason">{x.reason}</span>
                </td>
                <td data-label="Result">
                  <Verdict v={x.result} />
                </td>
                <td data-label="Observed" className="mono num">{observedText(x)}</td>
                <td data-label="Limit" className="muted" style={{ fontSize: 12.5 }}>
                  {x.limit}
                </td>
                <td data-label="Source endpoint" className="wide">
                  <span className="endpoint">{endpointText(x.sourceEndpoint, mint)}</span>
                </td>
                <td data-label="Data age" className="mono num nowrap">{ageText(x.ageSeconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hits > 0 && (
        <div>
          <button type="button" className="btn small ghost" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Hide passing rules" : `Show the ${rules.length - hits} passing rules`}
          </button>
        </div>
      )}

      {rx && (
        <div className="receipt">
          <div className="toggle-row">
            <strong>Decision Receipt · {rx.status}</strong>
            <span className="chip devnet">devnet receipt</span>
          </div>
          {rx.receipt_hash && (
            <div className="mono muted" style={{ overflowWrap: "anywhere" }}>
              sha256 {rx.receipt_hash}
            </div>
          )}
          {rx.reason && <div className="muted">{rx.reason}</div>}
          <div className="badges">
            {rx.explorer && (
              <a className="btn small" href={rx.explorer} target="_blank" rel="noopener noreferrer">
                Memo on devnet explorer ↗
              </a>
            )}
            {rx.id && (
              <button type="button" className="btn small primary" onClick={() => onVerify(rx.id!)}>
                Verify {rx.id}
              </button>
            )}
          </div>
          <div className="faint" style={{ fontSize: 13 }}>
            {rx.note}
          </div>
        </div>
      )}

      <p className="hint">{r.disclaimer}</p>
      <Attribution />
    </article>
  );
}
