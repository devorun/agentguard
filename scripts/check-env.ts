// npm run check:env — environment and leak hygiene. Never prints secret values.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { urlSecrets } from "../src/data/solana-rpc.js";
import { ENV_PATH, ROOT, describeSecret, readEnvFile } from "./lib/env.js";

const SECRET_KEYS = ["COINGECKO_API_KEY", "JUPITER_API_KEY"] as const;
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
const SECRET_NAME = /KEY|SECRET|TOKEN|PRIVATE|SEED|PASSWORD/i;

type Row = { check: string; pass: boolean; detail: string };
const rows: Row[] = [];
const add = (check: string, pass: boolean, detail = "") => rows.push({ check, pass, detail });

function git(args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string };
    return { code: err.status ?? 1, out: err.stdout ?? "" };
  }
}

// 1. .env exists (existence only)
add(".env exists", existsSync(ENV_PATH));

// 2. .env is ignored
add(".env ignored (git check-ignore)", git(["check-ignore", "-q", ".env"]).code === 0);

// 3. .env not tracked
add(".env not tracked (git ls-files)", git(["ls-files", ".env"]).out.trim() === "");

// 4. .env.example has no secret with an assigned value
const examplePath = resolve(ROOT, ".env.example");
if (existsSync(examplePath)) {
  const assigned = readFileSync(examplePath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() };
    })
    .filter((kv) => SECRET_NAME.test(kv.name) && kv.value !== "");
  add(".env.example has no secret values", assigned.length === 0, assigned.map((a) => a.name).join(", "));
} else {
  add(".env.example has no secret values", false, ".env.example missing");
}

// 5. fixtures/ ignored
add("fixtures/ ignored", git(["check-ignore", "-q", "fixtures/probe.json"]).code === 0);

// 5b. Worker config: .wrangler/ ignored, wrangler.toml assigns no secret-named value (keys are Worker secrets)
add(".wrangler/ ignored", git(["check-ignore", "-q", ".wrangler/probe"]).code === 0);
const tomlPath = resolve(ROOT, "wrangler.toml");
if (existsSync(tomlPath)) {
  const bad = readFileSync(tomlPath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => l.slice(0, l.indexOf("=")).trim())
    .filter((name) => SECRET_NAME.test(name));
  add("wrangler.toml has no secret-named values", bad.length === 0, bad.join(", "));
}

// 6. keys present
const env = readEnvFile();
for (const k of SECRET_KEYS) {
  const d = describeSecret(env[k]);
  add(`${k}`, d !== "MISSING", d);
}
const rpc = env.SOLANA_RPC_URL?.trim();
add("SOLANA_RPC_URL", true, rpc ? (rpc === PUBLIC_RPC ? "set (public default)" : `set (custom, len=${rpc.length})`) : "default");

// 7. leak scan over every non-ignored file (tracked + untracked), node_modules excluded
const secrets: { name: string; value: string }[] = [];
for (const k of SECRET_KEYS) {
  const v = env[k]?.trim();
  if (v && v.length >= 8) secrets.push({ name: k, value: v });
}
// A custom RPC URL may embed a provider key: scan for the whole URL and for its key-bearing parts.
if (rpc && rpc !== PUBLIC_RPC) {
  for (const part of urlSecrets(rpc)) secrets.push({ name: "SOLANA_RPC_URL", value: part });
}
// Decision Receipts: RECEIPT_RPC_URL is the Helius devnet form of SOLANA_RPC_URL (same key) → scan it as well.
if (rpc) {
  try {
    const u = new URL(rpc);
    if (u.hostname === "mainnet.helius-rpc.com") {
      u.hostname = "devnet.helius-rpc.com";
      for (const part of urlSecrets(u.toString())) secrets.push({ name: "RECEIPT_RPC_URL", value: part });
    }
  } catch {
    // unparseable URL: nothing more to derive
  }
}
// RECEIPT_SIGNER_KEY lives only as a Worker secret: never in .env.
add("RECEIPT_SIGNER_KEY not in .env (Worker secret only)", !("RECEIPT_SIGNER_KEY" in env));

const KEYPAIR_ARRAY = /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/;
const ASSIGNED_RECEIPT_KEY = /RECEIPT_SIGNER_KEY["']?\s*[:=]\s*["']?[A-Za-z0-9+/]{43}=/;
const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
  .out.split("\0")
  .filter((f) => f && !f.startsWith("node_modules/"));
const leaks: string[] = [];
for (const f of files) {
  const p = resolve(ROOT, f);
  if (!existsSync(p) || !statSync(p).isFile()) continue;
  const content = readFileSync(p, "latin1");
  for (const s of secrets) if (content.includes(s.value)) leaks.push(`${f} (${s.name})`);
  // Private key material: a Solana keypair file (64-number array) or an assigned RECEIPT_SIGNER_KEY value.
  if (KEYPAIR_ARRAY.test(content)) leaks.push(`${f} (keypair-like 64-byte array)`);
  if (ASSIGNED_RECEIPT_KEY.test(content)) leaks.push(`${f} (RECEIPT_SIGNER_KEY value)`);
}
add(`leak scan (${files.length} files, ${secrets.length} secret values + key-material patterns)`, leaks.length === 0, leaks.length ? `leak: yes — ${leaks.join(", ")}` : "leak: no");

// Output
const w = Math.max(...rows.map((r) => r.check.length));
for (const r of rows) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.check.padEnd(w)}  ${r.detail}`);
const failed = rows.filter((r) => !r.pass).length;
console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks PASS");
process.exit(failed ? 1 : 0);
