// npm run secrets:upload — reads the keys from .env and pipes them to `wrangler secret bulk` via stdin.
// SOLANA_RPC_URL (may embed a provider key) is uploaded too when it is set to a custom URL.
// RECEIPT_RPC_URL (Decision Receipts, devnet only) is derived from a Helius SOLANA_RPC_URL by switching the host to devnet.
// Values are never printed, logged or written to disk; only names and lengths are shown.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { assertDevnetUrl } from "../src/receipt/devnet.js";
import { ROOT, describeSecret, readEnvFile } from "./lib/env.js";

/** mainnet.helius-rpc.com/?api-key=… → devnet.helius-rpc.com/?api-key=… (same key; null for other providers) */
function heliusDevnetUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname !== "mainnet.helius-rpc.com") return null;
    u.hostname = "devnet.helius-rpc.com";
    assertDevnetUrl(u.toString());
    return u.toString();
  } catch {
    return null;
  }
}

const NAMES = ["COINGECKO_API_KEY", "COINGECKO_PLAN", "JUPITER_API_KEY"] as const;

const env = readEnvFile();
const payload: Record<string, string> = {};
const missing: string[] = [];
for (const n of NAMES) {
  const v = env[n]?.trim();
  if (v) payload[n] = v;
  else missing.push(n);
}
for (const n of NAMES) console.log(`${n}: ${describeSecret(env[n])}`);
const rpc = env.SOLANA_RPC_URL?.trim();
if (rpc && rpc !== "https://api.mainnet-beta.solana.com") {
  payload.SOLANA_RPC_URL = rpc;
  console.log(`SOLANA_RPC_URL: ${describeSecret(rpc)} (custom, uploaded as secret)`);
  const devnet = heliusDevnetUrl(rpc);
  if (devnet) {
    payload.RECEIPT_RPC_URL = devnet;
    console.log(`RECEIPT_RPC_URL: ${describeSecret(devnet)} (Helius devnet, derived, uploaded as secret)`);
  } else console.log("RECEIPT_RPC_URL: not derived (SOLANA_RPC_URL is not a Helius mainnet URL)");
}
if (missing.length) {
  console.error(`missing in .env: ${missing.join(", ")} — nothing uploaded`);
  process.exitCode = 1;
} else {
  const wrangler = resolve(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  const child = spawn(process.execPath, [wrangler, "secret", "bulk", "--name", "agentguard-api"], {
    cwd: ROOT,
    stdio: ["pipe", "inherit", "inherit"],
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  child.stdin.end(JSON.stringify(payload));
  child.on("close", (code) => {
    process.exitCode = code ?? 1;
  });
}
