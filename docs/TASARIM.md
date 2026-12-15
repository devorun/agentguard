# AgentGuard — Tasarım Belgesi

## 1. Hackathon
- CoinGecko × Superteam "Long Tail", AI Agents track. https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/
- Son tarih: 15 Aralık 2026 23:59 UTC (resmî). Kazananlar 22 Aralık.
- Teslim: public GitHub repo, canlı demo linki, en fazla 3 dakikalık video, README (kurulum adımları, boş .env.example, "How CoinGecko API is used", "How Solana is used", 2–4 screenshot/GIF).
- Diskalifiye: sızan key, uydurma sonuç, aynı projeyi birden fazla track'e sokmak. Slide/mock-up/konsept kabul edilmez; çalışan build şart.
- Bu hackathon'un diğer başvurularına bakılmaz.
- CoinGecko key'i ve verisi paylaşılmaz, yayınlanmaz, satılmaz; birden fazla key alınmaz; rate limit aşılmaya çalışılmaz. Ham veri public repoya girmez (fixtures/ ignore'da).
- Atıf: CoinGecko verisi gösterilen her yerde brand.coingecko.com/resources/attribution-guide'a uyulur; sabit metin uydurulmaz.
- Jüri ölçütleri: kullanışlılık, CoinGecko verisinin ürünü sürmesi, README'den uçtan uca çalıştırılabilirlik, anlamlı Solana kullanımı, net UX, 3 dakikalık hikâye. Track bakışı: ajan kendi başına güvenilir mi, cevapları veriye dayalı mı?

## 2. Ürün
AgentGuard: LLM ajanlarını gerçek veriye bağlayan trade öncesi gate. Bir AI ajanı (ör. Claude) MCP üzerinden işlem niyetini gönderir; AgentGuard gerçek alım/geri satış quote'ları, CoinGecko verisi ve Solana token kontrolleriyle ALLOW / BLOCK / MANUAL_CONFIRM döner; ajan BLOCK'ta durur.
Vaat: "Your agent can't buy what it can't sell."
Due-diligence ajanı, token tarayıcı ya da fiyat kontrol aracı DEĞİLDİR. Fiyat sapması sadece kontrollerden biridir.

## 3. Karar motoru
- Deterministik TypeScript kuralları. Kararda LLM yok; LLM sadece çağıran taraftır. Tek bir risk puanı yok.
- Her karar şunları içerir: tetiklenen kural, gözlenen değer, limit, kaynak endpoint, veri yaşı, policy_version, engine_version.
- Fail-closed: eksik / eski / unknown / timeout asla ALLOW değildir; politikaya göre MANUAL_CONFIRM ya da BLOCK. "AgentGuard does not confuse missing evidence with safe evidence."
- ALLOW'un anlamı: "Niyet, tanımlı politikayı mevcut verilerle ihlal etmiyor." "Token güvenli" denmez. ALLOW "trade executed" diye gösterilmez.

### 3.1 Varsayılan politika
Dosya: policy/default.json (policy_version alanı taşır; policy_hash = canonical JSON'un SHA-256'sı).

| Kural | ALLOW | MANUAL_CONFIRM | BLOCK |
|---|---|---|---|
| Satış rotası (token → USDC quote) | var | — | yok |
| Gidiş-dönüş kaybı | ≤ %3 | %3–10 | > %10 |
| İşlem tutarı / havuz likiditesi | ≤ %2 | %2–10 | > %10 |
| CoinGecko referans fiyatı ↔ Jupiter alım fiyatı sapması (§3.3) | ≤ %2 | %2–5 | > %5 |
| Kaynak çelişkisi: oran ≤ %2 ama kayıp > %3 | — | "sources disagree" | — |
| Freeze authority (RPC esas) | yok ya da izin listesinde | — | var ve izin listesi dışı |
| Mint authority (RPC esas) | yok | var | — |
| is_honeypot | "no" | "unknown" ve çıkış kanıtı yok | "yes" |
| transferHook | yok ya da programId ve authority null | programId dolu ya da authority var | — |
| permanentDelegate | yok | var | — |
| nonTransferable | yok | — | var |
| Bilinmeyen Token-2022 uzantısı | — | var | — |
| transferFeeConfig ücret oranı | ≤ %3 | %3–10 | > %10 |
| İlk 10 holder payı (CG holders.distribution_percentage.top_10) | ≤ %50 ya da muaf varlık (SOL/wSOL, USDC, USDT) | > %50 | — |
| Veri yaşı: quote ≤ 60 sn, fiyat/havuz ≤ 15 dk, token info/holders ≤ 7 gün | sınır içinde | aşılmış / unknown / unavailable | — |

- İzin listesi (sadece freeze authority istisnası): USDC, USDT. İkisinin de freeze ve mint authority'si açık (RPC, 2026-12-07).
- Holder yoğunlaşması kuralı yerleşik varlıklara (SOL/wSOL, USDC, USDT) uygulanmaz; diğer tokenlarda %50 eşiği geçerli. Kuralın reason metni şu notu taşır: "top holders may include pool/exchange accounts (CoinGecko Beta data)".
- Zararsız Token-2022 uzantıları (known_benign): metadataPointer, tokenMetadata. Bunlar dışındaki ve değerlendirilen dört uzantı dışındaki her uzantı MANUAL_CONFIRM.
- CoinGecko "unknown" (mint/freeze): RPC kesin cevap verdiyse RPC esas alınır, "unknown" çelişki sayılmaz; RPC yoksa MANUAL_CONFIRM.
- is_honeypot = "unknown": RPC'de karşılığı yok. Başarılı satış quote'u ve ALLOW sınırı içinde round-trip kaybı doğrudan çıkış kanıtı sayılır ve kural geçer; yoksa MANUAL_CONFIRM. "yes" her zaman BLOCK.
- Birleştirme: herhangi bir BLOCK → BLOCK; yoksa herhangi bir MANUAL_CONFIRM → MANUAL_CONFIRM; yoksa ALLOW.

### 3.2 Havuz seçimi (likidite oranı için)
- Likidite oranı = işlem tutarı / seçilen havuzun CoinGecko reserve_in_usd'si.
- Seçim: Jupiter alım quote'unun routePlan'inde hedef token'a dokunan adım(lar)ın swapInfo.ammKey'i CoinGecko havuz adresleriyle eşleştirilir ("routed_pool"). Birden fazla eşleşen adım varsa en yüksek oran (en temkinli) kullanılır.
- Rota RFQ ise ya da ammKey CoinGecko'da yoksa: en yüksek 24 saatlik hacimli havuz ("fallback_top_volume").
- En yüksek reserve_in_usd ASLA tek başına seçim kriteri değildir (Prompt 1'de birkaç günlük havuzlarda milyar $ görünen reserve_in_usd gözlendi).
- Seçim yöntemi karara yazılır. Havuz bulunamazsa ya da reserve_in_usd null ise oran unknown → MANUAL_CONFIRM.

### 3.3 Referans fiyat (fiyat sapması kuralı için)
- Token info'da `coingecko_coin_id` varsa referans = CoinGecko aggregated `/simple/price?ids=<id>&vs_currencies=usd&include_last_updated_at=true`; veri yaşı `last_updated_at`'ten gelir (reference = "aggregated").
- Yoksa (listelenmemiş token) onchain `/onchain/simple/networks/solana/token_price/<mint>`; reason: "unlisted token: onchain reference, observed time unknown" (reference = "onchain_fallback"). Token info alınamazsa da bu yola düşülür; o durumda age_token_info kuralı zaten MANUAL_CONFIRM verir.
- Aggregated fiyat alınamazsa onchain'e düşülmez: fiyat unavailable → MANUAL_CONFIRM.
- Gerekçe (2026-12-07, kullanıcı kararı): onchain wSOL fiyatı, reserve'ü sahte görünen (1,84 milyar $) yeni bir havuzun donmuş fiyatıyla birebir aynıydı (61,21 $ vs aggregated 59,54 $, Jupiter 59,59 $). Seçilen havuzun fiyatı döngüsel olurdu (quote'un geçtiği havuzla kıyas) ve sahte fiyatı yakalayamazdı. Eşikler değişmedi.

## 4. Exitability (ana farklılaştırıcı)
- 100 / 1.000 / 10.000 $ için: USDC → token alım quote'u, dönen token miktarıyla token → USDC geri satış quote'u. loss% = (in − out) / in × 100.
- Quote alınamazsa UNAVAILABLE (değer uydurulmaz).
- Quote fiyatı ile slippage eşiği (otherAmountThreshold vb.) ayrı alanlardır, karıştırılmaz.
- Quote bir yürütme garantisi değildir; raporda "anlık tahmini çıkış maliyeti" olarak adlandırılır.

## 5. Kaynak eşlemesi
- CoinGecko (pro-api, onchain): likidite (reserve_in_usd), hacim, OHLCV, fiyat, token info (mint_authority, freeze_authority, is_honeypot, holders, gt_score), top_holders (Beta, Solana'da en fazla 40). Beta ve "unknown" değerler güvenli sayılmaz.
- Jupiter Swap API v2: GET https://api.jup.ag/swap/v2/order, taker YOK (sadece quote). Header x-api-key. Ücretsiz plan: 2 saniyede 1 istek. Önbellek şart.
- Solana RPC (mainnet, sadece okuma): mint parse (mintAuthority, freezeAuthority, Token mı Token-2022 mi, extensions). CoinGecko ile yetki çapraz kontrolü.
- Token-2022: sadece transferFee, transferHook, permanentDelegate, nonTransferable değerlendirilir. Bilinmeyen uzantı ya da hook → MANUAL_CONFIRM. Hiçbir tokena "scam" etiketi konmaz.

## 6. Ağlar ve makbuz
- Mainnet sadece okunur (CoinGecko, Jupiter, RPC). Devnet sadece Decision Receipt (memo) içindir. UI ve README'de iki ağ ayrı gösterilir.
- Decision Receipt: canonical JSON (snapshot + kaynak durumları + policy hash + engine sürümü + karar) → SHA-256 → devnet memo. "Rapor bütünlüğünü doğrular, piyasa verisinin doğruluğunu değil."
- Gate entegrasyon seviyesindedir: Jupiter'i doğrudan çağıran bir ajan AgentGuard'ı atlayabilir. README bunu saklamaz.

### 6.1 Decision Receipt doğrulamaları (Prompt 6, 2026-12-13)
| Konu | Doğrulanan | Kaynak |
|---|---|---|
| Memo program | `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` (Memo v2): devnet ve mainnet'te executable, sahibi `BPFLoader2111…` (yükseltilemez yükleyici). Resmî JS istemcisi `@solana-program/memo@0.16.0` artık `Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH` ("Memo v4", Pinocchio) adresini kullanıyor; o program `BPFLoaderUpgradeab1e…` sahipli, yani yükseltilebilir. Belgelerdeki log örnekleri MemoSq… | https://www.solana-program.com/docs/memo , https://github.com/solana-program/memo , getAccountInfo canlı (devnet + mainnet) |
| Memo boyutu | "an unsigned instruction can support single-byte UTF-8 of up to 566 bytes"; sınır sabit bayt değil compute (UTF-8 doğrulama + imzacı doğrulama + log); geçersiz UTF-8 → hata. Hesap verilirse hepsi işlemin imzacısı olmalı | https://www.solana-program.com/docs/memo |
| İşlem boyutu | legacy / v0 işlem en fazla 1232 bayt (`LEGACY_TRANSACTION_SIZE_LIMIT = 1232` @solana/kit 8.6.0; v1 4096). solana.com/docs sayfaları bu tarihte 429 döndü | node_modules/@solana/transactions/dist/types/transaction-size-limits.d.ts |
| @solana/kit | 8.6.0 (npm). İmza Web Crypto Ed25519 ile ("Kit uses the primitives built-in to JavaScript's Web Crypto API"); desteklenen çalışma ortamı tablosunda "Cloudflare workerd v1.20230419.0". Özel anahtar `createKeyPairSignerFromPrivateKeyBytes` → kaynakta `importKey("pkcs8", …)` | https://www.solanakit.com/docs/advanced-guides/keypairs , https://github.com/anza-xyz/kit |
| Workers Web Crypto | Ed25519: sign/verify, generateKey, importKey, exportKey var; "Cloudflare will not support raw import of private keys" → pkcs8 içe aktarma (kit'in yolu) uygun | https://developers.cloudflare.com/workers/runtime-apis/web-crypto/ |
| Canlı Workers denemesi | `wrangler dev --remote` (Cloudflare kenarı, deploy yok, geçici dosya silindi): kit `generateKeyPairSigner` + `signBytes` + `verifySignature` → doğrulandı | 2026-12-13 ölçüm |
| Devnet RPC (Workers'tan) | public `https://api.devnet.solana.com` → HTTP 403 "Your IP or provider is blocked from this endpoint" (mainnet'teki gibi). Helius devnet (`devnet.helius-rpc.com`, mevcut Helius anahtarı) → 200; `getGenesisHash` = `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` (devnet), memo programı executable. Yerelden public devnet çalışıyor (verify ve airdrop oradan) | 2026-12-13 ölçüm |
| Genesis hash'leri | devnet `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, mainnet `5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d` | getGenesisHash canlı (public devnet / mainnet) |
| Helius Free | "Monthly Credits 1M", "RPC Rate Limit 10 req/s"; plan tablosu devnet'i ayrıca LaserStream için anıyor, standart devnet RPC URL formatı belgede bulunamadı → canlı deneyle doğrulandı | https://www.helius.dev/docs/billing/plans.md |
| Devnet airdrop | faucet.solana.com: "Maximum of 2 requests every 8 hours", GitHub girişi limiti artırır; sayfa ajanların faucet'i kullanmamasını, CLI'yi (`solana airdrop`) öneriyor → web faucet'i yalnızca kullanıcı kullanır. RPC `requestAirdrop` limiti B adımında canlı ölçülür | https://faucet.solana.com |

Kararlar (Decision Receipt):
- Program: Memo v2 `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`. Gerekçe: yükseltilemez yükleyicide, belgelerdeki 566 bayt sınırı ona ait. Memo talimatına hesap eklenmez (imzasız memo); imzacı işlemin fee payer'ı olan AgentGuard makbuz adresidir ve verify bunu işlemin ilk imzacısından kontrol eder.
- Bağımlılık: yalnız `@solana/kit@8.6.0` (exact). Memo talimatı elle kurulur (program adresi + UTF-8 veri, hesap yok); `@solana-program/memo` eklenmez.
- Memo biçimi: `agentguard:v1:<cycleId>:<hash1>,<hash2>,...` (ASCII). Kodda üst sınır 566 bayt (8 hash'e kadar sığar), ama bir memo'ya en fazla 6 hash girer, fazlası ayrı memo'ya bölünür. Gerekçe (devnet simülasyonu, varsayılan 200.000 CU): 1 hash 34.498 CU, 5 hash (353 B) 125.457 CU, 8 hash (548 B) 193.830 CU → 6 hash ≈ %25 pay. Cron'un 5 kararı tek memo'ya girer. Tek /check makbuzu: `agentguard:v1:check-<id>:<hash>`.
- Devnet RPC (Worker): Helius devnet URL'i Worker secret'ı `RECEIPT_RPC_URL` (`.env`'deki Helius URL'inden host değiştirilerek türetilir, stdin ile yüklenir). Yerel script'ler (airdrop, verify) anahtarsız public devnet kullanır; verify için anahtar gerekmez.
- Mainnet koruması: `sendTransaction`'dan önce (1) RPC host'unda "mainnet" geçiyorsa reddedilir, (2) `getGenesisHash` devnet genesis'ine eşit değilse reddedilir (izolat başına önbellek). İkisinden biri tutmazsa işlem gönderilmez, hata döner.
- İmza anahtarı: `RECEIPT_SIGNER_KEY` (32 bayt Ed25519 özel anahtar, base64) yalnız Worker secret'ı; bellekte üretilip stdin ile yüklenir, yazdırılmaz/diske yazılmaz. Repo'da yalnız public adres sabiti var; Worker anahtardan türettiği adres sabitle eşleşmezse göndermez.
- Durum: `memo_status` = pending | confirmed | failed. Gönderilip onaylanmayan ya da gönderilemeyen makbuz pending kalır ve :30 çalışmasında önce imza durumu sorulur, gerekirse yeniden gönderilir; 3 başarısız denemeden sonra failed.
- "Decision Receipt verifies report integrity, not the correctness of market data." metni makbuz cevabında ve README'de aynen yer alır.

## 7. Ajanlar ve kanıt
- Mallory: test ajanı. Gerçek havuzlar için trade niyeti üretir, AgentGuard'a sorar, BLOCK'ta durur. Token tarayıcı ürünü değildir. İşlem yapmaz: ALLOW → "would proceed (no trade executed)" (`proceed`), BLOCK → "aborted" (`aborted`), MANUAL_CONFIRM → "awaiting human" (`awaiting_human`).
- Sapma (2026-12-13, kullanıcı onayı): Mallory şimdilik MCP üzerinden değil, aynı Worker'ın scheduled handler'ı içinde karar motorunu ve evidence gatherer'ı doğrudan çağırır (kendine HTTP isteği yok). MCP Prompt 5'te gelir.

### 7.1 Mallory döngüsü (Prompt 4)
- Cron: tek ifade `0,30 * * * *` (UTC; hesaptaki 5 cron hakkından 1'i). Neden ikiye bölündü: Free planda çağrı başına 50 dış subrequest var; saatlik tek çalışma kalıcı durumda ~65 subrequest ve 40 Jupiter isteği isterdi (§10).
  - :00 çalışması = yeni kararlar. :30 çalışması = vadesi gelen takipler.
- Yeni kararlar (her :00'da 5 havuz):
  - 3 yeni havuz: `new_pools` (sayfa 1'den başlayıp en fazla 3 sayfa), `reserve_in_usd` null değil ve 2.000–500.000 $ arası, mint daha önce kontrol edilmemiş.
  - 2 trending havuz: `trending_pools`, mint daha önce kontrol edilmemiş, `reserve_in_usd` null değil (takipte %50 likidite düşüşü ölçülebilsin diye), stablecoin ve SOL hariç.
  - Kontrol edilen mint = havuzun base token'ı; base token SOL/wSOL ya da stablecoin ise havuz atlanır. Aynı çalışmada bir mint bir kez.
  - Niyet: USDC → token alım, 250 $. gatherEvidence + evaluate, sonuç D1'e (`decisions`).
- Takip: kararın 6., 24. ve 48. saatinde (vadesi gelen ilk :30 çalışmasında; gerçek ölçüm zamanı `measured_at`'e yazılır). En eski vade önce.
  - Ölçüm: karar anındaki havuzun güncel `reserve_in_usd`'si (tek `pools/multi` çağrısı, 30 adrese kadar) + taze 250 $ gidiş-dönüş quote'u (alım + satış, karardakiyle aynı yöntem). Alım rotası yoksa satış rotası, karar anında alınan token miktarının satış quote'uyla belirlenir.
  - "Collapsed": likidite karar anına göre ≥ %50 düştü VEYA satış rotası yok (Jupiter 400 "Failed to get quotes") VEYA gidiş-dönüş kaybı > %50.
  - Kriterlerden biri ölçülüp doğruysa collapsed = true; üçü de ölçülüp hiçbiri doğru değilse false; aksi halde collapsed = null ve status = `unavailable` (collapsed SAYILMAZ). Timeout / 429 / 5xx satış rotası yok sayılmaz.
- Bütçe: çalışma başına en fazla 30 Jupiter isteği (public /check ile paylaşılan ücretsiz plan); cron Jupiter isteklerini 4 s'de 1 gönderir (kotanın yarısı, /check'e pay kalır; 30 istek ≈ 2 dk, 15 dk sınırının içinde). Dış subrequest'ler 50'nin altında tutulur (tekrar denemeler dahil). Bütçe biterse kalan iş sonraki çalışmaya kalır. Her havuz bağımsız: bir hata döngüyü durdurmaz. Çalışma sonunda istek sayıları ve süre loglanır.
- D1'e ham CoinGecko cevabı girmez: sadece karar, kural sonuçları (id + sonuç + türetilmiş değer), aksiyon ve takip ölçümleri.
- Raporlama: ALLOW / MANUAL_CONFIRM / BLOCK gruplarının collapse oranları (collapsed / ölçülebilen) yan yana; tek grupla iddia kurulmaz. Unavailable sayısı ayrı gösterilir.
- Dürüst ayrımlar (Prompt 9, kullanıcı isteği): /evidence/stats ana alanları korur ve aynı takipleri üç sıkı görünümle de verir, her oranın yanında n (ölçülebilen): `liquidity_only` (çöktü = yalnız likidite ≥ %50 düştü; rota ve kayıp hariç, n = iki reserve değeri de olan takipler), `excl_no_route_at_decision` (karar anında `sell_route` kuralı BLOCK olan kararlar hariç; onların "rota yok" takibi döngüsel), `by_source` (new / trending ayrı). Hesap saf fonksiyonda (`src/evidence/stats.ts`), D1'den yalnız türetilmiş satırlar okunur.
- Demo: Claude, MCP üzerinden AgentGuard'ı çağırır (ücretsiz, kullanıcının aboneliğiyle). Simülasyon ya da hata enjeksiyonu her yerde "SIMULATION" etiketi taşır.
- Önceki projelerden alınan kod ya da UI bileşenleri README'de açıkça belirtilir.

## 8. Kapsam dışı
Gerçek swap, kararda LLM, tüm Token-2022 uzantıları, RPC ile holder taraması, özel Solana programı, çok sayfalı dashboard, birden fazla test ajanı, Phantom, Telegram.

## 9. Prompt planı
1. Proje temeli + veri katmanı doğrulaması
2. Exitability + politika dosyası + fail-closed karar motoru + test matrisi
3. REST /check + önbellek + Cloudflare Worker deploy
4. Mallory cron döngüsü + karar kaydı (kanıt verisi birikmeye başlar)
5. MCP aracı + Claude demo akışı
6. Decision Receipt + devnet memo + verify komutu
7. Web paneli (karar ekranı, kaynaklar, makbuz doğrulama, atıf) — yeni özellik ekleme burada biter
8. Kanıt istatistiği + README + screenshot'lar + son sızıntı kontrolü
(+ 4–6 düzeltme prompt'u)

## 10. Altyapı (ücretsiz)
Cloudflare Workers Free plan (2026-12-07'de resmî dokümanlardan doğrulandı; sayfa güncelleme tarihleri 2026-11/12).

| Konu | Free plan değeri | Kaynak |
|---|---|---|
| İstek limiti | 100.000 / gün, gece yarısı UTC sıfırlanır; aşılınca Error 1027 | https://developers.cloudflare.com/workers/platform/limits/ , https://developers.cloudflare.com/workers/platform/pricing/ |
| CPU süresi | HTTP isteği başına 10 ms; fetch beklemesi CPU sayılmaz, süre (wall-clock) limiti yok; aşılırsa Error 1102 | https://developers.cloudflare.com/workers/platform/limits/ |
| Subrequest | istek başına 50 (Cache API çağrıları da bu kotadan); eşzamanlı giden bağlantı 6 | https://developers.cloudflare.com/workers/platform/limits/ |
| Bellek | izolat başına 128 MB | https://developers.cloudflare.com/workers/platform/limits/ |
| Worker boyutu | 64 MiB sıkıştırılmamış | https://developers.cloudflare.com/workers/platform/limits/ |
| Cache API | Free sütununda var (nesne ≤ 512 MB, istek başına 50 çağrı); içerik sadece o veri merkezinde, çoğaltılmaz. Belge "custom domain'lerde işlevsel" diyor, workers.dev için açık bir ifade yok → canlı test edilir | https://developers.cloudflare.com/workers/runtime-apis/cache/ , https://developers.cloudflare.com/workers/platform/limits/ |
| Rate limiting | Workers Rate Limiting binding (`[[ratelimits]]`, period 10 ya da 60 s); yaklaşık, her Cloudflare lokasyonunda ayrı sayar, eventually consistent. Sayfada plan kısıtı yazmıyor → deploy'da doğrulanır | https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/ |
| Cron Trigger sayısı | hesap başına 5 (Worker başına değil). Hesapta 2026-12-13'te 1 kullanımda (AgentScore'un `agentscore-worker`'ı, `* * * * *`; salt okunur API sorgusuyla sayıldı, dokunulmadı) | https://developers.cloudflare.com/workers/platform/limits/ |
| Cron çalışma süresi | CPU: Cron Trigger başına 10 ms (fetch/D1 beklemesi sayılmaz); wall time: zamanlanmış çağrı başına en fazla 15 dk | https://developers.cloudflare.com/workers/platform/limits/ |
| Cron subrequest | çağrı başına 50 dış subrequest (Free); iç servislere (D1 vb.) 1.000 | https://developers.cloudflare.com/workers/platform/limits/ |
| Cron zamanı | UTC; cron ekleme/değiştirme 15 dk'ya kadar yayılır, bu sürede tetiklemeler kaçabilir | https://developers.cloudflare.com/workers/configuration/cron-triggers/ |
| D1 (Free) | 5 milyon satır okuma/gün, 100.000 satır yazma/gün (00:00 UTC sıfırlanır; aşılınca sorgular hata döner), toplam 5 GB, veritabanı başına 500 MB, 10 veritabanı, çağrı başına 50 sorgu (batch = 1 sorgu) | https://developers.cloudflare.com/d1/platform/pricing/ , https://developers.cloudflare.com/d1/platform/limits/ |

Kararlar:
- Worker adı `agentguard-api`, `*.workers.dev` üzerinde (custom domain yok, ücretsiz). Mevcut hiçbir Worker / Pages / D1 / KV / secret'a dokunulmaz.
- Bir /check ≈ 6 subrequest (2 Jupiter + 3 CoinGecko + 1 RPC), `sizes` ile ≈ 10; artı en fazla 2 Cache API çağrısı → 50 sınırının çok altında. İş çoğunlukla ağ beklemesi olduğu için 10 ms CPU sınırına yalnız JSON parse + hash girer.
- Önbellek: anahtar = mint + amountUsd + sizes, TTL 60 s (politikadaki quote yaşı sınırı). İki katman: izolat belleği + Cache API. Cevap başlığı `x-agentguard-cache: HIT|MISS`, `x-agentguard-cache-layer: memory|edge|inflight`.
  - Cache API'nin workers.dev'de çalışıp çalışmadığını dokümanlar açıkça söylemiyor (yalnız custom domain'lerin "functional cache operations"a sahip olduğu yazıyor). Canlı deneyle doğrulandı (2026-12-07): yeni versiyon deploy edilip izolat belleği boşken aynı istek 60 s içinde `layer=edge` HIT döndü. Cache API veri merkezine yereldir.
- Mint hesabı (RPC) izolat belleğinde mint başına 10 dk tutulur; sadece başarılı okumalar. Sourced'ın fetchedAt'i korunur, raporlanan yaş dürüst kalır.
- RPC sırası (2026-12-08, kullanıcı kararı): birincil = Helius (anahtar içeren URL, Worker secret `SOLANA_RPC_URL`); 429, 5xx ya da timeout/ağ hatasında yedek = anahtarsız PublicNode (`SOLANA_RPC_FALLBACK_URL`, wrangler.toml [vars]). Yedek varken birincilde 429 beklemeden yedeğe geçilir. İkisi de başarısızsa mint verisi unavailable → MANUAL_CONFIRM (fail-closed). `sources`'taki mint_account satırında `rpc: primary | fallback` görünür; URL ve anahtar hiçbir cevapta, logda ya da hata metninde yer almaz (hata metinleri maskelenir).
- PublicNode ücretsiz uç noktası paylaşımlı Cloudflare IP'lerinde zaman zaman 429 döndürüyor (2026-12-07'de görüldü); bu yüzden yalnızca yedek.
- Solana RPC: public `api.mainnet-beta.solana.com` Cloudflare çıkışını HTTP 403 ile engelliyor ("Your IP or provider is blocked from this endpoint"). Worker Helius (birincil) + PublicNode (yedek) kullanır; yerel script'ler .env'deki SOLANA_RPC_URL'i (varsayılan public RPC) kullanmaya devam eder.
- Kota koruması: IP başına dakikada 10 /check (rate limiting binding; Free planda deploy edildi ve çalışıyor). Sayaç yaklaşık ve gecikmeli senkronlanıyor: canlıda 429 ilk olarak ~13–15. istekte geldi. Binding yoksa izolat içi sayaç kullanılır; bu sayaç izolatlar arasında paylaşılmaz. Limit aşılırsa 429 + Retry-After: 60.
- Jupiter ücretsiz planı (2 s'de 1 istek) izolat içinde sıraya konur; farklı izolatlar aynı anda Jupiter'e gidebilir → 429/timeout olursa karar zaten MANUAL_CONFIRM (rota yok sayılmaz).
- Anahtarlar Worker secret'ı olarak stdin ile yüklenir; wrangler.toml'da sır yok. `.wrangler/` git'te ignore.
- API ham CoinGecko cevabı döndürmez: karar, kural sonuçları, gerekçe için türetilmiş değerler (kayıp %, oran %, sapma %, yaş), kaynak başına durum (`sources`: status, HTTP kodu, süre; içerik yok) ve atıf alanı.

## 11. MCP (Prompt 5)
Belgelerden doğrulandı (2026-12-13):

| Konu | Doğrulanan | Kaynak |
|---|---|---|
| Güncel MCP sürümü | `2026-07-28` ("The current protocol version is 2026-07-28"); adı verilmiş daha yeni taslak yok | https://modelcontextprotocol.io/specification/versioning |
| Streamable HTTP | Tek endpoint, POST zorunlu; 2026-07-28'de protokol oturumu ve GET stream kaldırıldı (stateless); POST cevabı `application/json` ya da `text/event-stream` (istemci ikisini de desteklemek zorunda); bildirim → 202; eski revizyon GET/DELETE → 405; `MCP-Protocol-Version` başlığı her POST'ta | https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http |
| Origin | "Servers MUST validate the Origin header"; geçersiz Origin → 403 | aynı sayfa |
| Resmî TS SDK | v2 = `@modelcontextprotocol/server` (v1 `@modelcontextprotocol/sdk` sadece bakım dalı); `createMcpHandler(factory)` web-standart `fetch(Request) → Response`, "the handler holds nothing between requests"; Workers'ta doğrudan mount edilir | https://github.com/modelcontextprotocol/typescript-sdk , docs/serving/http.md |
| Cloudflare önerisi | `agents/mcp/server` içindeki `createMcpHandler` (aynı SDK v2 üzerine sarmalayıcı); "stateless ... so the server needs no Durable Object or session" | https://developers.cloudflare.com/agents/guides/remote-mcp-server/ , https://developers.cloudflare.com/agents/api-reference/mcp-handler-api/ |
| Claude Code | `claude mcp add --transport http <name> <url>`; proje kapsamı `.mcp.json` → `{"mcpServers":{"<name>":{"type":"http","url":"..."}}}`; proje sunucuları kullanılmadan önce etkileşimli onay ister (`claude mcp reset-project-choices` ile sıfırlanır) | https://code.claude.com/docs/en/mcp |

Seçim ve gerekçe:
- Paket: yalnız resmî SDK `@modelcontextprotocol/server@2.5.0` (exact). Bağımlılıkları: `@modelcontextprotocol/core`, `zod`, `@opentelemetry/api` (SDK'nın kendi bağımlılıkları; kodumuz zod'u doğrudan import etmez). Cloudflare'in `agents` paketi KULLANILMAZ: aynı SDK handler'ını sarar, ama yanında Durable Object/WebSocket odaklı çok sayıda bağımlılık getirir; stateless sunucu için gereksiz.
- Uç nokta: `/mcp`, SDK'nın `createMcpHandler`'ı ile. Modern (2026-07-28) trafik + varsayılan `legacy: "stateless"` (2025 revizyonlu istemciler `initialize` ile bağlanabilsin diye; her istek taze sunucu, oturum kimliği üretilmez, GET/DELETE → 405). `responseMode: "json"` (SSE yok; ara bildirim üretmiyoruz). Durable Object, KV, oturum deposu YOK.
- Her istekte factory taze `McpServer` kurar; IP ve env factory'ye kapanışla verilir.
- Origin: başlık varsa ve Worker'ın kendi origin'i değilse 403 (spec MUST). Origin göndermeyen istemciler (Claude Code, CLI) etkilenmez. Kimlik doğrulama yok (public, salt-okunur karar; kota korumasıyla).
- Araçlar: `agentguard_check` (mint, amountUsd, sizes) ve `agentguard_evidence` (girdi yok). Girdi şeması JSON Schema (`fromJsonSchema`), doğrulayıcı /check'in `validateCheck`'i (tek doğrulama kaynağı).
- Aynı motor + aynı önbellek: `agentguard_check` /check'in önbellek yolunu (izolat belleği + Cache API + coalesce, 60 s, aynı anahtar) kullanır.
- Aynı rate limit: her `tools/call` (iki araç da) `CHECK_LIMITER` binding'inden `check:<ip>` anahtarıyla bir hak harcar → /check ile MCP birlikte IP başına 10/dk (yaklaşık). `initialize` / `tools/list` sayılmaz. Limitte araç sonucu `isError: true` + "Retry after 60 seconds" metni (+ `retryAfterSeconds` alanı); LLM bunu okuyup bekleyebilir.
- Hatalar MCP standardında: protokol hataları JSON-RPC hata kodlarıyla (SDK), araç yürütme hataları (geçersiz girdi, rate limit, kanıt toplama hatası) `isError: true` araç sonucu olarak.
- Çıktı: okunur metin + `structuredContent` (karar, talimat satırı, tetiklenen kurallar ve gerekçeleri, gözlenen değer/limit, veri yaşları, referans fiyat türü, ağ bilgisi, atıf). Talimat satırı: BLOCK → "Do not proceed.", MANUAL_CONFIRM → "Ask the human before proceeding.", ALLOW → "May proceed; no trade was executed by AgentGuard." Ham sağlayıcı alanı yok; her cevapta "Data by Coingecko API".
- Free plan: MCP isteği de bir Worker isteği (100k/gün, 10 ms CPU); bir `agentguard_check` ≈ /check kadar subrequest. Canlıda 1102 (CPU) görülürse raporlanır.

## 12. Panel (Prompt 7)
- Konum `web/` (ayrı package.json). Vite 8 + React 19 + TypeScript; UI kütüphanesi yok, kendi CSS'imiz (`web/src/styles.css`, CSS değişkenleri). Tek sayfa; Yayın: Prompt 7'de Workers statik varlıkları (Worker `agentguard-web`, Prompt 9'da silindi), Prompt 8'den beri Vercel (§12.1).
- Veri: yalnız canlı Worker API'si (`/check`, `/evidence/recent`, `/evidence/stats`, `/evidence/receipt/:id`, `/health`). Sitede anahtar yok. Kural tablosunda gözlenen değer MCP ile aynı türetme (`derivedObserved`): CoinGecko fiyatı / reserve değeri gösterilmez; yalnız sapma %, oran %, seçim yöntemi.
- Ortak kod: `src/engine/canonical.ts`, `src/receipt/receipt.ts` (parseMemo, adres sabitleri, recomputeHash, RECEIPT_WORDING), `src/mcp/format.ts` (INSTRUCTION, derivedObserved) panel tarafından doğrudan import edilir, kopyalanmaz.
- Tema: sıcak koyu. Zemin `#17120e` (espresso/kömür), yüzeyler `#1d1712`–`#2c241c`, metin `#f3ece2`, ikincil `#b8aa97`, soluk `#a09382` (zemin üstünde ≥ 4,5:1). Soğuk renk yok. ALLOW + marka = lime `#b6f24a`, MANUAL_CONFIRM = amber `#f5b03d`, BLOCK = sıcak kırmızı `#ff5d47`. Solana göndermesi yalnız "mainnet read" (lime) / "devnet receipt" (amber) rozetleri; Solana ve CoinGecko logoları yok.
- Tipografi: başlık/gövde Space Grotesk, sayı/hash/adres JetBrains Mono; ikisi de açık lisanslı, Bunny Fonts CDN'inden (Google Fonts uyumlu, izleme yok); sistem fontu yedekli.
- Logo: 16×16 piksel ızgarada "AG" monogramı + amber durum pikseli, `web/public/logo.svg` tek kaynak: site logosu ve favicon doğrudan bu dosya; sosyal önizleme `og.png` (1200×630) `npm run og` ile bu dosyadan üretilir (logo değişirse yeniden çalıştırılır).
- Hareket: yalnız ince geçişler (karar kartı yükselişi, ilerleme çubuğu); `prefers-reduced-motion` saygı görür.
- Dil kuralları: "Token is safe" yok; ALLOW = "intent does not violate the policy with current data", asla "trade executed"; makbuz = "verifies report integrity, not market data truth". Veri gösteren her bölümde "Data by Coingecko API" → coingecko.com/en/api.
- Görsel kontrol: Playwright 1.66 + Chromium, tarayıcılar `web/node_modules` içinde (`PLAYWRIGHT_BROWSERS_PATH=0`), AppData'ya yazılmaz.
- Sapma (2026-12-13, kullanıcı kararı): panel Cloudflare Pages yerine ayrı bir `agentguard-web` Worker'ında, yalnız statik varlıklarla (Worker kodu yok, Free plan) yayınlanır. Neden: `agentguard.pages.dev` başka bir hesaba ait ve pages.dev kullanıcının ağında erişilemiyor (yerel DNS çözmüyor, Cloudflare IP'sine bağlantı zaman aşımı); workers.dev erişilebilir. (Prompt 8'de yerini Vercel aldı, §12.1; `web/wrangler.toml` ve `web/public/_headers` kaldırıldı, başlıklar `vercel.json`'da.)
- /evidence/recent satırları salt-okunur `id`, `memo_status`, `memo_signature` taşır (kullanıcı onayı, 2026-12-13): akıştaki makbuz linki ve "Verify" için. Ham veri eklenmez.

### 12.1 Public adres + proxy (Prompt 8, 2026-12-13)
- Public adres: **https://agentguard-gate.vercel.app** (Vercel Hobby, ücretsiz). `agentguard.vercel.app` başka bir hesaba ait (HTTP 402 `DEPLOYMENT_DISABLED`); kullanıcı `agentguard-gate`'i seçti. vercel.app kullanıcının ağından erişilebiliyor (pages.dev'in aksine).
- Vercel projesi repo kökünde: `vercel.json` (kurulum `cd web && npm ci`, build `cd web && npx vite build`, çıktı `web/dist`, güvenlik başlıkları + CSP), tek fonksiyon `api/proxy.ts` (Node.js runtime, web-standart `fetch` handler). `.vercelignore` izin listesiyle yalnız `api/`, `web/` (node_modules, dist, screenshots, scripts hariç), `src/`, `package.json`, `vercel.json` yüklenir; `.env`, fixtures, `.wrangler` yüklenmez. Yerel `vercel build` Windows'ta symlink EPERM verdiği için build Vercel'de yapılır (`vercel deploy --prod`).
- Yönlendirme: `/api/<yol>` → Worker `/<yol>` (`/api` öneki atılır, query aynen), `/mcp` → Worker `/mcp`. Metod, gövde ve gerekli başlıklar (content-type, accept, origin, user-agent, mcp-protocol-version, mcp-session-id, last-event-id) korunur; cevap gövdesi ve başlıkları (hop-by-hop ve content-encoding/length hariç) aynen döner. Worker adresi kodda değil, Vercel ortam değişkeni `AGENTGUARD_API_ORIGIN`.
- İstek sınırı: proxy istemci IP'sini Vercel'in koyduğu `x-vercel-forwarded-for` / `x-real-ip` / `x-forwarded-for`'dan alır (Vercel dışarıdan gelen XFF'yi ezer: https://vercel.com/docs/headers/request-headers) ve `X-AgentGuard-Client-IP` + gizli `X-AgentGuard-Proxy-Key` ile iletir. Worker (`src/proxy-trust.ts`) bu IP'ye yalnız anahtar sabit zamanlı karşılaştırmada (iki tarafın SHA-256 özeti, bayt bayt XOR) eşleşirse ve değer IP biçimindeyse güvenir; aksi halde `CF-Connecting-IP`. Anahtar `npm run proxy:key` ile bellekte üretilir, Worker secret'ı `AGENTGUARD_PROXY_KEY` ve Vercel ortam değişkeni (Secret tipi, pull'da görünmez) olarak stdin ile yüklenir.
- Public URL'ler: Worker `[vars] PUBLIC_API_BASE = "https://agentguard-gate.vercel.app/api"`; makbuz cevaplarındaki `url` alanı bununla üretilir (kullanıcı onayı). Önbellek anahtarı Worker'ın kendi origin'iyle kalır.
- MCP Origin: Worker'ın kendi host'una ek olarak `PUBLIC_API_BASE`'in host'u kabul edilir (kullanıcı onayı); proxy Origin'i aynen iletir. Diğer Origin'ler 403.
- Panel API'yi göreli `/api` ile çağırır (aynı origin; CSP connect-src `'self'` + public devnet RPC). API Worker'ının workers.dev adresi iç kullanım için çalışmaya devam eder. Eski panel Worker'ı `agentguard-web` 2026-12-14'te silindi (Prompt 9, kullanıcı onayı; yalnız o Worker, başka kaynağa dokunulmadı).

### 12.2 Site v2 (Prompt 10A, 2026-12-15)
- Amaç: araç sayfası yerine akan bölümlü ürün sitesi (tek sayfa). Kimlik aynı: sıcak koyu zemin, lime / amber / sıcak kırmızı, piksel AG logosu, Space Grotesk + JetBrains Mono; soğuk renk, CoinGecko/Solana logosu yok.
- Sistem: 8 px aralık ölçeği (`--s-1` 8 … `--s-16` 128), tip ölçeği (`--fs-xs` 12 … `--fs-xl` 24, `--fs-h2` clamp 32–52, `--fs-h1` clamp 42–80), içerik genişliği 1200 px, bölümler arası 128 px (mobil 80). Kartlar: 20 px köşe, yumuşak kenar + iç parıltı (`--glow`); zeminde çok hafif 32 px piksel ızgarası (üstte, maskeyle sönümlenir).
- Hareket: yalnız CSS + IntersectionObserver (`.reveal` → `.in`), bağımlılık yok; `prefers-reduced-motion`'da reveal hiç açılmaz (`html.reveal-on` eklenmez). Üst menü sabit; kaydırınca bulanık yarı saydam zemin.
- Bölüm sırası: menü → hero (canlı SOL $250 /check kartı) → canlı metrik şeridi (/evidence/stats) → sorun ("A quote is not an exit", 3 kart, her biri Mallory'nin gerçek bir kararına bağlı) → nasıl çalışır (4 adım, SVG) → canlı check → ajanlar için (sekmeli kod) → kanıt (Mallory + istatistik + sıkı görünümler) → makbuz doğrulama → SSS → altbilgi.
- Veri kuralı değişmedi: sitedeki her sayı canlı API'den; sahte sayaç, müşteri logosu, alıntı yok. Veri gösteren her bölümde "Data by Coingecko API".
