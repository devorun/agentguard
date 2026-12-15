// Product-site sections around the live tools: top menu, live metric strip, the problem cards.
// Every number here is read from the live API (/evidence/stats, /evidence/recent); nothing is hard-coded.
import { useEffect, useState, type ReactNode } from "react";
import { DEMO_VIDEO_URL, getRecentShared, getStatsShared, GITHUB_URL, mainnetAddressUrl, type RecentRow, type Stats, type StatsGroup } from "../api";
import { dateTimeText, RULE_LABEL, shortMint } from "../format";
import { Attribution, Verdict } from "./Common";
import { IconGitHub, IconKey, IconLiquidity, IconNoRoute, IconPlay } from "./Icons";

const LINKS = [
  ["#how", "How it works"],
  ["#check", "Live check"],
  ["#agents", "For agents"],
  ["#evidence", "Evidence"],
  ["#verify", "Verify"],
  ["#faq", "FAQ"],
] as const;

export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <nav className={`nav${scrolled ? " scrolled" : ""}`} aria-label="Main">
      <div className="wrap">
        <a className="brand" href="#top">
          <img src="/logo.svg" alt="" width="30" height="30" />
          AgentGuard
        </a>
        <div className="nav-links">
          {LINKS.map(([href, t]) => (
            <a key={href} href={href}>
              {t}
            </a>
          ))}
        </div>
        <div className="nav-actions">
          <a className="btn ghost hide-sm" href={DEMO_VIDEO_URL} target="_blank" rel="noopener noreferrer">
            <IconPlay /> Watch demo <span className="faint mono">2:51</span>
          </a>
          <a className="btn ghost nav-icon" href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="Source on GitHub">
            <IconGitHub />
          </a>
          <a className="btn primary" href="#check">
            Try it live
          </a>
        </div>
      </div>
    </nav>
  );
}

const pct = (r: number | null | undefined) => (r === null || r === undefined ? "—" : `${Math.round(r * 1000) / 10}%`);
const h6 = (g: StatsGroup | undefined) => g?.horizons.find((h) => h.horizon_h === 6);

function Metric({ label, value, sub }: { label: ReactNode; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="metric">
      <div className="metric-label">{label}</div>
      <div className="metric-value num">{value}</div>
      <div className="metric-sub">{sub}</div>
    </div>
  );
}

/** Live numbers from GET /evidence/stats (Mallory's own decisions and their follow-ups). */
export function MetricStrip() {
  const [s, setS] = useState<Stats | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    getStatsShared().then(setS, () => setError(true));
  }, []);
  const total = s?.groups.reduce((a, g) => a + g.decisions, 0);
  const block = s?.groups.find((g) => g.decision === "BLOCK");
  const allow = s?.groups.find((g) => g.decision === "ALLOW");
  const newBlock = h6(s?.by_source?.new.groups.find((g) => g.decision === "BLOCK"));
  const allow6 = h6(allow);
  const newAllow = s?.by_source?.new.groups.find((g) => g.decision === "ALLOW")?.decisions;
  const sk = <span className="skeleton metric-sk" />;
  return (
    <section className="metrics-band reveal" aria-label="Live evidence numbers">
      <div className="metrics-head">
        <span className="live-pill">
          <span className="live-dot" aria-hidden="true" />
          Live · GET /api/evidence/stats
        </span>
        <span className="faint">
          {error ? "Stats unavailable right now." : s?.first_decision_at ? `Mallory's decisions since ${dateTimeText(s.first_decision_at)} · early evidence, not proof` : " "}
        </span>
      </div>
      <div className="metrics">
        <Metric label="Decisions logged" value={s ? total : sk} sub="USDC → token buys, $250 each, by Mallory" />
        <Metric label="BLOCK decisions" value={s ? block?.decisions ?? 0 : sk} sub={s && total ? `${pct((block?.decisions ?? 0) / total)} of all decisions` : " "} />
        <Metric
          label={
            <>
              New pools · <span className="t-block">BLOCK</span>
            </>
          }
          value={s ? pct(newBlock?.collapse_rate) : sk}
          sub={s ? `collapsed within 6 h · n=${newBlock?.measurable ?? 0}` : " "}
        />
        <Metric
          label={
            <>
              All pools · <span className="t-allow">ALLOW</span>
            </>
          }
          value={s ? pct(allow6?.collapse_rate) : sk}
          sub={
            s
              ? `collapsed within 6 h · n=${allow6?.measurable ?? 0}${newAllow === 0 && (allow?.decisions ?? 0) > 0 ? " · every ALLOW was a trending pool" : ""}`
              : " "
          }
        />
      </div>
      <div className="metrics-foot">
        <span className="faint">
          Collapsed = liquidity fell ≥ 50%, no sell route, or round-trip loss &gt; 50% at follow-up. Small samples; groups compared side by side.{" "}
          <a href="#evidence">Full evidence ↓</a>
        </span>
        <Attribution onchain={false} />
      </div>
    </section>
  );
}

interface Problem {
  icon: ReactNode;
  tag: string;
  title: string;
  body: string;
  rules: readonly string[];
}
const PROBLEMS: Problem[] = [
  {
    icon: <IconNoRoute />,
    tag: "Exit",
    title: "No sell route",
    body: "Jupiter quotes the buy, but there is no route from the token back to USDC. The agent would be left holding a position it cannot leave.",
    rules: ["sell_route"],
  },
  {
    icon: <IconLiquidity />,
    tag: "Liquidity",
    title: "Fake liquidity",
    body: "The pool reports a deep reserve, yet a real buy-and-sell-back round trip loses far more than that reserve suggests, or the trade is too big for the pool.",
    rules: ["round_trip_loss", "trade_to_liquidity"],
  },
  {
    icon: <IconKey />,
    tag: "Control",
    title: "Dangerous authorities",
    body: "A live freeze or mint authority, or a Token-2022 extension such as a transfer hook, permanent delegate or transfer fee, lets someone else change the rules after you buy.",
    rules: ["freeze_authority", "mint_authority", "t22_transfer_hook", "t22_permanent_delegate", "t22_non_transferable", "t22_transfer_fee", "t22_unknown_extension"],
  },
];

/** Latest Mallory decision in which one of the card's rules fired (BLOCK preferred over MANUAL_CONFIRM). */
function example(rows: RecentRow[], rules: readonly string[]): { row: RecentRow; rule: string; result: string } | null {
  for (const want of ["BLOCK", "MANUAL_CONFIRM"]) {
    for (const row of rows) {
      const t = row.triggered_rules.find((x) => rules.includes(x.id) && x.result === want);
      if (t) return { row, rule: t.id, result: t.result };
    }
  }
  return null;
}

export function ProblemSection({ onVerify }: { onVerify: (id: string) => void }) {
  const [rows, setRows] = useState<RecentRow[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    getRecentShared().then(setRows, () => setError(true));
  }, []);
  return (
    <section className="block" id="problem" aria-labelledby="problem-title">
      <div className="section-head reveal">
        <div>
          <p className="eyebrow">The problem</p>
          <h2 id="problem-title">A quote is not an exit.</h2>
          <p className="lede">
            A buy quote only proves the agent can get in. AgentGuard asks what agents skip: can this position get back to USDC, at what cost, and who else controls the
            token?
          </p>
        </div>
      </div>
      <div className="problems">
        {PROBLEMS.map((p, i) => {
          const ex = rows ? example(rows, p.rules) : null;
          const id = ex?.row.id === undefined || ex?.row.id === null ? null : String(ex.row.id);
          return (
            <article className={`card problem reveal d${i + 1}`} key={p.title}>
              <div className="problem-icon">{p.icon}</div>
              <p className="problem-tag mono">{p.tag}</p>
              <h3>{p.title}</h3>
              <p className="problem-body">{p.body}</p>
              <div className="problem-ex">
                <div className="faint problem-ex-label">Live example from Mallory</div>
                {rows === null && !error && <span className="skeleton" style={{ height: 14, width: "80%" }} />}
                {error && <span className="faint">Feed unavailable right now.</span>}
                {rows && !ex && <span className="faint">No hit in Mallory's last {rows.length} decisions.</span>}
                {ex && (
                  <>
                    <div className="problem-ex-row">
                      <Verdict v={ex.result as "BLOCK" | "MANUAL_CONFIRM"} />
                      <span className="mono">
                        #{id} ·{" "}
                        <a href={mainnetAddressUrl(ex.row.mint)} target="_blank" rel="noopener noreferrer" title={ex.row.mint}>
                          {shortMint(ex.row.mint)}
                        </a>
                      </span>
                    </div>
                    <div className="faint mono problem-ex-meta">
                      {RULE_LABEL[ex.rule] ?? ex.rule} · {dateTimeText(ex.row.created_at)} · {ex.row.source}
                    </div>
                    {id && ex.row.memo_status !== null && ex.row.memo_status !== undefined && (
                      <button type="button" className="btn small" onClick={() => onVerify(id)}>
                        Verify receipt #{id}
                      </button>
                    )}
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <Attribution onchain={false} />
    </section>
  );
}
