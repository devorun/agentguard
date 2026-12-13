import { useEffect, useState } from "react";
import { getStats, type Stats, type StatsGroup } from "../api";
import { dateTimeText } from "../format";
import { Attribution } from "./Common";

const SMALL_SAMPLE = 30;
const NAME = { ALLOW: "ALLOW", MANUAL_CONFIRM: "MANUAL_CONFIRM", BLOCK: "BLOCK" } as const;

const pct = (r: number | null) => (r === null ? "—" : `${Math.round(r * 1000) / 10} %`);

function Group({ g }: { g: StatsGroup }) {
  return (
    <article className={`card group ${g.decision}`} aria-label={`${g.decision} group`}>
      <span className={`verdict ${g.decision}`}>{NAME[g.decision]}</span>
      <div className="group-count">{g.decisions}</div>
      <div className="muted" style={{ fontSize: 13 }}>
        decisions · {g.followed_up} followed up
      </div>
      <ul className="horizons">
        {g.horizons.map((h) => (
          <li key={h.horizon_h}>
            <span className="mono">{h.horizon_h} h</span>
            <span className="bar" aria-hidden="true">
              <span style={{ width: `${(h.collapse_rate ?? 0) * 100}%` }} />
            </span>
            <span className="mono" style={{ fontSize: 12.5 }}>
              {pct(h.collapse_rate)} <span className="faint">n={h.measurable}</span>
              {h.unavailable > 0 && <span className="faint"> · {h.unavailable} unavail.</span>}
            </span>
          </li>
        ))}
      </ul>
    </article>
  );
}

export function EvidenceStats() {
  const [s, setS] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getStats().then(setS, (e: Error) => setError(e.message));
  }, []);

  const minN = s ? Math.min(...s.groups.flatMap((g) => g.horizons.map((h) => h.measurable))) : 0;
  const total = s ? s.groups.reduce((a, g) => a + g.decisions, 0) : 0;

  return (
    <section className="block" id="evidence" aria-labelledby="evidence-title">
      <div className="section-head">
        <div>
          <p className="eyebrow">Evidence · GET /evidence/stats</p>
          <h2 id="evidence-title">Did the gate's answers hold up?</h2>
          <p className="lede">
            Mallory re-measures each decision 6, 24 and 48 hours later. Collapse rates are shown per decision group, side by side — no single-group claims.
          </p>
        </div>
      </div>
      {error && (
        <div className="error" role="alert">
          <strong>Stats unavailable.</strong> {error}
        </div>
      )}
      {s && (
        <>
          <div className="groups">
            {s.groups.map((g) => (
              <Group key={g.decision} g={g} />
            ))}
          </div>
          <div style={{ display: "grid", gap: 12, marginTop: 16 }}>
            {minN < SMALL_SAMPLE && (
              <p className="note" style={{ margin: 0 }}>
                <strong>Early data, small sample.</strong> {total} decisions since {s.first_decision_at ? dateTimeText(s.first_decision_at) : "—"}; n is the number of
                measured follow-ups behind each rate. Rates with n below {SMALL_SAMPLE} are not conclusive, and "—" means nothing has been measured yet.
              </p>
            )}
            <p className="hint">
              <strong>Collapsed</strong> = {s.method.collapsed}. Rate = {s.method.collapse_rate}.
            </p>
          </div>
        </>
      )}
      {!s && !error && <p className="muted">Loading evidence…</p>}
      <Attribution />
    </section>
  );
}
