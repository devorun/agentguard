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

## Prompt 3 — REST /check + önbellek + Cloudflare Worker deploy
- [x] A wrangler + Worker tsconfig + TASARIM §10 (a929a6a)
- [x] B src/worker.ts: GET /health, POST /check, doğrulama, CORS, atıf (73b6772)
- [x] C önbellek (izolat belleği + Cache API, 60 s) + IP başına rate limit (5f241b8)
- [x] D secret'lar stdin ile, deploy: https://agentguard-api.devorun.workers.dev (e7bc72d)
- [x] E canlı doğrulama (44a64f6 kaynak durumları, 85a1515 PublicNode + 10 dk RPC önbelleği)
- [x] F belgeler + README API bölümü

### Prompt 3 canlı sonuçlar (2026-12-07, Worker)
- GET /health 200. Geçersiz mint / tutar 400 (açıklamalı), bilinmeyen yol 404.
- SOL $1000: 200, MANUAL_CONFIRM, MISS ~2,3 s; tekrar 60 s içinde HIT (edge) ~0,15 s. Tek tetiklenen kural price_deviation (%2,7) — aşağıdaki kök nedene bakın.
- Yeni pump.fun tokenı $100 (5PJ6…pump): BLOCK — satış rotası yok (Jupiter 400 "Failed to get quotes") + likidite oranı %37.
- Sınırda aday (13N3…pump, $100): MANUAL_CONFIRM (kayıp %8,8, sapma %4,96).
- `sizes: true`: ~15 s, 8 Jupiter isteği; RPC önbellekten (solanaRpc=0). 100/1000/10000 $ SOL kaybı %0,02–0,06.
- Rate limit: yaklaşık; 429 + Retry-After: 60 ~13–15. istekte.
- Ham CoinGecko alanı yok (anahtar taraması). check:env PASS, testler 36/36, iki typecheck temiz.

### SOL fiyat sapması kök nedeni → çözüldü (463e3e9, kullanıcı kararı: aggregated referans; TASARIM §3.3)
- CoinGecko onchain `/onchain/simple/networks/solana/token_price/<wSOL>` = 61.2135 $; bu değer 2026-12-06'da açılmış, reserve'ü 1,84 milyar $ görünen "MONERO / SOL" raydium-clmm havuzunun SOL fiyatıyla birebir aynı ve 90 s boyunca hiç değişmedi (cevapta zaman damgası yok → yaş kuralı fetchedAt'e göre "taze" sayıyor).
- Karşılaştırma: aggregated `/simple/price?ids=wrapped-solana` 59,54 $ (last_updated_at canlı); Jupiter alım 59,59 $; gerçek SOL/USDC havuzları (orca/raydium/meteora) 59,45–59,65 $.
- Sonuç: onchain token fiyatı sahte yüksek-reserve havuzlardan etkileniyor (Prompt 1'de görülen aynı olgu). Uygulama: listelenmiş tokenlarda aggregated /simple/price, listelenmemişlerde onchain fallback; eşikler aynı. Testler 38/38.
- PublicNode bazen 429 dönüyor (paylaşımlı kota) → o istekte Token-2022 kuralları MANUAL_CONFIRM.
- Canlı (Worker, 19:22 UTC): SOL $1000 → ALLOW, MISS ~2,2 s, referans aggregated, sapma %0,055. Listelenmemiş pump.fun tokenı → reference onchain_fallback, BLOCK.

### RPC: Helius birincil + PublicNode yedek (2026-12-08)
- Failover: 429 / 5xx / timeout → yedek; 400 vb. → yedek denenmez; ikisi de başarısızsa fail-closed. Testler tests/rpc-failover.test.ts (stub fetch), toplam 43/43.
- Canlı: SOL $1000 → ALLOW, MISS ~2,3 s, mint_account rpc=primary 200. Cevaplarda RPC URL/anahtar yok. check:env PASS (4 secret değeri taranıyor).

## Prompt 4 — Mallory cron döngüsü + karar kaydı + takip ölçümü
- [x] A Doğrulama + tasarım: TASARIM §7.1, §10 (6761c7d)
- [x] B D1 "agentguard-evidence" + migrations/0001_evidence.sql + store (a1d2a3d)
- [x] C Mallory scheduled handler, bütçe, testler (a6f0af8)
- [x] D GET /evidence/stats, GET /evidence/recent, atıf "Data by Coingecko API" (cac7f82)
- [x] E Deploy + elle tetikleme + canlı doğrulama
- [x] F Belgeler

### Prompt 4 kararlar ve canlı sonuçlar (2026-12-13)
- Kullanıcı kararı (A): tek cron ifadesi `0,30 * * * *`; :00 yeni kararlar, :30 takipler. Neden: Free planda çağrı başına 50 dış subrequest; tek saatlik çalışma kalıcı durumda ~65 subrequest + 40 Jupiter isterdi. Cron Jupiter'e 4 s'de 1 gider (kotanın yarısı). Hesapta cron: 2/5 (AgentScore 1 + AgentGuard 1).
- new_pools'un ilk sayfasında çoğu zaman 2k–500k $ bandında havuz yok (canlı: sayfa 1 → 0, sayfa 2 → 5) → en fazla 3 sayfa okunur.
- Trending havuzlarda da reserve_in_usd null olmamalı (takipte %50 düşüş ölçülebilsin diye). Stablecoin: USDC/USDT mint'i ya da 1 $ ± %2 fiyatlı base token.
- Takip: taze 250 $ gidiş-dönüş; alım rotası yoksa karar anındaki token miktarının satış quote'u. Havuz reserve'leri tek `pools/multi` çağrısıyla (canlı doğrulandı; bilinmeyen adres cevapta yok).
- Elle tetikleme: secret korumalı geçici POST /__mallory/run ile; doğrulamadan sonra yol kaldırıldı, yeniden deploy edildi, MALLORY_TRIGGER_TOKEN secret'ı silindi (secret list: 4 secret). Yol hiç commitlenmedi.
- İlk çalışma (Worker, 11:08 UTC, decisions): 5 karar D1'de; 37 s; istekler Jupiter 10 / CoinGecko 17 / RPC 5 = 32 dış (bütçe 30 Jupiter / 46 subrequest); hata yok. Aynı çalışma HTTP yolunda 10 ms CPU sınırına takılmadı (1102 yok).
  - 3ZMM…pump new BLOCK aborted (satış rotası yok + oran %11,4)
  - 52Q2…pump new BLOCK aborted (kayıp %24,3)
  - 7QEq…pump new BLOCK aborted (satış rotası yok)
  - 3yEa…pump trending ALLOW proceed (kayıp %1,9)
  - Aejo…pump trending BLOCK aborted (oran > %10)
- Followups çalışması (takip vadesi yok): 33 ms, 0 istek. /evidence/recent ve /evidence/stats canlı 200; /check atıfı "Data by Coingecko API". check:env PASS, testler 54/54, iki typecheck temiz.
- Açık: ilk gerçek cron tetiklemesi (11:30 followups, 12:00 decisions) bu oturumda beklenmedi; Cloudflare panelinde Settings → Trigger Events'ten görülebilir. 6 saatlik ilk takipler ~17:30 UTC'de.

## Sıradaki
Prompt 5 — MCP aracı + Claude demo akışı.
