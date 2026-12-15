# AgentGuard

**Demo video: https://youtu.be/nZ0DoMmUTv0** (2:52; recorded on 14 Dec 2026 with the previous site design, same API and data)

**A deterministic, fail-closed pre-trade gate for AI agents on Solana.** Before an agent buys a token with USDC, it asks AgentGuard and gets `ALLOW`, `MANUAL_CONFIRM` or `BLOCK`, backed by live CoinGecko onchain data, real Jupiter buy *and sell-back* quotes and Solana mint checks.

> **Your agent can't buy what it can't sell.**

**Live demo: https://agentguard-gate.vercel.app** · **Source: https://github.com/devorun/agentguard**. On the site you can run a live check, read the decision card with every rule, watch Mallory (the autonomous test agent) and verify a Decision Receipt in your browser.

![AgentGuard site: the hero runs a live SOL $250 check on page load](web/screenshots/v2/desktop-1-hero.png)

| Live BLOCK decision with the rules that fired | Receipt verified in the browser | Mobile |
|---|---|---|
| ![Live BLOCK decision](web/screenshots/v2/desktop-4-check-block.png) | ![Receipt verification PASS](web/screenshots/v2/desktop-7-verify.png) | ![Mobile hero](web/screenshots/v2/mobile-1-hero.png) |

Full page and every section (desktop 1440 px, mobile 390 px): [`web/screenshots/v2/`](web/screenshots/v2/), e.g. the [whole desktop page](web/screenshots/v2/desktop-0-full.png) and the [evidence section](web/screenshots/v2/desktop-6-evidence.png).

---

## Why AgentGuard

- **Exitability, not just price.** For every intent AgentGuard gets a real Jupiter buy quote (USDC → token) and then quotes selling that exact token amount back (token → USDC). No sell route means `BLOCK`, because the agent could buy something it cannot sell. The round-trip loss and the trade's share of pool liquidity decide the rest. On live new pools this is common: a buy quote exists, but the sell-back returns "Failed to get quotes".
- **Fail-closed and deterministic.** Each decision comes from 19 fixed TypeScript rules over live evidence, with no LLM and no single score. Missing, stale, unknown or timed-out evidence is never `ALLOW`. Every decision lists the rule, observed value, limit, source endpoint, data age, `policy_version` and `engine_version`. *AgentGuard does not confuse missing evidence with safe evidence.*
- **Decision Receipts on Solana devnet.** Each decision's canonical JSON is hashed with SHA-256 and the hash goes into a devnet Memo transaction. Anyone can recompute the hash and find it onchain, in the browser or with `npm run verify`.
- **Callable from any agent over MCP.** AgentGuard is a remote MCP server (Streamable HTTP, no auth, read-only). Claude Code connects with one command. The same engine is also available as plain REST.
- **Live evidence from Mallory.** Mallory is a test agent that never trades. Every 30 minutes it either picks fresh Solana pools from CoinGecko's `new_pools` and `trending_pools` and asks AgentGuard, or follows up on earlier decisions 6, 24 and 48 hours later to see which tokens collapsed.

`ALLOW` means *the intent does not violate the policy with the evidence available*. It is not a safety claim and not an executed trade. AgentGuard never signs or sends a mainnet transaction.

## Try it without keys

Everything below uses the public deployment. No account or key is needed.

**1. The site:** https://agentguard-gate.vercel.app

**2. REST (`curl`):**

```bash
curl -s -X POST https://agentguard-gate.vercel.app/api/check \
  -H "content-type: application/json" \
  -d '{"mint":"So11111111111111111111111111111111111111112","amountUsd":250}'
```

Response (abridged):

```json
{
  "decision": "ALLOW",
  "rules": [{ "id": "sell_route", "result": "ALLOW", "observed": {}, "limit": "...", "sourceEndpoint": "...", "ageSeconds": 1, "reason": "sell quote returned" }],
  "policy_version": "2026-12-07.1", "policy_hash": "...", "engine_version": "0.1.0",
  "sources": [{ "role": "price", "provider": "coingecko", "endpoint": "/simple/price", "status": "ok", "reference": "aggregated" }],
  "network": { "reads": "solana-mainnet" },
  "attribution": { "coingecko": { "text": "Data by Coingecko API", "url": "https://www.coingecko.com/en/api/" } }
}
```

| Endpoint | What it does |
|---|---|
| `GET /api/health` | engine and policy version, receipt signer and its devnet balance |
| `POST /api/check` | `{ "mint", "amountUsd": 1-100000, "sizes"?: false, "receipt"?: false }` → decision with every rule |
| `GET /api/evidence/stats` | Mallory's collapse rates per decision group (6 / 24 / 48 h) |
| `GET /api/evidence/recent?limit=20` | Mallory's latest decisions |
| `GET /api/evidence/receipt/:id` | a Decision Receipt (`12` = Mallory decision 12, `c3` = opt-in check receipt 3) |
| `POST /mcp` | MCP endpoint (below) |

- `sizes: true` adds informational round trips for $100 / $1,000 / $10,000 (≈ 10–15 s; never used for the decision). `receipt: true` also writes a Decision Receipt for this decision (3 per IP per hour).
- Limits: 10 checks per minute per IP, shared by REST and MCP (approximate; `429` + `Retry-After`). Identical `mint + amountUsd + sizes` requests within 60 s are served from cache (`x-agentguard-cache: HIT`).
- Errors: `400` invalid body (with details), `404`, `405`, `429`, `500` evidence gathering failed. A `500` means no decision was made, so treat it as not allowed.

**3. MCP in Claude Code:**

```bash
claude mcp add --transport http agentguard https://agentguard-gate.vercel.app/mcp
```

Or clone this repo and run `claude` in it: the project's [`.mcp.json`](.mcp.json) already declares the server, so just approve it when asked.

```json
{ "mcpServers": { "agentguard": { "type": "http", "url": "https://agentguard-gate.vercel.app/mcp" } } }
```

| Tool | Input | Returns |
|---|---|---|
| `agentguard_check` | `mint`, `amountUsd`, `sizes?`, `receipt?` | the decision plus an instruction line (BLOCK: "Do not proceed.", MANUAL_CONFIRM: "Ask the human before proceeding.", ALLOW: "May proceed; no trade was executed by AgentGuard."), triggered rules with observed value / limit / reason, data ages, as text and `structuredContent` |
| `agentguard_evidence` | none | Mallory's evidence: decisions, follow-ups and collapse rates per group, plus the last 5 decisions |

A rate-limited, invalid or failed call is an MCP tool error (`isError`) with a readable reason. It is never a decision. A demo script with copy-paste agent prompts is in [`demo/AGENT_DEMO.md`](demo/AGENT_DEMO.md).

## Run it yourself

**You need**
- Node.js 22+ (developed on 24) and npm.
- A **CoinGecko API key**: Analyst/pro (`COINGECKO_PLAN=pro`) or a free Demo key (`COINGECKO_PLAN=demo`).
- A free **Jupiter API key** from [portal.jup.ag](https://portal.jup.ag) (free plan: 1 request per 2 s).
- Optional: a **Helius** RPC URL for `SOLANA_RPC_URL`. The default public RPC works for local scripts, but Solana's public RPC rejects Cloudflare Workers, so the deployed Worker uses your URL as primary and PublicNode as a keyless fallback.
- For deployment: a free Cloudflare account (Workers Free plan + D1).

**Get the code**

```bash
git clone https://github.com/devorun/agentguard
cd agentguard
```

**Configure.** Copy [`.env.example`](.env.example) (the same file is also at [`env.example`](env.example), for file browsers that hide dotfiles) to `.env` and fill it in:

```bash
cp .env.example .env
```

```dotenv
COINGECKO_API_KEY=
COINGECKO_PLAN=pro
JUPITER_API_KEY=
SOLANA_RPC_URL=https://api.mainnet-beta.solana.com
```

`.env` is git-ignored. Keys are sent only in request headers and never appear in responses or logs.

**Run locally**

```bash
npm install
npm run check:env        # validates .env and scans the repo for leaked key values
npm test                 # engine, MCP, receipt and Worker tests (no network)
npm run typecheck
npm run check -- So11111111111111111111111111111111111111112 1000          # one live decision in the terminal
npm run check -- So11111111111111111111111111111111111111112 1000 --sizes  # + $100 / $1k / $10k round trips
npm run check -- --list-new                                                 # current new_pools candidates
```

**Run the API (Cloudflare Worker)**

```bash
npx wrangler login
npx wrangler d1 create agentguard-evidence      # put the printed database_id into wrangler.toml
npx wrangler d1 migrations apply agentguard-evidence --local
npx wrangler dev                                # local API on http://localhost:8787 (reads the keys from .env)

npx wrangler d1 migrations apply agentguard-evidence --remote
npm run secrets:upload                          # .env keys → Worker secrets via stdin (never printed)
npm run deploy                                  # wrangler deploy (Mallory's cron included)
npm run smoke:mcp -- https://<your-worker>.workers.dev --api https://<your-worker>.workers.dev
```

In `wrangler.toml`, set `PUBLIC_API_BASE` to your own public address, or remove it so responses use the Worker's own URL. Decision Receipts are optional: `npm run receipt:key` creates a devnet-only signing key in memory and stores it straight as a Worker secret. Then fund the printed address on devnet ([faucet.solana.com](https://faucet.solana.com)).

**Run the site**

```bash
cd web
npm install
npm run dev              # Vite dev server; set VITE_API_BASE=http://localhost:8787 to use a local Worker
npm run build
npm run shots            # Playwright screenshots + console/contrast checks against the live site
```


The public deployment is a Vercel project at the repo root ([`vercel.json`](vercel.json)): the static site from `web/`, plus one function, [`api/proxy.ts`](api/proxy.ts), that forwards `/api/*` and `/mcp` to the Worker. It needs two Vercel environment variables, `AGENTGUARD_API_ORIGIN` (your Worker URL) and `AGENTGUARD_PROXY_KEY`. `npm run proxy:key` generates the key in memory and uploads it to both the Worker and Vercel via stdin. Then deploy from the repo root with `npm run deploy:web` (`vercel deploy --prod`).

## How CoinGecko API is used

CoinGecko data drives the decision. Each check makes 3 CoinGecko requests (pro-api or demo, onchain endpoints on network `solana`). Mallory uses CoinGecko to find what to test and to measure what happened afterwards.

| Endpoint | Used for | Rule / feature it drives |
|---|---|---|
| `/onchain/networks/solana/tokens/{mint}/info` | `mint_authority`, `freeze_authority`, `is_honeypot`, `holders.distribution_percentage.top_10`, `coingecko_coin_id` | `mint_authority`, `freeze_authority` (cross-checked with RPC), `honeypot`, `top10_holders`, choice of price reference, `age_token_info` |
| `/simple/price?ids={coin_id}&include_last_updated_at=true` | aggregated USD price + `last_updated_at` for listed tokens | `price_deviation` (CoinGecko reference vs Jupiter's implied buy price), `age_price` |
| `/onchain/simple/networks/solana/token_price/{mint}` | onchain price for unlisted tokens (`reference: onchain_fallback`) | `price_deviation` |
| `/onchain/networks/solana/tokens/{mint}/pools` | pool addresses, `reserve_in_usd`, 24 h volume | `trade_to_liquidity` (pool matched to the Jupiter route's AMM, else the top-volume pool), `source_disagreement`, `age_pool` |
| `/onchain/networks/solana/new_pools` | Mallory's fresh candidates (reserve $2k–$500k, up to 3 pages) | evidence log |
| `/onchain/networks/solana/trending_pools` | Mallory's trending candidates | evidence log |
| `/onchain/networks/solana/pools/multi/{addresses}` | current `reserve_in_usd` of up to 30 pools in one call | follow-up "collapsed" (liquidity −50 %) |

Choices made on live data: the pool with the highest `reserve_in_usd` is never chosen on that alone, because new pools showed implausible billion-dollar reserves. For the same reason, listed tokens use the aggregated `/simple/price` as the price reference instead of the onchain token price. Raw CoinGecko responses never leave the server. The API returns only derived values (loss %, ratio %, deviation %, ages) and per-source status. Every response and every page that shows data carries "Data by Coingecko API".

## How Solana is used

**Mainnet, read-only:**
- **Jupiter Swap API v2** (`/swap/v2/order` without a taker, i.e. quotes only): USDC → token buy quote and token → USDC sell-back quote; route plan used for pool matching.
- **Solana RPC** `getAccountInfo` (jsonParsed) on the mint: `mintAuthority`, `freezeAuthority`, SPL Token vs **Token-2022**, and the Token-2022 extensions `transferFeeConfig`, `transferHook`, `permanentDelegate`, `nonTransferable` (unknown extensions → `MANUAL_CONFIRM`). RPC is authoritative over CoinGecko for authorities.
- No mainnet signing, no swaps, no wallets.

**Devnet: Decision Receipts only.**

> **Decision Receipt verifies report integrity, not the correctness of market data.**

The decision's canonical JSON (recursively sorted keys; intent, the derived value each rule used with its source endpoint and data age, rule results, decision, `policy_version`, `policy_hash`, `engine_version`, `evaluatedAt`) is hashed with SHA-256 and written to devnet with the Memo program `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`:

- Memo: `agentguard:v1:<cycleId>:<hash1>,<hash2>,...`, one memo per Mallory cycle (up to 6 hashes) or per opt-in check (`check-<id>`).
- Signer and fee payer: AgentGuard's devnet-only address `8jhVXd9PBpRbm8y2n3bDkzfHR2mAoHSiCh8xH3smaGwF`. The code refuses to send unless the RPC host names devnet **and** the genesis hash is devnet's.
- **Verify** (no key needed; public devnet RPC; the signer address comes from this repo, not from the API):

```bash
npm run verify -- c1
# PASS  receipt_json parses, SHA-256 recomputed: b48786234e8ac42e2cbc4ec698288cbd7bbf3baa7240b863ff16681997454334
# PASS  memo transaction found on devnet: 326Q8R7r…
# PASS  transaction succeeded: err=null
# PASS  signed by AgentGuard receipt address: fee payer 8jhVXd9PBpRbm8y2n3bDkzfHR2mAoHSiCh8xH3smaGwF
# PASS  agentguard:v1 memo present: cycle check-1, 1 hash(es)
# PASS  recomputed hash is in the memo
```

Change one field and pass it with `--receipt-file <path>`: the recomputed hash is no longer in the memo → `FAIL`. The site's "Verify" panel runs the same check in the browser, using the same modules.

- Example, one Mallory cycle with 5 decision hashes (`npm run verify -- 11` … `-- 15`): https://explorer.solana.com/tx/26CkU85MTdnv9YspPZW8Uq7bvnmEWzLh2tp76QZeTMqu9sa1gMx95h9Qvo2Hxq8yXKNRGY5tnLFnSV7rpy4KFMsw?cluster=devnet
- Example, one opt-in check receipt (`npm run verify -- c1`): https://explorer.solana.com/tx/326Q8R7r5vmB7q75v196PQh2sEfVVyqvxWzwBSSTAuGNQ5AVmjhCwuYeDugUHrAQkB6MngkUVw6PyxhJVRMWpz2a?cluster=devnet

**What a receipt proves:** the report you are reading is byte-for-byte the one AgentGuard committed to at decision time, with that policy hash and engine version. **What it does not prove:** that CoinGecko, Jupiter or RPC data were correct, that a token is safe, or that a trade happened.

## Architecture

```mermaid
flowchart LR
  A["AI agent<br/>(Claude Code, any MCP client)"] -- "MCP /mcp" --> P
  U["Browser / curl"] -- "site, /api/*" --> P
  P["Vercel<br/>static site + proxy function"] -- "forwards path, body,<br/>client IP + proxy key" --> W
  subgraph CF["Cloudflare Worker (Free plan)"]
    W["REST + MCP"] --> G["Evidence gatherer"]
    G --> E["Deterministic engine<br/>policy/default.json"]
    M["Mallory cron<br/>:00 decisions · :30 follow-ups"] --> G
    E --> D[("D1 evidence log")]
    E --> R["Decision Receipt<br/>SHA-256"]
  end
  G -- "token info, price, pools" --> CG["CoinGecko API<br/>(onchain)"]
  G -- "buy + sell-back quotes" --> J["Jupiter Swap API v2"]
  G -- "mint account" --> S["Solana mainnet RPC<br/>(read-only)"]
  R -- "Memo tx" --> DV["Solana devnet"]
```

Same engine for REST, MCP and Mallory; same 60 s cache and per-IP limit for REST and MCP. The proxy forwards the caller's IP with a secret key, and the Worker trusts that IP only if the key matches (constant-time comparison). Otherwise it uses Cloudflare's own client IP, so a forged IP header has no effect.

**Default policy** ([`policy/default.json`](policy/default.json), version `2026-12-07.1`). Any `BLOCK` → `BLOCK`; else any `MANUAL_CONFIRM` → `MANUAL_CONFIRM`; else `ALLOW`.

| Rule | ALLOW | MANUAL_CONFIRM | BLOCK |
|---|---|---|---|
| Sell route (token → USDC quote) | exists | — | none |
| Round-trip loss | ≤ 3 % | 3–10 % | > 10 % |
| Trade size / pool liquidity | ≤ 2 % | 2–10 % | > 10 % |
| CoinGecko reference vs Jupiter buy price | ≤ 2 % | 2–5 % | > 5 % |
| Sources disagree (ratio ≤ 2 % but loss > 3 %) | — | yes | — |
| Freeze authority (RPC) | none or allowlisted (USDC, USDT) | — | present |
| Mint authority (RPC) | none | present | — |
| `is_honeypot` | "no" | "unknown" without exit evidence | "yes" |
| Token-2022 `transferHook` | none / inactive | active or activatable | — |
| Token-2022 `permanentDelegate` | none | present | — |
| Token-2022 `nonTransferable` | none | — | present |
| Unknown Token-2022 extension | — | present | — |
| Token-2022 transfer fee | ≤ 3 % | 3–10 % | > 10 % |
| Top 10 holders (CoinGecko, Beta) | ≤ 50 % or SOL / USDC / USDT | > 50 % | — |
| Data age: quote ≤ 60 s, price / pool ≤ 15 min, token info ≤ 7 days | within | stale / unknown / unavailable | — |

## Evidence

Live numbers: **https://agentguard-gate.vercel.app/api/evidence/stats** (and the "Evidence" section of the site).

**Method.** Every 30 minutes (UTC) Mallory runs one of two jobs. At :00 it makes 5 new decisions: 3 tokens from `new_pools` (reserve $2k–$500k) and 2 from `trending_pools`, each a $250 USDC → token buy intent. At :30 it measures each earlier decision once its follow-up is due, at 6, 24 and 48 hours. Mallory never trades: `ALLOW` → "would proceed (no trade executed)", `BLOCK` → "aborted", `MANUAL_CONFIRM` → "awaiting human".

A token counts as **collapsed** if its pool liquidity fell ≥ 50 % since the decision, **or** there is no sell route, **or** the $250 round-trip loss is > 50 %. If none of the three can be measured, the follow-up counts as *unavailable*, not as collapsed. A timeout or 429 is never read as "no route". Collapse rate = collapsed / measurable, shown **per decision group side by side** (ALLOW vs MANUAL_CONFIRM vs BLOCK) rather than as a claim about one group.

Snapshot: **2026-12-15 13:11 UTC**, 202 decisions (first 2026-12-13 11:08 UTC, last 2026-12-15 13:01 UTC). Each cell is collapse rate (collapsed / n), n = measurable follow-ups; no follow-up was unavailable.

| Group | Decisions | 6 h (collapsed / n) | 24 h (collapsed / n) | 48 h (collapsed / n) |
|---|---|---|---|---|
| ALLOW | 11 | 0.0 % (0/11) | 0.0 % (0/9) | 0.0 % (0/2) |
| MANUAL_CONFIRM | 47 | 46.2 % (18/39) | 42.3 % (11/26) | 75.0 % (3/4) |
| BLOCK | 144 | 66.7 % (84/126) | 67.1 % (53/79) | 87.5 % (7/8) |

**Stricter views.** The main definition has two weak spots, so `/evidence/stats` also re-reads the same follow-ups three stricter ways, each rate with its `n`:

- `liquidity_only`: collapsed = pool liquidity fell ≥ 50 %, nothing else. Sell route and round-trip loss are ignored.
- `excl_no_route_at_decision`: leaves out decisions that were blocked for "no sell route". For those tokens, a "no route" follow-up only repeats the decision, so counting it would be circular.
- `by_source`: the same rates split by pool source (`new` vs `trending`). The two sources differ a lot (fresh launches vs established pools), so a mixed rate can mostly reflect where tokens came from.

Same snapshot (2026-12-15 13:11 UTC):

| View | Group | Decisions | 6 h (collapsed / n) | 24 h (collapsed / n) | 48 h (collapsed / n) |
|---|---|---|---|---|---|
| Liquidity only | ALLOW | 11 | 0.0 % (0/11) | 0.0 % (0/9) | 0.0 % (0/2) |
| Liquidity only | MANUAL_CONFIRM | 47 | 46.2 % (18/39) | 42.3 % (11/26) | 75.0 % (3/4) |
| Liquidity only | BLOCK | 144 | 38.9 % (49/126) | 43.0 % (34/79) | 50.0 % (4/8) |
| Excluding no-route-at-decision (44 BLOCKs left out) | ALLOW | 11 | 0.0 % (0/11) | 0.0 % (0/9) | 0.0 % (0/2) |
| Excluding no-route-at-decision | MANUAL_CONFIRM | 47 | 46.2 % (18/39) | 42.3 % (11/26) | 75.0 % (3/4) |
| Excluding no-route-at-decision | BLOCK | 100 | 51.2 % (44/86) | 53.6 % (30/56) | 75.0 % (3/4) |
| New pools only | ALLOW | 0 | — (n=0) | — (n=0) | — (n=0) |
| New pools only | MANUAL_CONFIRM | 22 | 94.7 % (18/19) | 100.0 % (9/9) | 100.0 % (2/2) |
| New pools only | BLOCK | 134 | 72.4 % (84/116) | 70.8 % (51/72) | 85.7 % (6/7) |
| Trending pools only | ALLOW | 11 | 0.0 % (0/11) | 0.0 % (0/9) | 0.0 % (0/2) |
| Trending pools only | MANUAL_CONFIRM | 25 | 0.0 % (0/20) | 11.8 % (2/17) | 50.0 % (1/2) |
| Trending pools only | BLOCK | 10 | 0.0 % (0/10) | 28.6 % (2/7) | 100.0 % (1/1) |

**How to read this: early evidence, not proof.** Tokens that AgentGuard blocked collapsed far more often than the ones it allowed (6 h: BLOCK 66.7 %, n=126, vs ALLOW 0 %, n=11), and the gap stays under the stricter views (liquidity only: BLOCK 38.9 %, n=126; without no-route BLOCKs: 51.2 %, n=86). But the groups are not directly comparable. All 11 ALLOWs came from trending pools, while 134 of the 144 BLOCKs came from fresh `new_pools` launches, and pool source alone moves the rate a lot (6 h BLOCK: new 72.4 %, n=116, vs trending 0 %, n=10). Within trending pools the 6 h rates are 0 % for every group. The samples are small (the 48 h cells have n ≤ 8), there is no control group, and a decision is not a safety rating. The live endpoint keeps growing every hour.

## Limitations & honesty

- **The gate works at integration level.** An agent that calls Jupiter directly can skip AgentGuard; it protects agents that are wired to ask first.
- **A quote is not an execution guarantee.** Round-trip loss is the estimated instant exit cost at decision time. Prices and liquidity can change a second later.
- **A receipt verifies report integrity, not market data.** It proves the report was not edited after the decision. It does not prove the inputs were right.
- **Early data, small sample.** Mallory started on 13 Dec 2026. Collapse rates rest on about 200 decisions (48 h cells: n ≤ 8) and are reported with their `n`. Read them as early evidence, not proof.
- **Holder data is CoinGecko Beta.** Top holders may include pool or exchange accounts. That rule can only ask for confirmation (`MANUAL_CONFIRM`), never `BLOCK`.
- `ALLOW` is not "safe" and not "buy". AgentGuard labels no token a scam and executes no trades. It is not investment advice.
- Free plans everywhere: Cloudflare Workers Free, the Jupiter free plan (1 request per 2 s, shared by all checks) and Vercel Hobby. Under load, checks hit rate limits, and a quote that times out gives `MANUAL_CONFIRM`, never `ALLOW`.

## Built during the hackathon

Built from scratch during the CoinGecko × Superteam "Long Tail" hackathon (AI Agents track), 7–15 December 2026. No code or UI components were taken from earlier projects. Dependencies are listed in `package.json` and `web/package.json`.

## Attribution & license

- [Data by Coingecko API](https://www.coingecko.com/en/api/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com) (per the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide)).
- Quotes by [Jupiter](https://jup.ag). Mint accounts via Solana RPC (Helius, PublicNode). Receipts on Solana devnet.
- License: [MIT](LICENSE) © 2026 AgentGuard contributors.
