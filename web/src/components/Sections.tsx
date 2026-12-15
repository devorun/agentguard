import { API_BASE, GITHUB_URL, PUBLIC_SITE } from "../api";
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

function Code({ text, label }: { text: string; label: string }) {
  return (
    <div className="code-box">
      <div className="code-head">
        <span>{label}</span>
        <CopyButton text={text} />
      </div>
      <pre className="code">{text}</pre>
    </div>
  );
}

export function ForAgents() {
  return (
    <section className="block" id="agents" aria-labelledby="agents-title">
      <div className="section-head">
        <div>
          <p className="eyebrow">For agents</p>
          <h2 id="agents-title">One tool call before every buy</h2>
          <p className="lede">
            MCP tools <span className="mono">agentguard_check</span> and <span className="mono">agentguard_evidence</span>. Stateless, no auth, read-only; 10 calls per
            minute per IP. BLOCK → "Do not proceed." MANUAL_CONFIRM → "Ask the human before proceeding."
          </p>
        </div>
      </div>
      <div className="agents">
        <div className="card">
          <h3>Claude Code · project .mcp.json</h3>
          <Code label=".mcp.json" text={MCP_JSON} />
          <h3>…or add it from the shell</h3>
          <Code label="claude mcp add command" text={MCP_ADD} />
        </div>
        <div className="card">
          <h3>REST · POST /check</h3>
          <Code label="curl example" text={CURL} />
          <p className="hint">
            Add <span className="mono">"sizes": true</span> for 100 / 1,000 / 10,000 USD round trips, or <span className="mono">"receipt": true</span> for a devnet
            Decision Receipt (3 per hour per IP). The gate works at integration level: an agent that calls Jupiter directly can bypass it.
          </p>
          <Attribution onchain={false} />
        </div>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer>
      <div className="wrap">
        <div className="foot-row">
          <a className="brand" href="#top">
            <img src="/logo.svg" alt="" width="26" height="26" />
            AgentGuard
          </a>
          <span className="mono" style={{ fontSize: 13 }}>
            mainnet read-only · devnet receipts
          </span>
        </div>
        <div className="foot-row">
          <Attribution />
          <span>
            {GITHUB_URL ? (
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
                Source on GitHub
              </a>
            ) : (
              <span className="faint">Source on GitHub: link added when the repository is public</span>
            )}
            {" · "}
            <a href={`${API_BASE}/health`} target="_blank" rel="noopener noreferrer">
              API health
            </a>
          </span>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: 13 }}>
          AgentGuard is a pre-trade policy gate, not investment advice and not a token safety rating. ALLOW means the intent does not violate the policy with current
          data; AgentGuard never executes trades. Built for the CoinGecko × Superteam "Long Tail" hackathon, AI Agents track.
        </p>
      </div>
    </footer>
  );
}
