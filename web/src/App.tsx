import { useState } from "react";
import { CheckPanel } from "./components/CheckPanel";
import { EvidenceStats } from "./components/EvidenceStats";
import { Hero } from "./components/Hero";
import { MalloryFeed } from "./components/MalloryFeed";

export function App() {
  const [, setVerifyId] = useState<string | null>(null);
  const verify = (id: string) => {
    setVerifyId(id);
    document.getElementById("verify")?.scrollIntoView();
  };
  return (
    <>
      <nav className="nav" aria-label="Main">
        <div className="wrap">
          <a className="brand" href="#top">
            <img src="/logo.svg" alt="" width="30" height="30" />
            AgentGuard
          </a>
          <div className="nav-links">
            <a href="#check">Check</a>
            <a href="#mallory">Mallory</a>
            <a href="#evidence">Evidence</a>
            <a href="#verify">Verify</a>
            <a href="#agents">For agents</a>
          </div>
        </div>
      </nav>
      <main className="wrap" id="top">
        <Hero />
        <CheckPanel onVerify={verify} />
        <MalloryFeed onVerify={verify} />
        <EvidenceStats />
      </main>
    </>
  );
}
