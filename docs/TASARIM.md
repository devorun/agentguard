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

## 7. Ajanlar ve kanıt
- Mallory: test ajanı, MCP üzerinden niyet gönderir, BLOCK'ta gerçekten durur. Cloudflare Cron ile her döngüde az sayıda yeni havuzu kontrol ettirir. Token tarayıcı ürünü değildir.
- Kanıt: kararlar saklanır, teslimden önce aynı havuzların likiditesine yeniden bakılır. Örnek iddia: "BLOCK verdiğimiz havuzların %X'i 5 gün içinde likiditesinin yarısını kaybetti." Mallory döngüsü en geç 4. prompt'ta çalışmaya başlar.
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
