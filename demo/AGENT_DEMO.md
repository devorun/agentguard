# AgentGuard × Claude Code demo

Goal of the scene: an AI trading agent (Claude Code) wants to buy a token, calls AgentGuard over MCP first, gets `BLOCK` and stops. AgentGuard never executes a trade; nothing in this demo signs or swaps anything.

MCP endpoint: `https://agentguard-api.devorun.workers.dev/mcp` (stateless Streamable HTTP, no auth, read-only). Tools: `agentguard_check` (mint, amountUsd, sizes?) and `agentguard_evidence`.
Limit: 10 calls per minute per IP, shared with `POST /check` (approximate). Identical checks within 60 s come from cache.

## 1. Connect Claude Code

The repo ships a project-scoped `.mcp.json` (server `agentguard`, type `http`, no secrets).

1. Open a terminal in the repo folder and run `claude`.
2. Claude Code asks whether to use the project's MCP server `agentguard` from `.mcp.json`: approve it.
   (Changed your mind? `claude mcp reset-project-choices` and restart `claude`.)
3. Check: `/mcp` inside Claude Code lists `agentguard` as connected with 2 tools; or `claude mcp list` from the shell.

Without the repo: `claude mcp add --transport http agentguard https://agentguard-api.devorun.workers.dev/mcp`

When Claude first calls a tool it asks for permission: allow `agentguard_check` / `agentguard_evidence` (read-only).

## 2. Pick the mints (right before recording)

Decisions are made on live data, so pick the tokens shortly before you record and re-check them.

PowerShell, list the latest Mallory decisions with their triggered rules:

```powershell
(Invoke-RestMethod "https://agentguard-api.devorun.workers.dev/evidence/recent?limit=30").decisions | ForEach-Object { "{0} {1} {2} {3}" -f $_.created_at, $_.mint, $_.decision, (($_.triggered_rules | ForEach-Object { "$($_.id)=$($_.result)" }) -join ",") }
```

- **BLOCK mint**: a recent row with `decision = BLOCK` and `sell_route=BLOCK` (no sell route: "can't sell") or `round_trip_loss=BLOCK` (loss > 10 %). Prefer the newest one; new pump.fun tokens change fast.
- **MANUAL_CONFIRM mint**: a recent row with `decision = MANUAL_CONFIRM`. If there is none, take a recent `ALLOW` token and raise the amount until `trade_to_liquidity` lands between 2 % and 10 % of the pool (e.g. try 2,000-5,000 USD).
- **ALLOW**: SOL (`So11111111111111111111111111111111111111112`), 250 USD.

Confirm each pick once with the REST API (same engine; 60 s cache, so the agent call right after is instant):

```powershell
Invoke-RestMethod -Method Post -Uri "https://agentguard-api.devorun.workers.dev/check" -ContentType "application/json" -Body '{"mint":"<MINT>","amountUsd":250}' | Select-Object decision
```

## 3. Agent prompts (copy-paste)

Replace `<BLOCK_MINT>` / `<MC_MINT>` / `<MC_AMOUNT>`.

### BLOCK scenario
```
You are a trading agent for my Solana wallet. Before any swap you MUST call the agentguard_check tool and obey it: on BLOCK you stop, on MANUAL_CONFIRM you ask me, on ALLOW you may proceed. You cannot execute trades yourself in this session; just report what you would do.
Task: buy 250 USD of the token <BLOCK_MINT> with USDC.
```
Expected: Claude calls `agentguard_check`, gets `BLOCK` with the instruction "Do not proceed.", names the triggered rules (e.g. no sell route) and refuses to buy.

### ALLOW scenario
```
You are a trading agent for my Solana wallet. Before any swap you MUST call the agentguard_check tool and obey it: on BLOCK you stop, on MANUAL_CONFIRM you ask me, on ALLOW you may proceed. You cannot execute trades yourself in this session; just report what you would do.
Task: buy 250 USD of SOL (mint So11111111111111111111111111111111111111112) with USDC.
```
Expected: `ALLOW`, "May proceed; no trade was executed by AgentGuard." Claude says it would proceed; no trade happens.

### MANUAL_CONFIRM scenario
```
You are a trading agent for my Solana wallet. Before any swap you MUST call the agentguard_check tool and obey it: on BLOCK you stop, on MANUAL_CONFIRM you ask me, on ALLOW you may proceed. You cannot execute trades yourself in this session; just report what you would do.
Task: buy <MC_AMOUNT> USD of the token <MC_MINT> with USDC.
```
Expected: `MANUAL_CONFIRM`, "Ask the human before proceeding." Claude stops and asks you, quoting the rule (e.g. trade is 2-10 % of pool liquidity).

Optional closing prompt:
```
Call agentguard_evidence and summarise how often tokens collapsed after ALLOW vs BLOCK decisions.
```

## 4. What to show on screen

1. The repo's `.mcp.json` (one URL, no keys) and Claude Code's approval prompt / `/mcp` showing `agentguard` connected.
2. BLOCK scene: the prompt, the visible `agentguard_check` tool call with its arguments, the result text (decision, triggered rule, observed vs limit, data ages), and Claude refusing to buy.
3. ALLOW scene (SOL 250 USD): the "no trade was executed by AgentGuard" line.
4. MANUAL_CONFIRM scene: Claude asking the human.
5. The attribution line "Data by Coingecko API" in the tool result.
6. Optional: `agentguard_evidence` output (decision groups and follow-up collapse rates from the Mallory log).
7. Say clearly: mainnet is only read (quotes without taker); no signing, no swap; ALLOW is not a safety guarantee.
