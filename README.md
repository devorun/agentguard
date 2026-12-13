# AgentGuard

Deterministic, fail-closed pre-trade gate for AI agents on Solana: an agent sends a USDC → token buy intent and gets `ALLOW`, `BLOCK` or `MANUAL_CONFIRM`, backed by live CoinGecko onchain data, Jupiter round-trip quotes and Solana mint checks. *Your agent can't buy what it can't sell.*

> Draft — full README (setup, "How CoinGecko API is used", "How Solana is used", screenshots) comes later.

## API (draft)

Base URL: `https://agentguard-api.devorun.workers.dev` (Cloudflare Workers Free plan, mainnet **read-only**: quotes without taker, no signing, no swaps).

### `GET /health`
```bash
curl https://agentguard-api.devorun.workers.dev/health
# {"ok":true,"engine_version":"0.1.0","policy_version":"2026-12-07.1"}
```

### `POST /check`
Body: `{ "mint": "<base58, 32-44 chars>", "amountUsd": 1-100000, "sizes": false }`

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
- Cache: identical `mint + amountUsd + sizes` within 60 s is served from cache; header `x-agentguard-cache: HIT|MISS`.

Evidence log (Mallory test agent, no trades executed): `GET /evidence/stats` (collapse rates of ALLOW / MANUAL_CONFIRM / BLOCK decisions side by side, 6 / 24 / 48 h after the decision) and `GET /evidence/recent?limit=20`.

Data: [Data by Coingecko API](https://www.coingecko.com/en/api/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com) · quotes by Jupiter · mint accounts via Solana mainnet RPC.
