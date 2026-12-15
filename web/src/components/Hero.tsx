import { useCallback, useEffect, useState } from "react";
import { INSTRUCTION } from "../../../src/mcp/format";
import type { RuleResult } from "../../../src/engine/types";
import { ApiError, COINGECKO_API_URL, DEMO_VIDEO_URL, postCheck, SOL_MINT, type CheckOutcome } from "../api";
import { compactObservedText, RULE_LABEL } from "../format";
import { MEANING } from "./DecisionCard";
import { IconArrow, IconPlay } from "./Icons";
import { Verdict } from "./Common";

// The four rules that answer "can this position get back to USDC, and at what cost?" — shown first on the hero card.
const CORE = ["sell_route", "round_trip_loss", "trade_to_liquidity", "price_deviation"] as const;
const HERO_AMOUNT = 250;

/** Real POST /api/check for SOL $250 on page load: the answer the visitor sees is the live gate's, not a mock. */
function LiveCard() {
  const [out, setOut] = useState<CheckOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    setOut(null);
    postCheck(SOL_MINT, HERO_AMOUNT, false).then(setOut, (e) => setError(e instanceof ApiError ? e.message : "Unexpected error. No decision was made."));
  }, []);
  useEffect(load, [load]);

  const r = out?.result;
  const byId = new Map<string, RuleResult>((r?.rules ?? []).map((x) => [x.id, x]));
  const hits = r ? r.rules.filter((x) => x.result !== "ALLOW").length : 0;
  return (
    <div className="hero-card card" aria-live="polite" aria-busy={!r && !error}>
      <div className="hc-top">
        <span className="live-pill">
          <span className="live-dot" aria-hidden="true" />
          Live · POST /api/check
        </span>
        <span className="mono faint hc-time">{r ? `${r.evaluatedAt.slice(11, 19)} UTC${out?.cache ? ` · cache ${out.cache}` : ""}` : " "}</span>
      </div>
      <div className="hc-intent">
        <span className="faint">Intent</span>
        <span className="mono">buy ${HERO_AMOUNT} · USDC → SOL</span>
      </div>

      {error ? (
        <div className="hc-error" role="alert">
          <p>
            <strong>No decision.</strong> {error}
          </p>
          <button type="button" className="btn small" onClick={load}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="hc-verdict">
            {r ? <span className={`big-verdict ${r.decision}`}>{r.decision}</span> : <span className="skeleton hc-sk-verdict" />}
            <div className="hc-instr">
              {r ? (
                <>
                  <strong>{INSTRUCTION[r.decision]}</strong>
                  <span>{MEANING[r.decision]}</span>
                </>
              ) : (
                <>
                  <span className="skeleton" style={{ height: 14, width: "70%" }} />
                  <span className="skeleton" style={{ height: 12, width: "90%", marginTop: 8 }} />
                  <span className="sr-only">Gathering live evidence…</span>
                </>
              )}
            </div>
          </div>
          <ul className="hc-rules">
            {CORE.map((id) => {
              const x = byId.get(id);
              return (
                <li key={id}>
                  <span className="hc-rule">{RULE_LABEL[id]}</span>
                  {x ? (
                    <>
                      <span className="mono hc-obs">{compactObservedText(x)}</span>
                      <Verdict v={x.result} />
                    </>
                  ) : (
                    <span className="skeleton hc-sk-row" />
                  )}
                </li>
              );
            })}
          </ul>
          <div className="hc-foot">
            <span className="mono faint">{r ? `${hits} of ${r.rules.length} rules triggered · policy ${r.policy_version}` : "Gathering live evidence…"}</span>
            <a href={COINGECKO_API_URL} target="_blank" rel="noopener noreferrer">
              Data by Coingecko API
            </a>
          </div>
        </>
      )}
    </div>
  );
}

export function Hero() {
  return (
    <header className="hero" id="top">
      <div className="hero-copy">
        <p className="eyebrow">Pre-trade gate for Solana AI agents</p>
        <h1>
          Your agent can't buy what it <em>can't&nbsp;sell.</em>
        </h1>
        <p className="lede">
          Before an AI agent buys a token with USDC, AgentGuard checks the live exit route, liquidity, price and token authorities and answers{" "}
          <span className="t-allow">ALLOW</span>, <span className="t-block">BLOCK</span> or <span className="t-mc">MANUAL_CONFIRM</span> with deterministic,
          fail-closed rules.
        </p>
        <div className="hero-cta">
          <a className="btn primary lg" href="#check">
            Try it live <IconArrow />
          </a>
          <a className="btn lg" href={DEMO_VIDEO_URL} target="_blank" rel="noopener noreferrer">
            <IconPlay /> Watch demo <span className="faint mono">2:51</span>
          </a>
        </div>
      </div>
      <div className="hero-side">
        <LiveCard />
        <ul className="hero-badges" aria-label="Facts">
          <li className="chip mainnet">Solana mainnet · read-only</li>
          <li className="chip devnet">Devnet receipts</li>
          <li className="chip">MCP ready</li>
          <li className="chip">
            <a href={COINGECKO_API_URL} target="_blank" rel="noopener noreferrer">
              Data by Coingecko API
            </a>
          </li>
        </ul>
      </div>
    </header>
  );
}
