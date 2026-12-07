// npm run check -- <mint> <amountUsd> [--sizes]
// npm run check -- --list-new          (lists current new_pools tokens with reserve < $50k)
// Live mainnet read-only evidence -> deterministic decision. Raw responses go to fixtures/ only.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig, MINTS } from "../src/config.js";
import { createCoinGecko } from "../src/data/coingecko.js";
import { evaluate } from "../src/engine/evaluate.js";
import { roundTripLossPct } from "../src/engine/rules.js";
import type { Policy } from "../src/engine/types.js";
import { gatherEvidence } from "../src/evidence/gather.js";
import { setResponseTap } from "../src/lib/http.js";
import { ROOT, readEnvFile } from "./lib/env.js";

const env = readEnvFile();
const cfg = loadConfig(env);
const secrets = [env.COINGECKO_API_KEY, env.JUPITER_API_KEY].map((s) => s?.trim()).filter((s): s is string => !!s && s.length >= 8);
const args = process.argv.slice(2);

// raw responses -> fixtures/check/<run>/ (gitignored), never if a secret appears
const runDir = resolve(ROOT, "fixtures", "check", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(runDir, { recursive: true });
let seq = 0;
setResponseTap(({ provider, url, status, raw }) => {
  if (secrets.some((s) => raw.includes(s) || url.includes(s))) return;
  const name = `${String(++seq).padStart(3, "0")}_${provider}_${new URL(url).pathname.split("/").slice(-2).join("_")}`.replace(/[^\w.-]+/g, "_").slice(0, 100);
  writeFileSync(resolve(runDir, `${name}.json`), JSON.stringify({ status, path: new URL(url).pathname, raw }));
});

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// No process.exit(): forcing exit while fetch sockets close trips a libuv assertion on Windows.
if (args[0] === "--list-new") await listNew();
else await main();

async function listNew(): Promise<void> {
  const np = await createCoinGecko(cfg).newPools();
  const QUOTES = new Set<string>([MINTS.SOL, MINTS.USDC]);
  for (const p of np.value ?? []) {
    const mint = p.baseMint && !QUOTES.has(p.baseMint) ? p.baseMint : p.quoteMint && !QUOTES.has(p.quoteMint) ? p.quoteMint : null;
    if (!mint || p.reserveUsd === null || p.reserveUsd >= 50_000) continue;
    console.log(`${mint}  reserve=$${Math.round(p.reserveUsd)}  ${p.name}@${p.dex}  created=${p.createdAt}`);
  }
}

async function main(): Promise<void> {
const mint = args[0];
const amountUsd = Number(args[1]);
if (!mint || !Number.isFinite(amountUsd) || amountUsd <= 0) {
  console.error("usage: npm run check -- <mint> <amountUsd> [--sizes] | --list-new");
  process.exitCode = 2;
  return;
}
const policy: Policy = JSON.parse(readFileSync(resolve(ROOT, "policy", "default.json"), "utf8"));
const intent = { mint, side: "buy" as const, amountUsd };

const t0 = Date.now();
const snap = await gatherEvidence(intent, cfg, args.includes("--sizes") ? { sizesUsd: [100, 1000, 10000] } : {});
const gatherMs = Date.now() - t0;
const decision = await evaluate(intent, snap, policy, new Date().toISOString());
writeFileSync(resolve(runDir, "decision.json"), JSON.stringify(decision, null, 1));

console.log(`AgentGuard check — mint ${mint}, buy $${amountUsd} (mainnet read-only; quote = estimated instant exit cost, not an execution guarantee)`);
console.log(`policy ${decision.policy_version} hash ${decision.policy_hash.slice(0, 16)}… engine ${decision.engine_version}${decision.simulation ? "  [SIMULATION]" : ""}\n`);
const H = ["rule", "result", "observed", "limit", "source", "age"];
const W = [22, 14, 60, 44, 48, 6];
const line = (cells: string[]) => cells.map((c, i) => cut(c, W[i]!).padEnd(W[i]!)).join(" | ");
console.log(line(H));
console.log("-".repeat(W.reduce((a, b) => a + b + 3, 0)));
for (const r of decision.rules) {
  console.log(line([r.id, r.result, JSON.stringify(r.observed) ?? "null", r.limit, r.sourceEndpoint, r.ageSeconds === null ? "null" : `${r.ageSeconds}s`]));
}
const notAllow = decision.rules.filter((r) => r.result !== "ALLOW");
console.log(`\nDECISION: ${decision.decision}`);
for (const r of notAllow) console.log(`  - ${r.id}: ${r.result} — ${r.reason}`);

if (snap.sizeTable) {
  console.log("\nInformational round trips (not used for the decision):");
  for (const rt of snap.sizeTable) {
    const loss = roundTripLossPct(rt.buy, rt.sell);
    console.log(`  $${rt.amountUsd}: loss=${loss === null ? "UNAVAILABLE" : loss.toFixed(4) + "%"} buy=${rt.buy.value?.routeLabels.join("+") ?? rt.buy.http?.error} sell=${rt.sell?.value?.routeLabels.join("+") ?? rt.sell?.http?.error ?? "-"}`);
  }
}
const rq = snap.requests;
console.log(`\nRequests: jupiter=${rq?.jupiter} coingecko=${rq?.coingecko} solana-rpc=${rq?.solanaRpc}; evidence ${(gatherMs / 1000).toFixed(1)} s`);
console.log(`Raw responses + decision.json -> fixtures/check/ (gitignored)`);
}
