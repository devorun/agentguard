import { useEffect, useState } from "react";
import { getStatsShared, type Stats, type StatsGroup, type StatsView } from "../api";
import { dateTimeText } from "../format";
import { Attribution } from "./Common";

const SMALL_SAMPLE = 30;
const NAME = { ALLOW: "ALLOW", MANUAL_CONFIRM: "MANUAL_CONFIRM", BLOCK: "BLOCK" } as const;
const GROUP_ORDER = ["ALLOW", "MANUAL_CONFIRM", "BLOCK"] as const;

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

const VIEW_HORIZONS = [6, 24] as const;

function ViewCell({ g }: { g: StatsGroup | undefined }) {
  if (!g) return <span className="faint">—</span>;
  return (
    <span className="view-cell">
      {VIEW_HORIZONS.map((hz) => {
        const h = g.horizons.find((x) => x.horizon_h === hz);
        return (
          <span key={hz} className="mono">
            <span className="faint">{hz} h</span> {pct(h?.collapse_rate ?? null)} <span className="faint">n={h?.measurable ?? 0}</span>
          </span>
        );
      })}
    </span>
  );
}

function StricterViews({ s }: { s: Stats }) {
  if (!s.liquidity_only || !s.excl_no_route_at_decision || !s.by_source) return null;
  const rows: { name: string; what: string; v: StatsView }[] = [
    { name: "Liquidity only", what: "collapsed = liquidity fell ≥ 50 %; no-route and loss ignored", v: s.liquidity_only },
    {
      name: "Excluding no-route-at-decision",
      what: `drops the ${s.excl_no_route_at_decision.excluded_decisions} decisions blocked for "no sell route", whose no-route follow-up would be circular`,
      v: s.excl_no_route_at_decision,
    },
    { name: "New pools only", what: "decisions on CoinGecko new_pools", v: s.by_source.new },
    { name: "Trending pools only", what: "decisions on CoinGecko trending_pools", v: s.by_source.trending },
  ];
  return (
    <div className="stricter">
      <h3>Stricter views</h3>
      <p className="hint" style={{ margin: "4px 0 12px" }}>
        The same follow-ups, re-read with a narrower definition or a subset of decisions, so the headline numbers can be checked against themselves. n = measured
        follow-ups behind each rate.
      </p>
      <div className="table-wrap">
        <table className="stack">
          <thead>
            <tr>
              <th>View</th>
              {GROUP_ORDER.map((d) => (
                <th key={d}>{NAME[d]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td className="wide">
                  <strong>{r.name}</strong>
                  <span className="reason">{r.what}</span>
                </td>
                {GROUP_ORDER.map((d) => (
                  <td key={d} data-label={NAME[d]}>
                    <ViewCell g={r.v.groups.find((g) => g.decision === d)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}


export function EvidenceStats() {
  const [s, setS] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getStatsShared().then(setS, (e: Error) => setError(e.message));
  }, []);

  const minN = s ? Math.min(...s.groups.flatMap((g) => g.horizons.map((h) => h.measurable))) : 0;
  const total = s ? s.groups.reduce((a, g) => a + g.decisions, 0) : 0;

  return (
    <div className="sub" id="evidence-stats" role="region" aria-labelledby="evidence-title">
      <div className="sub-head">
        <div>
          <p className="eyebrow">Follow-ups · GET /evidence/stats</p>
          <h3 id="evidence-title">Did the gate's answers hold up?</h3>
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
          <StricterViews s={s} />
        </>
      )}
      {!s && !error && <p className="muted">Loading evidence…</p>}
      <Attribution />
    </div>
  );
}
