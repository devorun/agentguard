// npm run receipt:key — creates AgentGuard's devnet-only Decision Receipt signing key (TASARIM §6.1).
// The key is generated in memory and piped to `wrangler secret put RECEIPT_SIGNER_KEY` via stdin.
// It is never printed, logged or written to disk; only the public address is shown.
// Refuses if the secret already exists (pass --rotate to replace it on purpose).
import { execFileSync, spawn } from "node:child_process";
import { resolve } from "node:path";
import { generateKeyPairSigner } from "@solana/kit";
import { ROOT } from "./lib/env.js";

const WORKER = "agentguard-api";
const NAME = "RECEIPT_SIGNER_KEY";
const wrangler = resolve(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const wenv = { ...process.env, WRANGLER_SEND_METRICS: "false" };

function existingSecretNames(): string[] {
  const out = execFileSync(process.execPath, [wrangler, "secret", "list", "--name", WORKER], { cwd: ROOT, encoding: "utf8", env: wenv, stdio: ["ignore", "pipe", "inherit"] });
  return [...out.matchAll(/"name"\s*:\s*"([^"]+)"/g)].map((m) => m[1]!);
}

async function main() {
  if (existingSecretNames().includes(NAME) && !process.argv.includes("--rotate")) {
    console.error(`${NAME} already exists on ${WORKER}; nothing generated (use --rotate to replace it on purpose).`);
    process.exitCode = 1;
    return;
  }
  // Extractable only so the 32-byte private key can be handed to wrangler once; the bytes stay in this process.
  const signer = await generateKeyPairSigner(true);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", signer.keyPair.privateKey));
  const priv = pkcs8.slice(pkcs8.length - 32);
  const value = Buffer.from(priv).toString("base64");
  pkcs8.fill(0);
  priv.fill(0);

  const code = await new Promise<number>((done) => {
    const child = spawn(process.execPath, [wrangler, "secret", "put", NAME, "--name", WORKER], { cwd: ROOT, stdio: ["pipe", "ignore", "inherit"], env: wenv });
    child.stdin.end(value);
    child.on("close", (c) => done(c ?? 1));
  });
  if (code !== 0) {
    console.error(`wrangler secret put failed (exit ${code}); the generated key was discarded.`);
    process.exitCode = 1;
    return;
  }
  console.log(`${NAME} uploaded to ${WORKER} (value not shown).`);
  console.log(`receipt signer public address (devnet only): ${signer.address}`);
}

void main();
