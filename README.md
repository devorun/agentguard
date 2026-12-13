# AgentGuard

Deterministic, fail-closed pre-trade gate for AI agents on Solana: an agent sends a USDC → token buy intent and gets `ALLOW`, `BLOCK` or `MANUAL_CONFIRM`, backed by live CoinGecko onchain data, Jupiter round-trip quotes and Solana mint checks. *Your agent can't buy what it can't sell.*

> Draft — full README (setup, "How CoinGecko API is used", "How Solana is used", screenshots) comes later.

## Live demo

**https://agentguard-web.devorun.workers.dev** — live check, decision card with every rule, Mallory's autonomous feed, evidence stats and Decision Receipt verification in your browser. The panel only calls the public API below; it holds no keys.

| Decision card (BLOCK, live) | Receipt verified in the browser |
|---|---|
| ![BLOCK decision card](web/screenshots/desktop-3-check-block.png) | ![Receipt verification PASS](web/screenshots/desktop-6-verify.png) |
| ![Mallory feed](web/screenshots/desktop-4-mallory.png) | ![Mobile hero](web/screenshots/mobile-1-hero.png) |

All screenshots (desktop 1440 px, mobile 390 px): `web/screenshots/`. Panel source: `web/` (Vite + React + TypeScript, own CSS). Run locally: `cd web && npm install && npm run dev`; deploy: `npm run deploy` (Cloudflare Workers static assets, Worker `agentguard-web`). The browser verifier imports the server's own canonical-JSON, receipt and devnet-RPC modules (`src/engine/canonical.ts`, `src/receipt/`), so it checks exactly what `npm run verify` checks. Decision Receipt verifies report integrity, not the correctness of market data.

## API (draft)

Base URL: `https://agentguard-api.devorun.workers.dev` (Cloudflare Workers Free plan). Two networks, kept apart: Solana **mainnet is read-only** (quotes without taker, no mainnet signing, no swaps); Solana **devnet** is used only for Decision Receipt memos (below).

### `GET /health`
```bash
curl https://agentguard-api.devorun.workers.dev/health
# {"ok":true,"engine_version":"0.1.0","policy_version":"2026-12-07.1",
#  "receipts":{"network":"solana-devnet","signer":"8jhVXd9PBpRbm8y2n3bDkzfHR2mAoHSiCh8xH3smaGwF","balance_sol":9.99,"low":false,...}}
```

### `POST /check`
Body: `{ "mint": "<base58, 32-44 chars>", "amountUsd": 1-100000, "sizes": false, "receipt": false }`

```bash
curl -X POST https://agentguard-api.devorun.workers.dev/check \
  -H "content-type: application/json" \
  -d '{"mint":"So11111111111111111111111111111111111111112","amountUsd":1000}'
```

Response (abridged):
```json
{
  "decision": "ALLOW | MANUAL_CONFIRM | BLOCK",
  "rules": [{ "id": "sell_route", "result": "ALLOW", "observed": {}, "limit": "...", "sourceEndpoint": "...", "ageSeconds": 1, "reason": "..." }],
  "policy_version": "...", "policy_hash": "...", "engine_version": "...",
  "sources": [{ "role": "price", "provider": "coingecko", "endpoint": "/simple/price", "status": "ok", "reference": "aggregated" }],
  "sizeTable": [{ "amountUsd": 100, "lossPct": 0.02 }],
  "network": { "reads": "solana-mainnet" },
  "attribution": { "coingecko": { "text": "Data by Coingecko API", "url": "https://www.coingecko.com/en/api/" } }
}
```

- `sizes: true` adds informational round trips for $100 / $1,000 / $10,000 (≈ 10–15 s; never used for the decision).
- Responses contain the decision, per-rule results and derived values (loss %, ratio %, deviation %, ages) — never raw provider responses.
- Missing, stale or unavailable evidence is never `ALLOW`. `ALLOW` means the intent does not violate the policy with the evidence available; it is not a safety claim and not an executed trade.
- Errors: `400` invalid body (with details), `404` unknown path, `405` wrong method, `429` rate limit (10 `/check` per minute per IP, approximate; `Retry-After`), `500` evidence gathering failed (treat as not allowed).
- Price deviation uses CoinGecko's aggregated price when the token has a CoinGecko coin id (`reference: aggregated`); unlisted tokens fall back to the onchain token price (`reference: onchain_fallback`, observed time unknown).
- `receipt: true` also publishes a Decision Receipt for this decision (see below); at most 3 per IP per hour, otherwise the decision is still returned with `receipt.status: "rate_limited"`.
- Cache: identical `mint + amountUsd + sizes` within 60 s is served from cache; header `x-agentguard-cache: HIT|MISS`.

Evidence log (Mallory test agent, no trades executed): `GET /evidence/stats` (collapse rates of ALLOW / MANUAL_CONFIRM / BLOCK decisions side by side, 6 / 24 / 48 h after the decision) and `GET /evidence/recent?limit=20`.

Data: [Data by Coingecko API](https://www.coingecko.com/en/api/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com) · quotes by Jupiter · mint accounts via Solana mainnet RPC.

## Use AgentGuard from Claude Code / any MCP client

AgentGuard is a remote MCP server (stateless Streamable HTTP, MCP spec 2026-07-28 with 2025-era clients supported, no auth, read-only):

`https://agentguard-api.devorun.workers.dev/mcp`

- **Claude Code, from this repo:** the repo's `.mcp.json` (project scope) already declares the server `agentguard`. Run `claude` in the repo folder and approve the project MCP server when asked; `/mcp` shows it connected.
- **Claude Code, anywhere else:**
  ```bash
  claude mcp add --transport http agentguard https://agentguard-api.devorun.workers.dev/mcp
  ```
- **Any other MCP client:** add an HTTP (Streamable HTTP) server with the URL above.

Tools:

| Tool | Input | Returns |
|---|---|---|
| `agentguard_check` | `mint` (base58, 32-44 chars), `amountUsd` (1-100000), `sizes` (optional, default `false`), `receipt` (optional, default `false`: Decision Receipt on devnet) | `ALLOW` / `BLOCK` / `MANUAL_CONFIRM` with an instruction line (BLOCK: "Do not proceed.", MANUAL_CONFIRM: "Ask the human before proceeding.", ALLOW: "May proceed; no trade was executed by AgentGuard."), triggered rules with observed value / limit / reason, data ages, reference price type and network info; as text and as `structuredContent` |
| `agentguard_evidence` | none | Mallory evidence log: per decision group the decision count, follow-up rate and 6/24/48 h collapse rates, plus the last 5 decisions |

- Same engine, same 60 s cache and same per-IP limit as `POST /check` (10 calls per minute per IP, shared, approximate). A rate-limited, invalid or failed call is an MCP tool error (`isError`) with a readable reason (rate limit: "Retry after 60 seconds") and is never a decision.
- Derived values only (no raw CoinGecko data); every result carries "Data by Coingecko API".
- Demo script with copy-paste agent prompts: [`demo/AGENT_DEMO.md`](demo/AGENT_DEMO.md). Live smoke test: `npm run smoke:mcp`.
- The gate works at integration level: an agent that calls Jupiter directly can skip AgentGuard.

## Decision Receipts (devnet)

> **Decision Receipt verifies report integrity, not the correctness of market data.**

Every Mallory decision (and any `/check` or `agentguard_check` call with `receipt: true`) gets a receipt: the decision's canonical JSON (recursively sorted keys; intent, the derived value each rule used with its source endpoint path and data age, rule results, decision, `policy_version`, `policy_hash`, `engine_version`, `evaluatedAt`) is hashed with SHA-256, and the hash is written to **Solana devnet** with the Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`).

- Memo format: `agentguard:v1:<cycleId>:<hash1>,<hash2>,...` — one memo per Mallory cron cycle (`20261213T1300Z`, up to 6 hashes), one per opt-in check (`check-<id>`).
- Signer: AgentGuard's devnet-only receipt address `8jhVXd9PBpRbm8y2n3bDkzfHR2mAoHSiCh8xH3smaGwF` (fee payer and only signer). The key exists only as a Worker secret, is used for nothing else and never on mainnet: the code refuses to send unless the RPC host names devnet **and** its genesis hash is devnet's.
- `GET /evidence/receipt/:id` (`12` = Mallory decision 12, `c3` = check receipt 3) returns `receipt_json`, `receipt_hash`, `memo_signature`, `memo_status` (`pending` | `confirmed` | `failed`), the devnet explorer link and the signer address. If a memo cannot be sent, the decision is still stored and its receipt stays `pending` until the next :30 run resends it.

**What it proves:** the decision report you are reading is byte-for-byte the one AgentGuard committed to at decision time (with that policy hash and engine version) — it was not edited afterwards. **What it does not prove:** that CoinGecko, Jupiter or RPC data were correct, that the token is safe, or that a trade happened (no trade is ever executed).

Verify anyone's receipt (no key needed; reads devnet through the public RPC):

```bash
npm run verify -- c1
# PASS  receipt_json parses, SHA-256 recomputed: b48786234e8ac42e2cbc4ec698288cbd7bbf3baa7240b863ff16681997454334
# PASS  memo transaction found on devnet: 326Q8R7r…
# PASS  transaction succeeded: err=null
# PASS  signed by AgentGuard receipt address: fee payer 8jhVXd9PBpRbm8y2n3bDkzfHR2mAoHSiCh8xH3smaGwF
# PASS  agentguard:v1 memo present: cycle check-1, 1 hash(es)
# PASS  recomputed hash is in the memo
```

`verify` recomputes the hash from `receipt_json` itself (the signer address comes from this repository, not from the API). Change a single field of the receipt and pass it with `--receipt-file <path>`: the recomputed hash is no longer in the memo → `FAIL`.

Example memo transactions (devnet):
- one Mallory cycle, 5 decision hashes (`npm run verify -- 11` … `-- 15`): https://explorer.solana.com/tx/26CkU85MTdnv9YspPZW8Uq7bvnmEWzLh2tp76QZeTMqu9sa1gMx95h9Qvo2Hxq8yXKNRGY5tnLFnSV7rpy4KFMsw?cluster=devnet
- one opt-in `/check` receipt (`npm run verify -- c1`): https://explorer.solana.com/tx/326Q8R7r5vmB7q75v196PQh2sEfVVyqvxWzwBSSTAuGNQ5AVmjhCwuYeDugUHrAQkB6MngkUVw6PyxhJVRMWpz2a?cluster=devnet

Cost: one devnet memo transaction per cycle or opt-in check (fee 0.000005 devnet SOL); `/health` shows the signer's devnet balance and a `low` warning under 0.05 SOL.
