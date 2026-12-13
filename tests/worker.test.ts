// Worker routing + validation (no network: every request here is rejected before evidence gathering).
import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { validateCheck } from "../src/worker.ts";

const env = {} as Env;
const call = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://agentguard.test${path}`, init) as any, env, {} as any);
const SOL = "So11111111111111111111111111111111111111112";

test("validateCheck accepts a well-formed body", () => {
  const v = validateCheck({ mint: SOL, amountUsd: 1000 });
  assert.deepEqual(v, { ok: true, value: { mint: SOL, amountUsd: 1000, sizes: false } });
  assert.equal(validateCheck({ mint: SOL, amountUsd: 1, sizes: true }).ok, true);
  assert.equal(validateCheck({ mint: SOL, amountUsd: 100000 }).ok, true);
});

test("validateCheck rejects bad mint, amount and sizes", () => {
  for (const body of [
    null,
    [],
    "x",
    { mint: "0OIl" + SOL.slice(4), amountUsd: 10 },
    { mint: SOL.slice(0, 31), amountUsd: 10 },
    { mint: SOL + "11111", amountUsd: 10 },
    { mint: SOL, amountUsd: 0.5 },
    { mint: SOL, amountUsd: 100001 },
    { mint: SOL, amountUsd: "1000" },
    { mint: SOL, amountUsd: Number.NaN },
    { mint: SOL, amountUsd: 10, sizes: "yes" },
  ]) {
    assert.equal(validateCheck(body).ok, false, JSON.stringify(body));
  }
});

test("GET /health", async () => {
  const r = await call("/health");
  assert.equal(r.status, 200);
  const b = (await r.json()) as Record<string, unknown>;
  assert.equal(b.ok, true);
  assert.equal(typeof b.engine_version, "string");
  assert.equal(typeof b.policy_version, "string");
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
});

test("unknown path 404, wrong method 405, OPTIONS 204", async () => {
  assert.equal((await call("/nope")).status, 404);
  assert.equal((await call("/check")).status, 405);
  assert.equal((await call("/health", { method: "POST" })).status, 405);
  const o = await call("/check", { method: "OPTIONS" });
  assert.equal(o.status, 204);
  assert.match(o.headers.get("access-control-allow-methods") ?? "", /POST/);
});

test("POST /check validation errors are 400 with an explanation", async () => {
  const bad = await call("/check", { method: "POST", body: JSON.stringify({ mint: "not-a-mint", amountUsd: 5 }) });
  assert.equal(bad.status, 400);
  const b = (await bad.json()) as { details: string[] };
  assert.ok(b.details.some((d) => d.includes("base58")));
  assert.equal((await call("/check", { method: "POST", body: "{" })).status, 400);
});

test("rate limit: 11th /check from one IP in a window is 429 with Retry-After (isolate fallback)", async () => {
  const send = () => call("/check", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.7" }, body: "{}" });
  for (let i = 0; i < 10; i++) assert.equal((await send()).status, 400);
  const r = await send();
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("retry-after"), "60");
});

test("cache key covers mint, amountUsd and sizes", async () => {
  const { cacheKeyUrl } = await import("../src/guard.ts");
  const a = cacheKeyUrl("https://x", { mint: SOL, amountUsd: 1000, sizes: false });
  assert.notEqual(a, cacheKeyUrl("https://x", { mint: SOL, amountUsd: 1000, sizes: true }));
  assert.notEqual(a, cacheKeyUrl("https://x", { mint: SOL, amountUsd: 999, sizes: false }));
  assert.equal(a, cacheKeyUrl("https://x", { mint: SOL, amountUsd: 1000.0, sizes: false }));
});

test("/evidence/recent rejects a bad limit; evidence endpoints are GET only", async () => {
  for (const q of ["0", "101", "abc", "2.5"]) assert.equal((await call(`/evidence/recent?limit=${q}`)).status, 400, q);
  assert.equal((await call("/evidence/stats", { method: "POST" })).status, 405);
});

test("attribution uses the Builder Kit wording", async () => {
  const { ATTRIBUTION } = await import("../src/worker.ts");
  assert.equal(ATTRIBUTION.coingecko.text, "Data by Coingecko API");
});

test("receipt option: boolean only, absent by default, not part of the decision", () => {
  assert.deepEqual(validateCheck({ mint: SOL, amountUsd: 10, receipt: true }), { ok: true, value: { mint: SOL, amountUsd: 10, sizes: false, receipt: true } });
  assert.equal(validateCheck({ mint: SOL, amountUsd: 10, receipt: "yes" }).ok, false);
  assert.equal("receipt" in (validateCheck({ mint: SOL, amountUsd: 10, receipt: false }) as { value: object }).value, false);
});

test("/health shows the receipt signer (not configured without secrets); receipt endpoint validates ids", async () => {
  const b = (await (await call("/health")).json()) as { receipts: { configured: boolean; signer: string; network: string; note: string } };
  assert.equal(b.receipts.configured, false);
  assert.equal(b.receipts.network, "solana-devnet");
  assert.equal(b.receipts.signer, "8jhVXd9PBpRbm8y2n3bDkzfHR2mAoHSiCh8xH3smaGwF");
  assert.match(b.receipts.note, /report integrity, not the correctness of market data/);
  for (const bad of ["", "0", "abc", "c", "12x", "c0"]) assert.equal((await call(`/evidence/receipt/${bad}`)).status, 400, bad);
  assert.equal((await call("/evidence/receipt/1", { method: "POST" })).status, 405);
});
