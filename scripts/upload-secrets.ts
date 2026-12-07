// npm run secrets:upload — reads the three keys from .env and pipes them to `wrangler secret bulk` via stdin.
// Values are never printed, logged or written to disk; only names and lengths are shown.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { ROOT, describeSecret, readEnvFile } from "./lib/env.js";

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
