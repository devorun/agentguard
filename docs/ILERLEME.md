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
- [x] D secret'lar stdin ile, deploy: Worker `agentguard-api` (workers.dev iç adresi: docs/DEVIR.md) (e7bc72d)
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

## Prompt 5 — MCP aracı + Claude demo akışı
- [x] A Doğrulama + tasarım: TASARIM §11, `@modelcontextprotocol/server@2.5.0` (b5aca07)
- [x] B POST /mcp, `agentguard_check` + `agentguard_evidence`, testler (c9a88ce)
- [x] C `.mcp.json` + demo/AGENT_DEMO.md (133b83d)
- [x] D Deploy + `npm run smoke:mcp` canlı doğrulama (bc98b13)
- [x] E README MCP bölümü + belgeler

### Prompt 5 kararlar ve canlı sonuçlar (2026-12-13)
- Yaklaşım: resmî SDK v2'nin `createMcpHandler`'ı, Worker'da doğrudan (stateless; her istek taze McpServer; oturum/DO/KV yok). Cloudflare'in `agents` paketi kullanılmadı (aynı SDK'yı sarar, gereksiz bağımlılık). MCP spec güncel sürümü 2026-07-28; 2025 istemcileri (`initialize`) SDK'nın stateless legacy yoluyla. Kaynaklar TASARIM §11.
- Paket boyutu: `@modelcontextprotocol/server` 7,3 MB unpacked (+ `core` 1,4 MB, `zod` 7,7 MB, `@opentelemetry/api` 2,3 MB; hepsi SDK bağımlılığı). Worker bundle 808,7 KiB / gzip 167,7 KiB; startup 90 ms.
- Girdi doğrulama: araç içinde `/check`'in `validateCheck`'i + bilinmeyen anahtar reddi; hata → `isError` sonuç (atıflı, "No decision was made"). Yayınlanan JSON Schema yalnız modele yol gösterir.
- MCP çıktısında `price_deviation` yalnız deviationPct + reference, `trade_to_liquidity` yalnız ratioPct + seçim yöntemi + dex (CoinGecko fiyatı / reserve değeri düşürülür). `sources` sadece role/provider/status.
- Rate limit: her `tools/call` (iki araç) `CHECK_LIMITER`'dan `check:<ip>` ile bir hak; /check ile ortak. Canlı: 15. çağrıda `isError rate_limited`, "Retry after 60 seconds" (yaklaşık sayaç, /check'teki 13–15 ile aynı).
- Önbellek ortak: MCP'den sonra aynı /check isteği `HIT memory` döndü.
- Origin: varsa ve Worker host'u değilse 403; GET /mcp → 405 (SDK).
- `npm run smoke:mcp` (canlı, 11:27 UTC): initialize 200 (protocol 2025-11-25, 150 ms); notifications/initialized 202; tools/list 2 araç (35 ms); SOL 250 $ → ALLOW (2,4 s, MISS); 7QEq…pump 250 $ → BLOCK (2,2 s, MISS; sell_route=BLOCK, trade_to_liquidity=BLOCK, price_deviation=BLOCK); agentguard_evidence (121 ms; ALLOW 1 / MC 0 / BLOCK 4, son 5); ham alan taraması temiz; GET 405. ALL PASS.
- CPU (wrangler tail): MCP çağrıları 1–3 ms; yeni izolatın ilk isteğinde bir kez 21 ms (hata/1102 yok).
- Cron yeni sürümde çalıştı (wrangler tail): 11:30 UTC `0,30 * * * *` → followups, 219 ms, 0 dış istek (vadesi gelen takip yok), outcome ok. Tail'deki 24 olayın hepsi ok, exception yok.
- /health, /check, /evidence/stats, /evidence/recent canlı 200. check:env PASS, testler 64/64, iki typecheck temiz.
- Modern (2026-07-28) yol birim testte değil, SDK'ya bırakıldı; smoke 2025-11-25 `initialize` ile.

## Prompt 6 — Decision Receipt + devnet memo + verify
- [x] A Doğrulama + kurallar: TASARIM §6.1, CLAUDE.md devnet anahtar istisnası, `@solana/kit@8.6.0` (b5449ad)
- [x] B Makbuz anahtarı (bellekte, stdin secret) + fonlama (58cef93; airdrop RPC'den olmadı, kullanıcı faucet'ten 10 SOL gönderdi)
- [x] C Kanonik makbuz JSON + SHA-256, migration 0002, cron :00 memo + :30 retry (f822e61)
- [x] D GET /evidence/receipt/:id, `receipt: true` (/check + MCP), /health bakiye, `npm run verify` (5e1003b; 6 hash/memo düzeltmesi daa356a)
- [x] E Deploy + canlı doğrulama
- [x] F Belgeler: README "Decision Receipts (devnet)", ILERLEME, DEVIR

### Prompt 6 canlı sonuçlar (2026-12-13)
- Migration 0002 uzak D1'e 12:02 UTC'de (12:00 cron'undan sonra) uygulandı; Prompt 6 öncesi 10 kararın makbuzu yok (NULL, endpoint 404 "predates").
- Bundle 992,7 KiB / gzip 207,1 KiB (Prompt 5: 808,7 / 167,7; +184 KiB, kit + makbuz kodu), startup 49–65 ms. `@solana/kit` 8.6.0: 3,97 MB unpacked; node_modules'a ~30 MB (kit'in 43 alt paketi).
- Devnet RPC (Worker): Helius devnet (`RECEIPT_RPC_URL` secret). Public devnet Workers'a 403.
- /check `receipt:true` (SOL 250 $): ALLOW, makbuz c1 confirmed ~5 s; memo `agentguard:v1:check-1:<hash>`, 257 bayt işlem, 31.999 CU, ücret 0,000005 SOL. Explorer'da memo, fee payer ve "Finalized" görüldü: https://explorer.solana.com/tx/326Q8R7r5vmB7q75v196PQh2sEfVVyqvxWzwBSSTAuGNQ5AVmjhCwuYeDugUHrAQkB6MngkUVw6PyxhJVRMWpz2a?cluster=devnet
- MCP `agentguard_check` `receipt:true` → c2 confirmed, verify PASS. Aynı IP'den 4. makbuz → `rate_limited` ("3 receipts per IP per hour"), karar yine döndü (/check ve MCP).
- Memo compute (devnet simülasyonu): 1 hash 34.498 CU, 5 hash 125.457, 8 hash 193.830 / 200.000 → memo başına en fazla 6 hash (daa356a).
- Mallory decisions döngüsü (secret korumalı geçici yol, 12:06 UTC; yol kaldırıldı, yeniden deploy, `MALLORY_TRIGGER_TOKEN` silindi, commitlenmedi): 5 karar (BLOCK 2, MANUAL_CONFIRM 2, ALLOW 1), tek memo, cycle `20261213T1206Z`, 5 hash confirmed. Dış istek: Jupiter 10 + CoinGecko 17 + RPC 5 + devnet 4 = **36** (sınır 50; karar bütçesi 40 + makbuz payı 6). Memo işlemi: https://explorer.solana.com/tx/26CkU85MTdnv9YspPZW8Uq7bvnmEWzLh2tp76QZeTMqu9sa1gMx95h9Qvo2Hxq8yXKNRGY5tnLFnSV7rpy4KFMsw?cluster=devnet
- `npm run verify -- 11` ve `-- 14` → PASS (hash memo'da, fee payer = makbuz adresi, err=null). Tamper: c1'de `decision`, 11'de `derived.round_trip_loss.value` yerelde değiştirildi → `--receipt-file` ile FAIL ("recomputed hash is in the memo").
- receipt_json ham alan taraması temiz (coingeckoUsd / reserveUsd / jupiterImpliedUsd yok); 19 kural, ~5 KB.
- /health: receipts.configured true, balance 9,99998 SOL, low false.
- CPU (wrangler tail): soğuk izolatta `receipt:true` /check 29 ms, MCP 23 ms; ılık 4–6 ms; elle tetiklenen decisions çalışması 53 ms CPU / 40 s wall; hepsi `ok`, 1102 yok. Free planın 10 ms sınırı aşıldığı hâlde istek kesilmedi. Yerel ölçüm: makbuz işi soğukta ≈23 ms (çoğu kit'in ilk tx imzası 18 ms), ılıkta ≈6 ms. Risk olarak izlenir.
- check:env PASS (6 secret değeri + anahtar materyali desenleri: 64 sayılık keypair dizisi, atanmış RECEIPT_SIGNER_KEY); RECEIPT_SIGNER_KEY .env'de yok. Secret listesi: COINGECKO_API_KEY, COINGECKO_PLAN, JUPITER_API_KEY, RECEIPT_RPC_URL, RECEIPT_SIGNER_KEY, SOLANA_RPC_URL. Testler 74/74, iki typecheck temiz.

### Prompt 6 tasarımdan sapmalar / eklemeler
- Memo programı v2 (`MemoSq…`); resmî JS istemcisinin varsayılanı olan yükseltilebilir v4 kullanılmadı, `@solana-program/memo` eklenmedi (talimat elle).
- Memo başına en fazla 6 hash (566 bayt 8 hash'e izin verir; compute payı için).
- /check makbuzları ayrı tablo `check_receipts` (decisions tablosu Mallory'ye özgü: mint UNIQUE, pool/source). Kimlik `c<n>`; kota için IP yalnızca kısaltılmış SHA-256 olarak tutulur, dönmez. IP başına 3/saat'e ek olarak toplam 30/saat sınırı (devnet bakiyesini korur).
- Ek kolonlar: `memo_attempts` (3 denemeden sonra failed), `memo_valid_until` (blockhash süresi dolmadan yeniden gönderme yok), `receipt_cycle`.
- Fonlama RPC airdrop'la olmadı (public faucet kapalı, Helius 500); kullanıcı faucet.solana.com'dan fonladı.

## Prompt 7 — Web paneli (canlı demo sitesi)
- [x] A Kurulum + tasarım sistemi + logo, TASARIM §12 (c33fb7a)
- [x] B Hero + canlı kontrol + karar kartı (2b54671)
- [x] C Mallory akışı + kanıt istatistikleri (ce3806a)
- [x] D Tarayıcıda makbuz doğrulama (4c49407)
- [x] E How it works + For agents + altbilgi (85d9f16)
- [x] /evidence/recent'e salt-okunur `id`, `memo_status`, `memo_signature` (kullanıcı onayı; 24585dc), API yeniden deploy (sürüm f84b6626)
- [x] F Yayın + görsel kontrol (cee32be)
- [x] G Belgeler

### Prompt 7 kararlar ve canlı sonuçlar (2026-12-13)
- Canlı site (Prompt 7): Worker `agentguard-web` (workers.dev; Prompt 8'de yerini https://agentguard-gate.vercel.app aldı) — Pages yerine ayrı Worker (yalnız statik varlık, Free). Neden: `agentguard.pages.dev` başkasına ait ve pages.dev kullanıcının ağında erişilemiyor (yerel DNS çözmüyor, Cloudflare IP'sine bağlantı zaman aşımı); kullanıcı kararı. Yayın `cd web && npm run deploy`.
- Güvenlik başlıkları + CSP (`web/public/_headers`): script/style yalnız self (+ Bunny Fonts), connect-src yalnız API + public devnet RPC. `_headers` dışarı servis edilmiyor (SPA fallback). Playwright'ın satır içi stil enjeksiyonu CSP tarafından reddedildi (beklenen).
- CORS: API `*`; panel origin'inden /check, /evidence/*, /health çalışıyor. Public devnet RPC (`api.devnet.solana.com`) tarayıcıdan çalışıyor (Origin'i yansıtıyor); explorer'a düşme yolu kodda var ama gerekmedi.
- Canlı doğrulama (Playwright, `npm run shots`): SOL 250 $ → ALLOW; Mallory'nin son BLOCK'u 2sVX…pump canlı yeniden → BLOCK (5/19 kural); makbuz 12 → PASS (hash memo'da, imzacı repo sabiti); c1 → PASS; 1 → INCOMPLETE ("predates"). Konsol hatası yok (masaüstü + mobil), yatay taşma yok. Kontrast (WCAG): en düşük çift soluk metin / surface-2 = 5,08 (≥ 4,5).
- Ekran görüntüleri: `web/screenshots/` (desktop-1..7, mobile-1..7; 14 dosya, 4,1 MB). İçerik yalnız public site verisi; check:env PASS.
- Bundle: JS 256 kB (gzip 80 kB), CSS 13 kB.
- Bağımlılıklar (web/, exact): react + react-dom 19.3.1, vite 8.4.2, @vitejs/plugin-react 6.3.1, @types/react 19.3.3, @types/react-dom 19.3.0, playwright 1.66.0. Chromium `PLAYWRIGHT_BROWSERS_PATH=0` ile `web/node_modules` içinde (~980 MB: chromium 682 + headless shell 293 + ffmpeg 4). web/node_modules toplam ~1,05 GB. TypeScript kökten (tsc 7.0.2) kullanılıyor.
- Ortak kod: panel `src/engine/canonical.ts`, `src/receipt/receipt.ts`, `src/receipt/devnet.ts`, `src/mcp/format.ts` modüllerini doğrudan import ediyor (kopya yok); kural tablosunda gözlenen değer `derivedObserved` ile (CoinGecko fiyatı/reserve gösterilmez).
- UX: BLOCK/MANUAL_CONFIRM kartında geçen kurallar "Show the N passing rules" düğmesinin arkasında; ALLOW'da tümü açık. Mobilde tablolar etiketli kartlara dönüşüyor. Akış son 12 karar, 60 sn'de bir yenileniyor.
- frontend-design skill'i bu ortamda yok; tasarım TASARIM §12'ye göre elle yapıldı.
- İlk gerçek zamanlanmış :00 çalışması (makbuzlu), 13:00 UTC (wrangler tail): cron `0,30 * * * *` outcome ok, CPU 44 ms, wall 39,9 s, dış istek 36 (Jupiter 10 + CoinGecko 17 + RPC 5 + devnet 4), 5 karar #16–20 (MANUAL_CONFIRM 3, BLOCK 2), tek memo; 13:01:30'da 5'i de `confirmed`. 1102 yok; tail'deki 48 olayın hepsi ok. CPU Free planın 10 ms sınırının üstünde ama çağrı kesilmedi (Prompt 6'daki risk notu geçerli). `npm run verify -- 18` → PASS.

## Prompt 8 — İsimsiz public adres (Vercel), README, gönderim metinleri, güvenlik denetimi, public repo
- [x] A Vercel ön yüzü + proxy (3fe7022)
- [x] B Public adresler (2796102)
- [x] C README + LICENSE + env.example (a6a7bdb)
- [x] D Gönderim metinleri docs/SUBMISSION.md (13a7e94)
- [x] E Güvenlik denetimi (9cc95c6)
- [x] F Public repo https://github.com/devorun/agentguard + push, GitHub linkleri (5629178)
- [x] G Belgeler

### Prompt 8 E — güvenlik denetimi (2026-12-13, push öncesi)
- Kapsam: `git log -p --all` (56 commit, tek dal), commit mesajları dahil; tarama script'i repo dışında (değer yazdırmaz).
- `.env` gerçek değerleri (COINGECKO_API_KEY, JUPITER_API_KEY, SOLANA_RPC_URL ve içindeki api-key) programatik karşılaştırma: geçmişte yok.
- Desenler: `CG-…` anahtarı 0; PEM özel anahtar 0; 64 sayılık JSON dizi 0; `RECEIPT_SIGNER_KEY=` / `AGENTGUARD_PROXY_KEY=` ataması 0; GitHub/Vercel token 0. `api-key=` değerli tek eşleşme testteki sahte `PRIMARYSECRETKEY…` (tests/rpc-failover.test.ts); diğerleri yer tutucu (`x`, `…`). `x-cg-…-api-key` yalnız başlık adı (src/config.ts). UUID biçimli tek değer wrangler.toml'daki D1 database_id (gizli değil).
- 64 baytlık base58 dizileri: 2 aday, ikisi de keypair değil (secret‖pubkey Ed25519 tutarlılığı yok) → public devnet işlem imzaları (README/ILERLEME'deki explorer linkleri). Public adresler (makbuz imzacısı, memo programı, mint'ler) bulgu değil.
- Hiç izlenmiş yasaklı yol yok: `.env`, `.dev.vars`, `fixtures/`, `node_modules`, `.wrangler`, `.vercel` geçmişte de yok (yalnız boş `.env.example`). `.gitignore`'da `.vercel` var.
- Kimlik: tüm commit'ler `devorun <…@users.noreply.github.com>`; geçmişte yerel yol / kişisel ad / e-posta yok.
- Ekran görüntüleri (web/screenshots, 14 dosya): yalnız public site içeriği (kararlar, public devnet imzaları, imzacı adresi); anahtar, yerel yol, tarayıcı arayüzü yok.
- Bilgi: docs'ta AgentScore adı geçiyor (taşınmadığı ve kaynaklarına dokunulmadığı notları); gizli bilgi değil.
- Sonuç: TEMİZ.

### Prompt 8 kararlar ve canlı sonuçlar (2026-12-13)
- `agentguard.vercel.app` alınmış (HTTP 402 `DEPLOYMENT_DISABLED`); kullanıcı 3 alternatiften `agentguard-gate`'i seçti. Public: site https://agentguard-gate.vercel.app, API https://agentguard-gate.vercel.app/api/*, MCP https://agentguard-gate.vercel.app/mcp, repo https://github.com/devorun/agentguard (public, MIT, main, konular solana / ai-agents / mcp / coingecko / cloudflare-workers / risk-management).
- Vercel Hobby, proje `agentguard-gate` (repo kökü; `vercel.json` + `api/proxy.ts` + `.vercelignore` izin listesi). Yerel `vercel build` Windows'ta symlink EPERM → build Vercel'de (`npm run deploy:web` = `vercel deploy --prod`). Vercel CLI 69.1.0 repo'ya eklenmedi (scratchpad'e kuruldu; `vercel login` Terminal panelinde, kullanıcı tarayıcıda onayladı).
- Vercel ortam değişkenleri: `AGENTGUARD_API_ORIGIN` (Config, Worker adresi; kodda yok), `AGENTGUARD_PROXY_KEY` (Secret). Worker secret'ı `AGENTGUARD_PROXY_KEY` (`npm run proxy:key`, bellekte üretildi, stdin ile iki tarafa; yazdırılmadı, diske yazılmadı). Worker secret listesi: 7.
- Worker yeni sürüm `7e05317b` (+ secret sonrası sürüm): `[vars] PUBLIC_API_BASE`; makbuz `url` alanı public adresle (doğrulandı: `/api/evidence/receipt/c1` → `https://agentguard-gate.vercel.app/api/evidence/receipt/c1`).
- Proxy doğrulaması (canlı): site 200 + CSP/X-Frame başlıkları; `/api/health` 200; `/api/check` SOL 250 $ → ALLOW (cache başlıkları geçiyor); `/api/evidence/recent?limit=3` 3 satır (query korunuyor); `/api/evidence/stats` 200; bilinmeyen yol 404; `/_headers` 404; og.png 200.
- `npm run smoke:mcp` (varsayılan artık public site) → ALL PASS: initialize 200 (2025-11-25), tools/list 2 araç, SOL ALLOW, FR9H…K8A7 BLOCK, evidence, ham alan yok, GET 405.
- MCP Origin: `https://agentguard-gate.vercel.app` → 200, `https://evil.example` → 403.
- İstek sınırı: proxy üzerinden, her istekte farklı sahte `X-Forwarded-For` / `X-Real-IP` / `X-AgentGuard-Client-IP` ile 15 istek → 12.'de 429 (sahte başlıklar dikkate alınmadı; kova istemci IP'si); hemen ardından MCP `tools/call` → `isError` "Retry after 60 seconds" (ortak kova). Worker'a doğrudan, her istekte farklı sahte `X-AgentGuard-Client-IP` + yanlış anahtarla 25 istek → 15.'de 429 (anahtarsız IP'ye güvenilmedi). Sınır yaklaşık ve lokasyon başına (Vercel fra1 çıkışı ile doğrudan istekler farklı Cloudflare lokasyonunda sayılıyor). Farklı istemci IP'leriyle ayrı kova testi yapılamadı (IPv6 yok); mantık birim testte (tests/proxy-trust.test.ts).
- Yerel `wrangler dev`'in anahtarları `.env`'den okuduğu doğrulandı ("Using secrets defined in .env"; SOL → ALLOW, 6 kaynak 200) → README'de yazıldı.
- Ekran görüntüleri public siteden yeniden alındı (`npm run shots`: konsol hatası yok, düşük kontrast yok; SOL ALLOW, Mallory BLOCK, makbuz 12 PASS).
- Testler 79/79, iki typecheck temiz, web build, check:env PASS.
- `agentguard-web` Worker'ı (eski panel, workers.dev) silinmedi, eski build'le çalışıyor; repo'dan `web/wrangler.toml` ve `web/public/_headers` kaldırıldı.

### Prompt 8 tasarımdan sapmalar
- Adres `agentguard.vercel.app` yerine `agentguard-gate.vercel.app` (kullanıcı kararı).
- Proxy `/api` önekini atar (`/api/health` → Worker `/health`); ayrıca `/api/mcp` de `/mcp`'ye gider.
- Varsayılan dal `master` → `main` olarak yeniden adlandırıldı (push öncesi).
- README kanıt tablosunda rakamlar yer tutucu ("updated before submission").

## Prompt 9 — Dürüst kanıt ayrımı + eski Worker'ın silinmesi + demo videosu
- [x] A /evidence/stats sıkı görünümler (`liquidity_only`, `excl_no_route_at_decision`, `by_source`, her oranda n), panel "Stricter views", README + X taslağı 3, testler 85/85, API + site deploy (97918e9)
- [x] B `agentguard-web` Worker'ı silindi; adres 404 / error 1042 (c905158)
- [x] C demo/VIDEO_SCRIPT.md + Kokoro ses örneği (demo/out/voice-sample.wav, repoya girmez); kullanıcı onayladı, ses `am_michael` (250d872, 5426ee3)
- [x] D Görüntü kaydı (`demo/out/`, repoya girmez): site 5 sahne (`site/{hero,check,evidence,verify,agents}.webm` + `site/markers.json`), terminal `term/claude.webm` (gerçek Claude Code oturumu, 1. denemede: BLOCK → ajan durdu, SOL → ALLOW, işlem yok) ve `term/verify.webm` (`npm run verify -- 125` PASS) + `term/markers.json`; seslendirme `voice/scene1..7.wav` + `voice/scenes.json` (am_michael, hız 1,1, toplam 165,6 sn)
- [x] E Kurgu + seslendirme + alt yazı: `demo/video/cards.mjs` (açılış/kapanış kartı, etiketler, thumbnail; Playwright) + `demo/video/edit.mjs` (ffmpeg) + `demo/video/README.md` → `demo/out/agentguard-demo.mp4` (1920x1080, H.264 High 25 fps + AAC 48 kHz stereo, 2:51,9, -16 LUFS), `agentguard-demo.srt` (36 cue), `thumbnail.png` (1280x720); repoya girmez
- [x] F Belgeler + typecheck/test/build/check:env + canlı `/api/evidence/stats` kontrolü + push

### Prompt 9 notlar (2026-12-14)
- Kanıt (14:00 UTC, 122 karar): ana görünüm eski SQL sonucu ile birebir aynı (anlam korundu). Hesap artık saf `src/evidence/stats.ts`.
- TTS: Kokoro-82M (Apache-2.0) + `kokoro` 0.9.4 paketi (Apache-2.0), misaki G2P; repo dışında `C:/Users/<kullanıcı>/agentguard-tools/` (venv 1,2 GB CPU torch, model önbelleği `hf/` 314 MB). Ses: `am_michael` (kullanıcı seçimi; ilk örnek `af_heart` idi), hız 1,1. Script `demo/video/tts.py` (anlatım metnini VIDEO_SCRIPT.md'den okur).
- D yöntemi: site = `node demo/video/record-site.mjs <mint> <receiptId> [sahne]` (Playwright recordVideo 1920x1080, VP9 ~3 Mbps). Terminal = `term-capture.mjs` gerçek komutu çalıştırıp çıktıyı zamanlarıyla kaydeder, `term-render.mjs` xterm.js'te (araç klasöründe, 2,6 MB) gerçek zamanlamayla oynatıp kaydeder; 2,5 sn'den uzun bekleme boşlukları 2,5 sn'ye kısaltılır. Claude: `claude -p` headless + stream-json → `demo/video/agent-view.mjs` (araç çağrısı, araç sonucu ve ajan metni aynen; init olayı/yollar yazılmaz). Ekranda komut `claude ...` olarak görünür (gerçek exe yolu kullanıcı adını içerdiği için).
- Kayıt anı kanıtı (15:16 UTC, `demo/out/stats-at-recording.json`): new BLOCK 6 h %68,85 (42/61); ALLOW 10 kararın hepsi trending; trending 6 h ALLOW %0 n=9, MC %0 n=16, BLOCK %0 n=6.
- Claude Code: masaüstü uygulamasının oturumu dışarıdan çalışan `claude.exe`'ye geçmiyor; kullanıcı `claude auth login` ile ayrıca giriş yaptı (Terminal paneli, 2026-12-14). Çalıştırma ortamında host'un CLAUDE*/ANTHROPIC_BASE_URL değişkenleri temizlenir. Bayraklar: `--mcp-config .mcp.json --strict-mcp-config --tools '' --allowedTools mcp__agentguard__agentguard_check --setting-sources project --disable-slash-commands --no-session-persistence --model sonnet`. Kullanılan: 1 deneme (2 kısa prompt, 8,6 s + 10,2 s).
- Seçilen token: 97dV78gvYxDv5AHCUYcTwJrXuJLyKFU6gFCAUARqpump (Mallory #125, canlı yeniden kontrol BLOCK, sell_route BLOCK); makbuz 125 verify PASS.
- ffmpeg zaten kurulu (Downloads/ffmpeg/bin, PATH'te). Claude Code CLI masaüstü uygulamasının içinde (`claude-code/2.1.345/.../claude.exe`), PATH'te yok.

### Prompt 9 E notları (2026-12-14)
- Sahneler (video zamanı): 1 açılış kartı → hero 0:00–0:19,5 · 2 canlı check, BLOCK 0:19,5–0:45,2 · 3 gerçek Claude Code oturumu (BLOCK → durdu, SOL → ALLOW) 0:45,2–1:15,1 · 4 kural tablosu → kaynaklar + "Data by Coingecko API" 1:15,1–1:39,2 · 5 Mallory → Evidence → Stricter views 1:39,2–2:11,3 · 6 tarayıcıda Verify PASS + `npm run verify -- 125` PASS 2:11,3–2:34,8 · 7 For agents → kapanış kartı 2:34,8–2:51,9.
- Her sahne = anlatım süresi (+ sahne 1'de 0,8 s giriş, diğerlerinde 0,15 s; sonda 0,3 s; kapanış kartı 2,5 s); sahne uzunlukları tam kareye yuvarlanır (concat'ta kayma yok). Görüntü kısa kalırsa son gerçek kare tutulur (tpad): sahne 3 1,9 s, sahne 4 4,6 s, sahne 6 3,8 s. Sahne 3'te iki prompt'un yazma kısmının başı ve bekleme kesildi.
- Görüntü 1706x960'a küçültülüp üste yerleşir; alt yazılar altta site renginde (#17120e) 120 px şeritte (Segoe UI Semibold, libass). İlk denemede alt yazı kutusu sitedeki "Data by Coingecko API" ve by-source satırını kapatıyordu; şerit bunu çözdü. Etiketler (sağ üst, küçük): "Live site · agentguard-gate.vercel.app", "Real Claude Code session · MCP", "Mainnet read · devnet receipt".
- Kontrol: 30+ kare (8'lik paftalar) gözle incelendi; cast dosyaları + SRT'de workers.dev / gerçek ad / yerel yol / .env / anahtar araması temiz. Müzik yok.
- Kanıt (canlı, 2026-12-14 ~16:05 UTC, 128 karar): ana BLOCK 6 h %62,9 (44/70), MC %33,3 (8/24), ALLOW %0 (0/9); liquidity_only BLOCK 6 h %41,4 (29/70); excl_no_route_at_decision (26 karar hariç) BLOCK 6 h %48,0 (24/50); by_source new BLOCK 6 h %68,8 (44/64), MC %100 (8/8), ALLOW yok; trending ALLOW %0 (0/9), MC %0 (0/16), BLOCK %0 (0/6). Video kayıt anı rakamlarını (15:16 UTC: new BLOCK 42/61) söyler.

### Prompt 9 tasarımdan sapmalar
- Terminal sahneleri ekran kaydı değil: gerçek komutun gerçek çıktısı zamanlarıyla yakalanıp xterm.js'te gerçek zamanlamayla oynatıldı; 2,5 s'den uzun bekleme boşlukları 2,5 s'ye kısaltıldı.
- Ekranda komut tam exe yolu yerine `claude ...` olarak görünür (yol kullanıcı adını içeriyor).
- Claude Code TUI yerine headless `claude -p` (TUI başlığı hesap adını gösteriyor); çıktı stream-json'dan aynen yazıldı.
- Sahne 5 anlatımına "of the 61 measured" eklendi (oranın n'si).
- Görüntü 1706x960'a küçültüldü, alt yazılar ayrı şeritte (yukarıda E notları).

## Prompt 10A — Site v2 (ürün kalitesinde yeniden tasarım, 2026-12-15)
- [x] A Tasarım sistemi (8 px aralık, tip ölçeği, kart parıltısı, piksel ızgara, sabit menü, reveal) + TASARIM §12.2 (9dca244)
- [x] B Bölüm 1–5: menü, hero + canlı SOL $250 /check kartı, canlı metrik şeridi, sorun kartları (gerçek Mallory kararlarına bağlı), 4 adımlı SVG akış (6f7ff1f)
- [x] C Bölüm 6–11: canlı check, sekmeli "For agents", kanıt (Mallory + istatistik + sıkı görünümler), makbuz zaman çizelgesi, SSS, altbilgi (4465e3a)
- [x] D Preview deploy + ekran görüntüleri `web/screenshots/v2/` (18 dosya) + düzeltmeler
- [x] E Production (kullanıcı onayı): deployment `agentguard-gate-47bqrwwtg-devorun.vercel.app` → https://agentguard-gate.vercel.app; canlıda `npm run shots` (hero SOL ALLOW, BLOCK yeniden kontrol BLOCK, makbuz 12 PASS, konsol hatası/taşma/düşük kontrast yok), `smoke:mcp` ALL PASS, /api/health·stats·recent 200, CSP aynı; README görüntüleri v2'ye geçti, eski 14 görüntü `web/screenshots/v1/`'e taşındı; push

### Prompt 10A notlar
- Yalnız `web/` değişti (API, Worker, cron, politika, MCP, proxy, vercel.json aynı). Yeni bağımlılık yok. Dev sunucusu `/api`'yi public siteye yönlendirir (vite.config, yalnız dev/preview).
- Preview: https://agentguard-gate-fvqtjy9kz-devorun.vercel.app — Vercel Authentication (Deployment Protection) açık, yalnız giriş yapmış hesap görür. Preview ortamında `AGENTGUARD_API_ORIGIN` yok → preview'da `/api` "proxy not configured" döner (production etkilenmez). Bu yüzden görüntüler aynı production build'inden (`vite build` + `vite preview`, `/api` → canlı public API) alındı: `node scripts/shots.mjs http://localhost:5191 https://agentguard-gate.vercel.app/api`.
- `npm run shots` artık `web/screenshots/v2/`'ye yazar: her görünümde tam sayfa + 8 bölüm; hero SOL ALLOW, Mallory BLOCK yeniden kontrol BLOCK, makbuz 12 PASS; konsol hatası yok, yatay taşma yok, düşük kontrast yok. İki görünüm arasında 62 s beklenir (10 /check/dk sınırı).
- Geri dönüş: önceki production deployment `agentguard-gate-dxik26b8u-devorun.vercel.app` (2026-12-14 14:15 UTC). Komut: `vercel rollback agentguard-gate-dxik26b8u-devorun.vercel.app` (ya da Vercel panelinde o deployment → Promote / Instant Rollback).
- Yan etki (2026-12-15): preview'u kontrol için çalıştırılan `vercel curl` projeye kendiliğinden bir "Protection Bypass for Automation" secret'ı ekledi (değer yazdırılmadı). Kaldırmak için: Vercel → proje → Settings → Deployment Protection → Protection Bypass for Automation → revoke (kullanıcı kararı).
- Hero kartı her açılışta 1 /check harcar (IP başına 10/dk ile ortak); 429'da kart "No decision" + "Try again" gösterir.

## Prompt 10 — Gönderim için son dokunuş (2026-12-15)
- [x] A README: en üstte video linki; Evidence yer tutucuları kaldırıldı, canlı `/api/evidence/stats` (13:11 UTC, 202 karar: BLOCK 144 / MC 47 / ALLOW 11) ana görünüm + liquidity_only + excl_no_route_at_decision (44 BLOCK hariç) + by_source için 6/24/48 h oranları (collapsed / n); dürüst yorum paragrafı ("early evidence, not proof"; ALLOW'ların hepsi trending, gruplar doğrudan karşılaştırılamaz)
- [x] B docs/SUBMISSION.md: video linki, son rakamlar, ekran görüntüsü linki; tek X metni (X ağırlıklı 269 karakter, linkler 23)
- [x] C Kontrol: yer tutucu / TODO / "updated before submission" yok; testler 85/85, typecheck, web build, check:env PASS; diff'te anahtar yok; /api/health 200; push

## Sıradaki
Gönderim: kullanıcı docs/SUBMISSION.md metinleriyle Superteam formunu doldurur (son tarih 15 Aralık 2026 23:59 UTC). Video eski site tasarımını gösterir (README'de not edildi).
