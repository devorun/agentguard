import { useEffect, useState } from "react";
import { CheckPanel } from "./components/CheckPanel";
import { EvidenceStats } from "./components/EvidenceStats";
import { Hero } from "./components/Hero";
import { MetricStrip, Nav, ProblemSection } from "./components/Landing";
import { MalloryFeed } from "./components/MalloryFeed";
import { VerifyPanel } from "./components/VerifyPanel";
import { Footer, ForAgents, HowItWorks } from "./components/Sections";

/** Scroll reveal with IntersectionObserver only; skipped entirely when the visitor prefers reduced motion. */
function useReveal() {
  useEffect(() => {
    if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    root.classList.add("reveal-on");
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      root.classList.remove("reveal-on");
    };
  }, []);
}

export function App() {
  const [verifyReq, setVerifyReq] = useState<{ id: string; n: number } | null>(null);
  const verify = (id: string) => {
    setVerifyReq((p) => ({ id, n: (p?.n ?? 0) + 1 }));
    document.getElementById("verify")?.scrollIntoView();
  };
  useReveal();
  return (
    <>
      <a className="skip" href="#check">
        Skip to the live check
      </a>
      <Nav />
      <main className="wrap">
        <Hero />
        <MetricStrip />
        <ProblemSection onVerify={verify} />
        <HowItWorks />
        <CheckPanel onVerify={verify} />
        <ForAgents />
        <MalloryFeed onVerify={verify} />
        <EvidenceStats />
        <VerifyPanel requestId={verifyReq} />
      </main>
      <Footer />
    </>
  );
}
