# AgentGuard — Claude Code kuralları
Her oturum önce şunları okur: CLAUDE.md, docs/TASARIM.md, docs/ILERLEME.md.

## Güvenlik ve maliyet
- Ücretli servis yok; ödeme ya da kart isteyen hiçbir hesap veya servis açılmaz, ücretli seçeneğe basılmaz. LLM API'si yok.
- .env ve cüzdan dosyaları açılmaz, yazdırılmaz, loglanmaz. Anahtarlar sadece header ile gönderilir.
- Private key/seed istenmez, kabul edilmez. İmza, gerçek swap ve mainnet işlemi yok; devnet dışında işlem gerekirse önce kullanıcı onayı alınır.
- İstisna (kullanıcı onaylı): yalnızca devnet Decision Receipt imza anahtarı üretilebilir; Worker secret'ı olarak saklanır, yazdırılmaz/diske yazılmaz; mainnet'te asla kullanılmaz.
- Push, PR ya da issue yalnızca kullanıcı isterse açılır. Güvenlik açığı public yazılmaz, kullanıcıya bildirilir.
- Önceki güvenlik araştırmalarına ait hiçbir bulgu, isim ya da detay repoda, README'de veya videoda anılmaz.
- Uydurma yok: endpoint ve alan adı tahmin edilmez, gerçek cevapla doğrulanır.
- Hata ayıklarken önce kök neden bulunur. Dosyalar baştan yazılmaz, sadece değişen kısım değiştirilir.

## Uzun görevler, bağlam ve alt oturumlar
- Her görev alt adımlara bölünür, her alt adım ayrı commit ile biter.
- Bağlam yarıyı geçince yeni alt adıma başlanmaz: commit atılır, docs/ILERLEME.md güncellenir, kullanıcıya yeni görev (alt oturum) önerilir.
- Yeni oturum işe docs/ILERLEME.md'yi okuyarak başlar.
- Her yeni prompt ve bağlam devri için alt oturumu Claude Code önerir; kullanıcı onaylayınca orada devam edilir.
- Tasarım belgesiyle çelişki varsa uygulamadan önce kullanıcıya sorulur.
- docs altındaki belgelerde commitlenmemiş değişiklik varsa durmadan sıradaki commit'e dahil edilir.
- Ödeme ya da kredi kartı isteyen hiçbir hesap veya servis açılmaz, ücretli seçeneğe basılmaz.
