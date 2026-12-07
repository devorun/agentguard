# İlerleme
## Prompt 1 — Proje temeli + veri katmanı
- [x] A Git + belgeler
- [x] B İskelet + boş .env (kullanıcı doldurur)
- [x] C check-env
- [x] D Veri adaptörleri
- [x] E smoke-data
- [x] F Rapor

### Prompt 1 doğrulanmış veri notları (2026-12-07, canlı cevaplarla)
- CoinGecko network id `solana` doğrulandı (/onchain/networks sayfa 1).
- `reserve_in_usd` null gelebilir (new_pools) → Sourced'da null/unknown, asla 0 değil.
- Token pools listesinde birkaç günlük, reserve_in_usd'si milyar $ görünen havuzlar en üstte olabiliyor; "en derin havuz = max reserve_in_usd" güvenilir değil. Prompt 2'de havuz seçimi kuralı netleştirilmeli.
- token info: `mint_authority` / `freeze_authority` / `is_honeypot` string ("yes" | "no" | "unknown"); yeni tokenlarda `holders.count` null.
- top_holders: varsayılan 10 kayıt; `?holders=40` ile 40 (Beta).
- OHLCV `ohlcv_list` en yeni mum önce: [ts, o, h, l, c, v].
- Jupiter /swap/v2/order (taker yok): `priceImpactPct` kesir (string), `priceImpact` yüzde (number); `otherAmountThreshold` ayrı alan (RFQ'da outAmount'a eşit, slippageBps 0). Rota yoksa HTTP 400 "Failed to get quotes".
- Jupiter: tam kontrol (3 tutar × alım+satış) = 6 istek ≈ 10 s (2 s/istek).
- RPC jsonParsed Token-2022 uzantı adları: `transferFeeConfig` (transferFee değil), `transferHook` (programId null olabilir), `permanentDelegate`; `nonTransferable` adı henüz canlı örnekle görülmedi.
- Yeni pump.fun tokenları Token-2022 (sadece metadataPointer + tokenMetadata).
- Demo hikâyesi canlı veride görüldü: alım quote'u var, geri satış quote'u yok (HTTP 400) — "can't sell" vakası.

## Prompt 2 — Exitability + politika + karar motoru + testler
- [x] A policy/default.json + TASARIM §3.1/§3.2 (cc9deea)
- [x] B src/engine (types, rules, pool-selection, canonical hash, evaluate) (f33b51a)
- [x] C src/evidence/gather.ts (1d02504)
- [x] D tests/engine.test.ts — 29/29 geçiyor (6d753cd)
- [x] E scripts/check.ts — canlı: SOL $1000 ALLOW; satış rotasız token BLOCK; yüksek kayıplı token BLOCK (276f4cb)
- [x] F Belgeler

### Prompt 2 notları
- Komutlar: `npm test`, `npm run check -- <mint> <usd> [--sizes]`, `npm run check -- --list-new`.
- Kontrol başına: 2 Jupiter + 3 CoinGecko + 1 RPC isteği, ≈ 2,1 s. `--sizes` ile 6 Jupiter, ≈ 10 s.
- SOL rotaları çoğunlukla RFQ/prop AMM → havuz seçimi fallback_top_volume (SOL/USDC). Yeni tokenlarda token'a dokunan rota adımı CoinGecko havuzuyla eşleşiyor (routed_pool); pump.fun'da bazen eşleşmiyor (fallback).
- Windows: script'lerde `process.exit()` açık fetch soketleriyle libuv assertion veriyor → kullanılmıyor (`process.exitCode`).
- İstek sayaçları süreç geneli; aynı izolatta eşzamanlı gather'lar sayıları karıştırabilir (Prompt 3'te Worker'da not edilmeli).

## Prompt 3 — REST /check + önbellek + Cloudflare Worker deploy (DEVAM EDİYOR)
- [x] A wrangler + Worker tsconfig + TASARIM §10 (a929a6a)
- [x] B src/worker.ts: GET /health, POST /check, doğrulama, CORS, atıf (73b6772)
- [x] C önbellek (izolat belleği + Cache API, 60 s) + IP başına rate limit (5f241b8)
- [x] D secret'lar stdin ile, deploy: https://agentguard-api.devorun.workers.dev (e7bc72d)
- [ ] E canlı doğrulama — kısmen (44a64f6): /health 200; /check BLOCK adayı BLOCK; tekrar HIT (memory); geçersiz mint 400; rate limit 429 + Retry-After (yaklaşık); ham CoinGecko alanı yok; check:env PASS.
  - ENGEL: public Solana RPC (api.mainnet-beta.solana.com) Cloudflare çıkışını 403 ile engelliyor ("Your IP or provider is blocked") → Worker'da RPC kuralları MANUAL_CONFIRM. Kullanıcıdan RPC sağlayıcı kararı bekleniyor.
  - SOL $1000 hem yerelde hem Worker'da MANUAL_CONFIRM: canlı fiyat sapması %2,5 (CoinGecko onchain ~61,2 $ vs Jupiter ~59,6 $), gerçek veri.
  - Cache API (edge) katmanı henüz HIT vermedi; HIT'ler izolat belleğinden.
- [ ] F belgeler + README API bölümü

## Sıradaki
Prompt 3 E/F'yi bitir (RPC kararından sonra).
