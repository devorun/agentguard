// Live smoke test of the remote MCP endpoint (no keys needed; read-only).
// Usage: npm run smoke:mcp [-- <siteUrl>] [--api <apiBase>]
//   default site https://agentguard-gate.vercel.app: MCP at <site>/mcp, REST at <site>/api (the public proxy).
//   Direct Worker: npm run smoke:mcp -- <workerUrl> --api <workerUrl>
// Steps: initialize → notifications/initialized → tools/list → agentguard_check SOL 250 (ALLOW expected)
//        → agentguard_check on a BLOCK mint from /evidence/recent (BLOCK expected) → agentguard_evidence.
const argv = process.argv.slice(2);
const apiFlag = argv.indexOf("--api");
const apiArg = apiFlag >= 0 ? argv[apiFlag + 1] : undefined;
const positional = argv.filter((a, i) => !a.startsWith("--") && !(apiFlag >= 0 && i === apiFlag + 1));
const BASE = (positional[0] ?? "https://agentguard-gate.vercel.app").replace(/\/$/, "");
const MCP = `${BASE}/mcp`;
const API = (apiArg ?? `${BASE}/api`).replace(/\/$/, "");
const SOL = "So11111111111111111111111111111111111111112";
const PROTOCOL = "2025-11-25";
// Provider values / raw CoinGecko attribute names that must never appear in MCP output (derived values only).
const RAW_FIELDS = ["coingeckoUsd", "jupiterImpliedUsd", "reserveUsd", "reserve_in_usd", "base_token_price_usd", "quote_token_price_usd", "fdv_usd", "market_cap_usd", "volume_usd", "price_change_percentage", "top_holders", "gt_score", "coingecko_coin_id"];

let id = 0;
let failures = 0;
const ok = (cond: boolean, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"} ${label}`);
  if (!cond) failures++;
};

async function rpc(method: string, params?: unknown, notification = false) {
  const t0 = Date.now();
  const body = notification ? { jsonrpc: "2.0", method, ...(params ? { params } : {}) } : { jsonrpc: "2.0", id: ++id, method, ...(params ? { params } : {}) };
  const r = await fetch(MCP, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  const ms = Date.now() - t0;
  if (notification) return { status: r.status, ms, msg: null as any };
  const data = text.split("\n").find((l) => l.startsWith("data: "));
  return { status: r.status, ms, msg: JSON.parse(data ? data.slice(6) : text) as { result?: any; error?: any }, raw: text };
}

async function pickBlockMint(): Promise<string | null> {
  const r = await fetch(`${API}/evidence/recent?limit=50`);
  const j = (await r.json()) as { decisions: { mint: string; decision: string; triggered_rules: { id: string; result: string }[] }[] };
  const hit = j.decisions.find((d) => d.decision === "BLOCK" && d.triggered_rules.some((x) => (x.id === "sell_route" || x.id === "round_trip_loss") && x.result === "BLOCK"));
  return hit?.mint ?? null;
}

async function checkTool(mint: string, amountUsd: number, expect: string) {
  const r = await rpc("tools/call", { name: "agentguard_check", arguments: { mint, amountUsd } });
  const res = r.msg.result;
  const s = res?.structuredContent;
  console.log(`  agentguard_check ${mint.slice(0, 4)}…${mint.slice(-4)} ${amountUsd} USD -> ${s?.decision ?? (res?.isError ? "isError" : "?")} (${r.ms} ms, cache ${s?.cache ?? "-"})`);
  if (s?.triggered_rules?.length) console.log(`  triggered: ${s.triggered_rules.map((x: { id: string; result: string }) => `${x.id}=${x.result}`).join(", ")}`);
  if (res?.isError) console.log(`  error: ${res.content?.[0]?.text}`);
  ok(s?.decision === expect, `agentguard_check ${expect} expected`);
  ok(typeof res?.content?.[0]?.text === "string" && res.content[0].text.includes("Data by Coingecko API"), "attribution in text");
  ok(s?.instruction && res.content[0].text.includes(`Instruction: ${s.instruction}`), "instruction line present");
  const leaked = RAW_FIELDS.filter((f) => r.raw?.includes(f));
  ok(leaked.length === 0, `no raw provider fields${leaked.length ? ` (found ${leaked.join(", ")})` : ""}`);
}

async function main() {
  console.log(`MCP smoke against ${MCP}`);
  const init = await rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "agentguard-mcp-smoke", version: "1" } });
  console.log(`  initialize: HTTP ${init.status}, protocol ${init.msg.result?.protocolVersion}, server ${init.msg.result?.serverInfo?.name} ${init.msg.result?.serverInfo?.version} (${init.ms} ms)`);
  ok(init.status === 200 && init.msg.result?.serverInfo?.name === "agentguard", "initialize");

  const n = await rpc("notifications/initialized", undefined, true);
  ok(n.status === 202, `notifications/initialized -> ${n.status}`);

  const list = await rpc("tools/list");
  const names = ((list.msg.result?.tools ?? []) as { name: string }[]).map((t) => t.name).sort();
  console.log(`  tools/list: ${names.join(", ")} (${list.ms} ms)`);
  ok(names.join(",") === "agentguard_check,agentguard_evidence", "tools/list has both tools");

  await checkTool(SOL, 250, "ALLOW");

  const blockMint = await pickBlockMint();
  if (!blockMint) ok(false, "no BLOCK mint with sell_route/round_trip_loss BLOCK in /evidence/recent");
  else await checkTool(blockMint, 250, "BLOCK");

  const ev = await rpc("tools/call", { name: "agentguard_evidence", arguments: {} });
  const es = ev.msg.result?.structuredContent;
  console.log(`  agentguard_evidence: ${es?.groups?.map((g: { decision: string; decisions: number }) => `${g.decision} ${g.decisions}`).join(", ")}; recent ${es?.recent?.length} (${ev.ms} ms)`);
  ok(Array.isArray(es?.groups) && es.groups.length === 3 && Array.isArray(es?.recent), "agentguard_evidence structured");
  ok(String(ev.msg.result?.content?.[0]?.text).includes("Data by Coingecko API"), "evidence attribution");

  const g = await fetch(MCP);
  ok(g.status === 405, `GET /mcp -> ${g.status}`);

  console.log(failures === 0 ? "MCP smoke: ALL PASS" : `MCP smoke: ${failures} FAIL`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((e) => {
  console.error("smoke failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
