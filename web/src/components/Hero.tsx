import { useEffect, useState } from "react";
import { getHealth, type Health } from "../api";
import { NetworkBadges } from "./Common";

export function Hero() {
  const [health, setHealth] = useState<Health | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    getHealth().then(setHealth, () => setDown(true));
  }, []);
  return (
    <header className="hero">
      <div>
        <p className="eyebrow">Pre-trade gate for Solana AI agents</p>
        <h1>
          Your agent can't buy what it <em>can't sell.</em>
        </h1>
        <p className="lede">
          Before an AI agent buys a token with USDC, AgentGuard checks the live exit route, liquidity, price and token authorities with deterministic rules and
          answers <strong>ALLOW</strong>, <strong>BLOCK</strong> or <strong>MANUAL_CONFIRM</strong>. Missing evidence is never treated as safe evidence.
        </p>
        <div className="hero-cta">
          <a className="btn primary" href="#check">
            Run a live check
          </a>
          <a className="btn" href="#verify">
            Verify a receipt
          </a>
        </div>
        <div className="badges" style={{ marginTop: 22 }}>
          <NetworkBadges />
          <span className="chip" aria-live="polite">
            {down ? "API unreachable" : health ? `engine ${health.engine_version} · policy ${health.policy_version}` : "connecting…"}
          </span>
        </div>
      </div>
      <img className="hero-mark" src="/logo.svg" alt="AgentGuard pixel AG logo" width="300" height="300" />
    </header>
  );
}
