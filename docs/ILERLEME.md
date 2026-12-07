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

## Sıradaki
Prompt 3 — REST /check + önbellek + Cloudflare Worker deploy (bkz. docs/TASARIM.md §9)
