// MCP endpoint tests. SIMULATION: every decision below is synthetic test data, not real CoinGecko/Jupiter/RPC data.
// No network: the engine is replaced by stub deps; requests go through the real SDK handler.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RuleResult, Verdict } from "../src/engine/types.ts";
import { INSTRUCTION, checkText, summarizeCheck, type CheckLike } from "../src/mcp/format.ts";
import { CHECK_DESCRIPTION, handleMcp, validateCheckArgs, type McpDeps } from "../src/mcp/server.ts";
import worker from "../src/worker.ts";

const SOL = "So11111111111111111111111111111111111111112";
const ATTR = {
  coingecko: { text: "Data by Coingecko API", url: "https://www.coingecko.com/en/api/" },
  onchain: { text: "On-chain data provided by GeckoTerminal", url: "https://www.geckoterminal.com" },
};

const rule = (id: string, result: Verdict, observed: unknown, ageSeconds: number | null = 1): RuleResult => ({
  id, result, observed, limit: "sim limit", sourceEndpoint: "/sim", ageSeconds, reason: `sim ${id}`,
});

/** SIMULATION decision shaped like the /check response, including provider values the MCP layer must drop. */
function simCheck(decision: Verdict): CheckLike {
  const hit: Verdict = decision === "ALLOW" ? "ALLOW" : decision;
  return {
    decision,
    rules: [
      rule("sell_route", decision === "BLOCK" ? "BLOCK" : "ALLOW", { route: decision === "BLOCK" ? null : ["SimDex"] }),
      rule("price_deviation", hit, { deviationPct: 4.2, jupiterImpliedUsd: 1.042, coingeckoUsd: 1.0, reference: "aggregated" }),
      rule("trade_to_liquidity", "ALLOW", { ratioPct: 0.5, method: "routed_pool", pool: "SimPooL111111111111111111111111111111111111", dex: "simdex", reserveUsd: 50000 }),
      rule("age_quote", "ALLOW", 1, 1),
      rule("age_price", "ALLOW", 30, 30),
      rule("age_pools", "ALLOW", 40, 40),
      rule("age_token_info", "ALLOW", 3600, 3600),
    ],
    policy_version: "sim",
    policy_hash: "sim",
    engine_version: "0.1.0",
    intent: { mint: SOL, side: "buy", amountUsd: 250 },
    evaluatedAt: "2026-12-13T00:00:00.000Z",
    simulation: true,
    sources: [{ role: "price", provider: "coingecko", status: "ok", reference: "aggregated" }],
    network: { reads: "solana-mainnet", mode: "read-only" },
    attribution: ATTR,
    disclaimer: "sim disclaimer",
  };
}

function deps(over: Partial<McpDeps> = {}): McpDeps & { checks: number } {
  const d = {
    checks: 0,
    allow: async () => true,
    check: async () => {
      d.checks++;
      return { result: simCheck("BLOCK"), cache: "MISS" };
    },
    evidence: async () => ({
      stats: {
        groups: [{ decision: "BLOCK" as Verdict, decisions: 4, followed_up: 2, horizons: [{ horizon_h: 6, measurable: 2, collapsed: 1, collapse_rate: 0.5, unavailable: 0 }] }],
        first_decision_at: "2026-12-13T11:00:00Z",
        last_decision_at: "2026-12-13T12:00:00Z",
      },
      recent: Array.from({ length: 7 }, (_, i) => ({ created_at: `2026-12-13T12:0${i}:00Z`, mint: `${i}ZMMsimMint11111111111111111111111111pump`, decision: "BLOCK" as Verdict, action: "aborted" })),
    }),
    attribution: ATTR,
    rateLimit: { limit: 10, periodSeconds: 60 },
    ...over,
  };
  return d;
}

const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
let nextId = 1;
async function rpc(d: McpDeps, method: string, params?: unknown, headers: Record<string, string> = {}) {
  const r = await handleMcp(new Request("https://agentguard.test/mcp", { method: "POST", headers: { ...HEADERS, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, ...(params ? { params } : {}) }) }), d);
  const text = await r.text();
  const data = text.split("\n").find((l) => l.startsWith("data: "));
  return { status: r.status, raw: text, msg: JSON.parse(data ? data.slice(6) : text) as { result?: any; error?: any } };
}
const call = (d: McpDeps, name: string, args: unknown) => rpc(d, "tools/call", { name, arguments: args });

test("validateCheckArgs: same rules as /check plus no unknown keys", () => {
  assert.deepEqual(validateCheckArgs({ mint: SOL, amountUsd: 250 }), { ok: true, value: { mint: SOL, amountUsd: 250, sizes: false } });
  assert.equal(validateCheckArgs({ mint: SOL, amountUsd: 1, sizes: true }).ok, true);
  for (const bad of [undefined, null, [], { mint: "0OIl", amountUsd: 10 }, { mint: SOL, amountUsd: 0 }, { mint: SOL, amountUsd: 100001 }, { mint: SOL, amountUsd: "250" }, { mint: SOL, amountUsd: 10, sizes: "yes" }, { mint: SOL, amountUsd: 10, slippage: 1 }]) {
    assert.equal(validateCheckArgs(bad).ok, false, JSON.stringify(bad));
  }
});

test("initialize (2025 clients) and tools/list expose both tools with the gate description", async () => {
  const d = deps();
  const init = await rpc(d, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.status, 200);
  assert.equal(init.msg.result.serverInfo.name, "agentguard");
  const list = await rpc(d, "tools/list");
  const tools = list.msg.result.tools as { name: string; description: string; inputSchema: any }[];
  assert.deepEqual(tools.map((t) => t.name).sort(), ["agentguard_check", "agentguard_evidence"]);
  const check = tools.find((t) => t.name === "agentguard_check")!;
  assert.equal(check.description, CHECK_DESCRIPTION);
  assert.deepEqual(check.inputSchema.required, ["mint", "amountUsd"]);
  assert.equal(d.checks, 0);
});

test("agentguard_check rejects invalid input as an isError result without running the engine", async () => {
  const d = deps();
  for (const args of [{ mint: "nope", amountUsd: 250 }, { mint: SOL, amountUsd: 0 }, { mint: SOL }, { mint: SOL, amountUsd: 5, extra: true }]) {
    const r = await call(d, "agentguard_check", args);
    assert.equal(r.status, 200);
    assert.equal(r.msg.result.isError, true, JSON.stringify(args));
    assert.match(r.msg.result.content[0].text, /Invalid arguments.*do not proceed.*Data by Coingecko API/);
    assert.equal(r.msg.result.structuredContent.error, "invalid_arguments");
  }
  assert.equal(d.checks, 0);
});

test("decision -> instruction line mapping", () => {
  assert.deepEqual(INSTRUCTION, {
    BLOCK: "Do not proceed.",
    MANUAL_CONFIRM: "Ask the human before proceeding.",
    ALLOW: "May proceed; no trade was executed by AgentGuard.",
  });
  for (const v of ["ALLOW", "MANUAL_CONFIRM", "BLOCK"] as Verdict[]) {
    const s = summarizeCheck(simCheck(v), "MISS");
    assert.equal(s.decision, v);
    assert.equal(s.instruction, INSTRUCTION[v]);
    const text = checkText(s);
    assert.ok(text.includes(`AgentGuard decision: ${v}\nInstruction: ${INSTRUCTION[v]}`));
    assert.ok(text.includes("Data by Coingecko API"));
    assert.deepEqual(s.data_ages_seconds, { quote: 1, price: 30, pools: 40, token_info: 3600 });
    assert.equal(s.reference_price, "aggregated");
  }
  assert.equal(summarizeCheck(simCheck("ALLOW"), "MISS").triggered_rules.length, 0);
});

const RAW_FIELDS = ["coingeckoUsd", "jupiterImpliedUsd", "reserveUsd", "reserve_in_usd", "base_token_price_usd", "quote_token_price_usd", "fdv_usd", "market_cap_usd", "volume_usd", "price_change_percentage", "top_holders", "gt_score", "coingecko_coin_id", "image_url", "SimPooL"];

test("agentguard_check over MCP: BLOCK text + structured content, derived values only, attribution", async () => {
  const d = deps();
  const r = await call(d, "agentguard_check", { mint: SOL, amountUsd: 250 });
  assert.equal(d.checks, 1);
  const res = r.msg.result;
  assert.notEqual(res.isError, true);
  assert.equal(res.structuredContent.decision, "BLOCK");
  assert.equal(res.structuredContent.instruction, "Do not proceed.");
  assert.match(res.content[0].text, /Instruction: Do not proceed\./);
  const dev = res.structuredContent.triggered_rules.find((x: { id: string }) => x.id === "price_deviation");
  assert.deepEqual(dev.observed, { deviationPct: 4.2, reference: "aggregated" });
  for (const f of RAW_FIELDS) assert.ok(!r.raw.includes(f), `raw field ${f} leaked`);
  assert.ok(r.raw.includes("Data by Coingecko API"));
});

test("agentguard_evidence: group stats + last 5 decisions with shortened mints", async () => {
  const r = await call(deps(), "agentguard_evidence", {});
  const s = r.msg.result.structuredContent;
  assert.equal(s.recent.length, 5);
  assert.equal(s.recent[0].mint, "0ZMM…pump");
  assert.equal(s.groups[0].followup_rate, 0.5);
  assert.match(r.msg.result.content[0].text, /BLOCK: 4 decisions, followed up 2 \(50%\); collapse 6h 50% \(1\/2\)/);
  assert.ok(r.raw.includes("Data by Coingecko API"));
});

test("rate limit: isError with Retry-After info, engine not called", async () => {
  const d = deps({ allow: async () => false });
  for (const [name, args] of [["agentguard_check", { mint: SOL, amountUsd: 250 }], ["agentguard_evidence", {}]] as const) {
    const r = await call(d, name, args);
    assert.equal(r.msg.result.isError, true);
    assert.match(r.msg.result.content[0].text, /Retry after 60 seconds/);
    assert.equal(r.msg.result.structuredContent.retryAfterSeconds, 60);
    assert.ok(r.raw.includes("Data by Coingecko API"));
  }
  assert.equal(d.checks, 0);
});

test("engine failure is an isError result, never a decision", async () => {
  const r = await call(deps({ check: async () => { throw new TypeError("boom"); } }), "agentguard_check", { mint: SOL, amountUsd: 250 });
  assert.equal(r.msg.result.isError, true);
  assert.match(r.msg.result.content[0].text, /treat as not allowed/);
  assert.equal(r.msg.result.structuredContent.decision, undefined);
});

test("transport: GET -> 405, foreign Origin -> 403, unknown tool -> error", async () => {
  const g = await handleMcp(new Request("https://agentguard.test/mcp", { method: "GET" }), deps());
  assert.equal(g.status, 405);
  const o = await rpc(deps(), "tools/list", undefined, { origin: "https://evil.example" });
  assert.equal(o.status, 403);
  const same = await rpc(deps(), "tools/list", undefined, { origin: "https://agentguard.test" });
  assert.equal(same.status, 200);
  const u = await call(deps(), "no_such_tool", {});
  assert.ok(u.msg.error || u.msg.result?.isError);
});

test("worker routes POST /mcp", async () => {
  const r = await worker.fetch(new Request("https://agentguard.test/mcp", { method: "POST", headers: HEADERS, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }) as any, {} as Env, {} as any);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /agentguard_check/);
});
