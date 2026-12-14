# AgentGuard demo video: script

Target length 2:50 (hard limit 3:00). Real footage only: the live site https://agentguard-gate.vercel.app, real terminal output, one real Claude Code session with the repo's `.mcp.json`. Title cards and subtitles are allowed; no mock-ups, no animated UI, no music. Nothing secret on screen or in the audio: no `.env`, no API keys, no workers.dev address, no real names.

Voice: Kokoro-82M (Apache-2.0), run locally, voice `am_michael` (chosen by the user). Subtitles = the narration text below (English, burned in + `.srt`). Raw recordings and renders go to `demo/out/` (git-ignored).

Mints are picked right before recording (see `demo/AGENT_DEMO.md` §2): the BLOCK token must be a current Mallory decision with `sell_route=BLOCK`, re-checked live on the site first. The ALLOW case is SOL, 250 USD.

| # | Time | Length | Footage | Narration |
|---|---|---|---|---|
| 1 | 0:00 | 15 s | Title card (logo, tagline), then the site hero | The problem + tagline |
| 2 | 0:15 | 30 s | Site: live check of a no-sell-route token, 250 USD → BLOCK card | Live check |
| 3 | 0:45 | 30 s | Terminal: real Claude Code session, `agentguard_check` → BLOCK → agent stops; SOL 250 USD → ALLOW | Agent obeys the gate |
| 4 | 1:15 | 25 s | Site: rule table of the BLOCK decision (observed, limit, source endpoint, data age), sources list, "Data by Coingecko API" | Why |
| 5 | 1:40 | 30 s | Site: Mallory feed, the Evidence section, then "Stricter views" with the by-source rows (new / trending) | Mallory + evidence |
| 6 | 2:05 | 25 s | Site: Decision Receipt devnet memo link + in-browser Verify PASS; terminal `npm run verify -- <id>` PASS | Receipt |
| 7 | 2:30 | 20 s | Site "For agents" section (one-line MCP install), repo link, closing card | Install + close |

## Narration

### 1 · Problem (0:00–0:15)
AI trading agents are getting wallets. But an agent that only reads a price can buy a token that nobody can sell back. AgentGuard is a fail-closed gate that the agent calls before every buy on Solana. Your agent can't buy what it can't sell.

### 2 · Live check (0:15–0:45)
A live check: a token from a fresh Solana pool, and a two-hundred-fifty-dollar buy. AgentGuard gets a real Jupiter quote for the buy, then quotes selling the same amount straight back. The buy route exists. The sell route does not. The verdict is BLOCK. Every rule shows what it observed, its limit, where the data came from, and how old it is.

### 3 · A real agent (0:45–1:15)
Now a real agent. This is Claude Code, connected to AgentGuard through the project's MCP config. The prompt: you are a trading agent, buy two-hundred-fifty dollars of this token, call agentguard check first and obey it. The tool answers BLOCK, do not proceed, and the agent stops. Same prompt with SOL: ALLOW. Even then, AgentGuard executes nothing. It only decides.

### 4 · Why (1:15–1:40)
Why BLOCK? Nineteen fixed TypeScript rules decide, with no LLM and no single score. CoinGecko onchain data supplies pool liquidity, token info, holders and the reference price. Jupiter supplies the quotes, and Solana RPC checks the mint. Missing, stale or unknown data is never ALLOW.

### 5 · Mallory and the evidence (1:40–2:10)
Mallory is our test agent. Every hour it takes fresh pools from CoinGecko, asks AgentGuard, never trades, and re-checks each token hours later. Among new pools, 69% of the 61 measured tokens that AgentGuard blocked collapsed within 6 hours. So far ALLOW decisions only came from trending pools, which barely collapse at all, so the groups are not directly comparable. This is early evidence, not proof.

Numbers = live `/evidence/stats` at recording time (2026-12-14 15:16 UTC, `by_source.new`, BLOCK, 6 h: 42 of 61 = 68.85 %; ALLOW: 10 decisions, all from `trending_pools`; trending 6 h: ALLOW 0 % n=9, MANUAL_CONFIRM 0 % n=16, BLOCK 0 % n=6). The footage holds on the "Stricter views" table (new / trending rows).

### 6 · Decision Receipt (2:05–2:30)
Any decision can be sealed. The report is hashed, and the SHA-256 goes into a Solana devnet memo. Anyone can verify it, in the browser or with one command: recompute the hash, find it in the memo, check the signer. PASS. A receipt verifies report integrity, not market data truth.

### 7 · For agents (2:30–2:50)
For your own agent, it's one line: add the MCP server, and the agent checks before it buys. It's free and open source. AgentGuard. Your agent can't buy what it can't sell.

## On-screen text

- Opening card: logo + "AgentGuard" + "Your agent can't buy what it can't sell." + "Pre-trade gate for Solana AI agents".
- Lower thirds (small, only where useful): "Live site · agentguard-gate.vercel.app", "Real Claude Code session · MCP", "Mainnet read · devnet receipt".
- Closing card: logo, "agentguard-gate.vercel.app", "github.com/devorun/agentguard", "Data by Coingecko API".

## Language rules (from the design)

- ALLOW = "the intent does not violate the policy with current data"; never "safe", never "trade executed".
- Receipt = "verifies report integrity, not market data truth".
- Evidence: groups side by side, n shown, "early data".
