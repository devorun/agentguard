// npm run proxy:key — shared secret between the public Vercel proxy and the API Worker (Prompt 8).
// 32 random bytes are generated in memory and piped via stdin to
//   1) `wrangler secret put AGENTGUARD_PROXY_KEY` (Worker agentguard-api) and
//   2) `vercel env add AGENTGUARD_PROXY_KEY production` (the Vercel project linked at the repo root).
// The value is never printed, logged or written to disk. Running it again rotates the key on both sides
// (redeploy the Vercel site afterwards so the function picks up the new value).
// Vercel CLI: VERCEL_BIN=<path to vercel's dist/vc.js> or `vercel` on PATH.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { ROOT } from "./lib/env.js";

const NAME = "AGENTGUARD_PROXY_KEY";

function run(cmd: string, args: string[], cwd: string, input: string): Promise<number> {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd, stdio: ["pipe", "inherit", "inherit"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    child.on("error", () => done(1));
    child.on("close", (code) => done(code ?? 1));
    child.stdin.end(input);
  });
}

const key = randomBytes(32).toString("base64url");
console.log(`${NAME}: generated in memory (${key.length} chars), uploading via stdin`);

const wrangler = resolve(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const w = await run(process.execPath, [wrangler, "secret", "put", NAME, "--name", "agentguard-api"], ROOT, key);
if (w !== 0) {
  console.error("wrangler secret put failed — Vercel not updated");
  process.exitCode = 1;
} else {
  const bin = process.env.VERCEL_BIN;
  const [cmd, pre] = bin ? [process.execPath, [bin]] : ["vercel", [] as string[]];
  const projectDir = ROOT; // Vercel project linked at the repo root (vercel.json, api/proxy.ts)
  // Remove a previous value first (ignored if absent), then add the new one from stdin.
  await run(cmd, [...pre, "env", "rm", NAME, "--environment", "production", "--yes"], projectDir, "");
  const v = await run(cmd, [...pre, "env", "add", NAME, "--environment", "production"], projectDir, key);
  if (v !== 0) {
    console.error("vercel env add failed — the Worker already has the new key; rerun this script");
    process.exitCode = 1;
  } else console.log(`${NAME}: uploaded to the Worker and to Vercel (production). Redeploy the Vercel site.`);
}
