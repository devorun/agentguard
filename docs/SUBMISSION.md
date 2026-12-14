# AgentGuard — submission texts

CoinGecko × Superteam "Long Tail" hackathon, **AI Agents** track.

## Project name
AgentGuard

## One-liner
A deterministic, fail-closed pre-trade gate for Solana AI agents: *your agent can't buy what it can't sell.*

## Short description (≤ 280 characters)
AgentGuard is a fail-closed pre-trade gate for Solana AI agents. Before a USDC→token buy, an agent asks over MCP and gets ALLOW, MANUAL_CONFIRM or BLOCK from real Jupiter buy + sell-back quotes, CoinGecko onchain data and mint checks. Your agent can't buy what it can't sell.

## Long description (≤ 1200 characters)
AI agents can buy tokens they cannot sell. AgentGuard is a deterministic gate that an agent calls before a USDC→token buy on Solana, over MCP or REST. It gets a real Jupiter buy quote and quotes selling the same amount back. No sell route means BLOCK. Round-trip loss, trade size vs pool liquidity (CoinGecko onchain pools), CoinGecko vs Jupiter price deviation, mint/freeze authority, honeypot flag, Token-2022 extensions and data age decide the rest through 19 fixed rules: no LLM, no score. Missing or stale evidence is never ALLOW. Every decision shows the rule, value, limit, source and age, and can be sealed as a SHA-256 Decision Receipt in a Solana devnet memo that anyone can verify. Mallory, a test agent that never trades, checks fresh CoinGecko new and trending pools every hour and measures 6/24/48 h later which tokens collapsed, comparing ALLOW, MANUAL_CONFIRM and BLOCK side by side.

## How do you use Coingecko API?
CoinGecko onchain data drives the decision. For each check: `/onchain/networks/solana/tokens/{mint}/info` (mint/freeze authority, honeypot flag, top-10 holder share, coin id), `/simple/price` (aggregated reference price; unlisted tokens fall back to `/onchain/simple/networks/solana/token_price`) for the price-deviation rule against Jupiter, and `/onchain/networks/solana/tokens/{mint}/pools` (`reserve_in_usd`, volume) for the trade-to-liquidity rule. Mallory picks candidates from `new_pools` and `trending_pools` and measures collapses with `pools/multi`. Data ages are part of the policy. Only derived values are returned, always with "Data by Coingecko API".

## How do you use Solana?
Mainnet, read-only: Jupiter Swap API v2 buy and sell-back quotes (no taker, no swaps) and RPC mint-account reads (mint/freeze authority, SPL Token vs Token-2022, transfer fee, transfer hook, permanent delegate, non-transferable). Devnet: every decision can be sealed as a Decision Receipt. Its SHA-256 hash is written in a Memo transaction signed by a devnet-only key, and anyone can verify it in the browser or with `npm run verify`. A receipt verifies report integrity, not the correctness of market data.

## Links
- Live demo: https://agentguard-gate.vercel.app
- Repository: https://github.com/devorun/agentguard
- MCP endpoint: `https://agentguard-gate.vercel.app/mcp` (`claude mcp add --transport http agentguard https://agentguard-gate.vercel.app/mcp`)
- REST: `POST https://agentguard-gate.vercel.app/api/check`
- Live evidence: https://agentguard-gate.vercel.app/api/evidence/stats
- Example devnet memo (one Mallory cycle, 5 decision hashes): https://explorer.solana.com/tx/26CkU85MTdnv9YspPZW8Uq7bvnmEWzLh2tp76QZeTMqu9sa1gMx95h9Qvo2Hxq8yXKNRGY5tnLFnSV7rpy4KFMsw?cluster=devnet
- Demo video (≤ 3 min): _[video link — added in Prompt 9]_

## X posts (drafts, ≤ 280 characters; links count as 23)

**1. Launch**
> AI agents can buy tokens they can't sell.
>
> AgentGuard: a fail-closed pre-trade gate for Solana agents. Before a buy, the agent asks over MCP → ALLOW / MANUAL_CONFIRM / BLOCK from real buy + sell-back quotes and @coingecko_api data.
>
> https://agentguard-gate.vercel.app
> @superteam Long Tail

**2. The finding: buyable but not sellable**
> Fresh Solana pools, same pattern: Jupiter quotes the buy, but selling the same amount back returns "Failed to get quotes".
>
> A price-only agent buys it. AgentGuard quotes the exit first: no sell route → BLOCK.
>
> Data: @coingecko_api · @superteam
> https://agentguard-gate.vercel.app

**3. Evidence** (headline = the stricter `liquidity_only` view, so a "no sell route" BLOCK cannot count itself; numbers are written in Prompt 10)
> Does a pre-trade gate predict anything? Our test agent Mallory never trades: it checks fresh pools hourly, then re-measures them 6/24/48 h later.
>
> Liquidity -50% in 24 h: BLOCK _[x %]_ (n=_[n]_) vs ALLOW _[y %]_ (n=_[n]_). Early data.
>
> https://agentguard-gate.vercel.app/api/evidence/stats
> @coingecko_api @superteam
