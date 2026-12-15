import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { API_BASE, DEMO_VIDEO_URL, getHealth, GITHUB_URL, PUBLIC_SITE, type Health } from "../api";
import { IconIntent, IconPolicy, IconReceipt, IconSources } from "./Icons";
import { Attribution, CopyButton, NetworkBadges } from "./Common";

const STEPS = [
  { icon: <IconIntent />, t: "Intent", d: "An agent wants to buy a token with USDC: mint + amount, over MCP or plain REST.", tags: ["MCP", "REST"] },
  {
    icon: <IconSources />,
    t: "Live evidence",
    d: "Buy and sell-back quotes, price, pools, token info and the mint account. Mainnet, read-only, nothing signed.",
    tags: ["CoinGecko", "Jupiter", "Solana RPC"],
  },
  {
    icon: <IconPolicy />,
    t: "Deterministic policy",
    d: "19 fixed rules: exit route, round-trip loss, liquidity share, price deviation, authorities, Token-2022, data age. No LLM, no score.",
    tags: ["fail-closed"],
  },
  {
    icon: <IconReceipt />,
    t: "Decision + receipt",
    d: "ALLOW, BLOCK or MANUAL_CONFIRM with the rule, value, limit, source and age. Optional SHA-256 receipt in a devnet memo.",
    tags: ["devnet memo"],
  },
];

export function HowItWorks() {
  return (
    <section className="block" id="how" aria-labelledby="how-title">
      <div className="section-head reveal">
        <div>
          <p className="eyebrow">How it works</p>
          <h2 id="how-title">Fail-closed by design.</h2>
          <p className="lede">Missing, stale or unknown evidence is never ALLOW. Quotes are estimated instant exit costs, not execution guarantees.</p>
        </div>
        <NetworkBadges />
      </div>
      <ol className="flow">
        {STEPS.map((s, i) => (
          <li className={`flow-step reveal d${i}`} key={s.t}>
            <div className="flow-node">
              <span className="flow-icon">{s.icon}</span>
            </div>
            <span className="flow-num mono">Step 0{i + 1}</span>
            <h3>{s.t}</h3>
            <p>{s.d}</p>
            <div className="flow-tags">
              {s.tags.map((t) => (
                <span key={t} className="src-tag">
                  {t}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const MCP_JSON = `{
  "mcpServers": {
    "agentguard": {
      "type": "http",
      "url": "${PUBLIC_SITE}/mcp"
    }
  }
}`;
const MCP_ADD = `claude mcp add --transport http agentguard ${PUBLIC_SITE}/mcp`;
const CURL = `curl -s -X POST ${PUBLIC_SITE}/api/check \\
  -H "content-type: application/json" \\
  -d '{"mint":"So11111111111111111111111111111111111111112","amountUsd":250}'`;

const TABS = [
  { id: "json", label: "Claude Code · .mcp.json", file: ".mcp.json (project root)", text: MCP_JSON },
  { id: "add", label: "claude mcp add", file: "shell", text: MCP_ADD },
  { id: "curl", label: "curl · REST", file: "shell · POST /check", text: CURL },
] as const;

function CodeTabs() {
  const [i, setI] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const t = TABS[i]!;
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + TABS.length) % TABS.length;
    setI(n);
    refs.current[n]?.focus();
  };
  return (
    <div className="code-box tabs-box">
      <div className="code-head">
        <div className="tabs" role="tablist" aria-label="Integration snippets" onKeyDown={key}>
          {TABS.map((x, n) => (
            <button
              key={x.id}
              ref={(el) => {
                refs.current[n] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${x.id}`}
              aria-selected={n === i}
              aria-controls={`panel-${x.id}`}
              tabIndex={n === i ? 0 : -1}
              className="tab"
              onClick={() => setI(n)}
            >
              {x.label}
            </button>
          ))}
        </div>
        <CopyButton text={t.text} />
      </div>
      <div className="code-file mono">{t.file}</div>
      <pre className="code" role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} tabIndex={0}>
        {t.text}
      </pre>
    </div>
  );
}

export function ForAgents() {
  return (
    <section className="block" id="agents" aria-labelledby="agents-title">
      <div className="agents">
        <div className="agents-copy reveal">
          <p className="eyebrow">For agents</p>
          <h2 id="agents-title">One tool call before every buy.</h2>
          <p className="lede">
            Two MCP tools, <span className="mono">agentguard_check</span> and <span className="mono">agentguard_evidence</span>, or one REST call. Stateless, no auth,
            read-only; 10 calls per minute per IP.
          </p>
          <ul className="agent-rules">
            <li>
              <span className="verdict BLOCK">BLOCK</span> "Do not proceed."
            </li>
            <li>
              <span className="verdict MANUAL_CONFIRM">MANUAL_CONFIRM</span> "Ask the human before proceeding."
            </li>
            <li>
              <span className="verdict ALLOW">ALLOW</span> "May proceed; no trade was executed by AgentGuard."
            </li>
          </ul>
          <p className="hint">
            Add <span className="mono">"sizes": true</span> for 100 / 1,000 / 10,000 USD round trips, or <span className="mono">"receipt": true</span> for a devnet
            Decision Receipt (3 per hour per IP). The gate works at integration level: an agent that calls Jupiter directly can bypass it.
          </p>
        </div>
        <div className="reveal d1">
          <CodeTabs />
          <Attribution onchain={false} />
        </div>
      </div>
    </section>
  );
}

const FAQ = [
  {
    q: "Is ALLOW a safety guarantee?",
    a: "No. ALLOW means the intent does not violate the policy with the evidence available right now. It is not a token safety rating and not a prediction: a token can still lose value or liquidity after an ALLOW.",
  },
  {
    q: "Does AgentGuard trade?",
    a: "No. It never signs, swaps or holds funds. Mainnet is only read (quotes without a taker, CoinGecko onchain data, the RPC mint account). The only transactions it writes are Decision Receipt memos on Solana devnet. Mallory, the test agent, never trades either: ALLOW means it would proceed.",
  },
  {
    q: "Where does the data come from?",
    a: "CoinGecko API (onchain price, pools and token info; GeckoTerminal onchain data), Jupiter buy and sell-back quotes, and the Solana mainnet RPC mint account for authorities and Token-2022 extensions. Every rule shows its source endpoint and data age.",
  },
  {
    q: "What does a receipt prove?",
    a: "A PASS proves the decision report was not changed after it was sealed: its canonical JSON hashes to the value that AgentGuard's receipt key wrote to a devnet memo. It does not prove the market data was true.",
  },
  {
    q: "What are the limits?",
    a: "Quotes are estimated instant exit costs, not execution guarantees. The gate only protects agents that call it; an agent that calls Jupiter directly can bypass it. The evidence is early and small-sample (see n next to every rate), so it is early evidence, not proof. Rate limit: 10 checks per minute per IP, shared with MCP.",
  },
];

export function Faq() {
  return (
    <section className="block" id="faq" aria-labelledby="faq-title">
      <div className="faq">
        <div className="reveal">
          <p className="eyebrow">FAQ</p>
          <h2 id="faq-title">Straight answers.</h2>
          <p className="lede">What AgentGuard claims, and what it does not.</p>
        </div>
        <div className="faq-list reveal d1">
          {FAQ.map((x) => (
            <details key={x.q} className="faq-item">
              <summary>{x.q}</summary>
              <p>{x.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function HealthLine() {
  const [h, setH] = useState<Health | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    getHealth().then(setH, () => setDown(true));
  }, []);
  return (
    <span className="mono foot-health" aria-live="polite">
      <span className={`dot ${down ? "down" : h ? "up" : ""}`} aria-hidden="true" />
      {down ? "API unreachable" : h ? `API online · engine ${h.engine_version} · policy ${h.policy_version}` : "connecting…"}
    </span>
  );
}

export function Footer() {
  return (
    <footer>
      <div className="wrap">
        <div className="foot-grid">
          <div className="foot-brand">
            <a className="brand" href="#top">
              <img src="/logo.svg" alt="" width="30" height="30" />
              AgentGuard
            </a>
            <p className="muted">Deterministic, fail-closed pre-trade gate for Solana AI agents.</p>
            <HealthLine />
          </div>
          <nav className="foot-col" aria-label="Site sections">
            <h4>Site</h4>
            <a href="#how">How it works</a>
            <a href="#check">Live check</a>
            <a href="#agents">For agents</a>
            <a href="#evidence">Evidence</a>
            <a href="#verify">Verify a receipt</a>
            <a href="#faq">FAQ</a>
          </nav>
          <nav className="foot-col" aria-label="Project links">
            <h4>Project</h4>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              Source on GitHub
            </a>
            <a href={DEMO_VIDEO_URL} target="_blank" rel="noopener noreferrer">
              Demo video (2:51)
            </a>
            <a href="#agents">MCP setup</a>
            <a href={`${API_BASE}/health`} target="_blank" rel="noopener noreferrer">
              API health
            </a>
          </nav>
        </div>
        <div className="foot-bottom">
          <Attribution />
          <span className="faint">MIT licence · Built for the CoinGecko × Superteam Long Tail hackathon</span>
        </div>
        <p className="faint foot-disclaimer">
          AgentGuard is a pre-trade policy gate, not investment advice and not a token safety rating. ALLOW means the intent does not violate the policy with current
          data; AgentGuard never executes trades.
        </p>
      </div>
    </footer>
  );
}
