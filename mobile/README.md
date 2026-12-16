# Duraksız — mobil uygulama

Ses kayıtlarındaki konuşma ve sessizlik bölümlerini ayırt eden VAD algoritmasının mobil uygulaması.

## Modlar

- **Sessizlik Kırpıcı** — dosya seç / kaydet → konuşma ve sessizlik dalga formunda gösterilir → "Sessizliği kes" → dinle, orijinalle karşılaştır, WAV olarak paylaş. Kırpılmış kayda doğrudan **hız (0,5x-2x)**, **15 ses tipinden biri** ve tersten çalma uygulanabilir. Bölüm zamanları Audacity etiket dosyası olarak dışa aktarılır. Hassasiyet, en kısa duraksama, bırakılacak boşluk, filtre, adaptif eşik ve **gürültülü ortam modu** (otomatik / her zaman / kapalı) ayarlanabilir; kayıt gürültülüyse mod kendiliğinden devreye girer.
  Kırpıcı sözü yarıda kesmesin diye her konuşma bölümünün sınırı, ses o andaki gürültü seviyesine inene kadar geriye (en fazla 250 ms) ve ileriye (en fazla 350 ms) uzatılır; başa 80 ms, sona 150 ms pay bırakılır ve 400 ms'den kısa duraksamalara dokunulmaz.
- **Ses seviyesi** — telefon mikrofonları sesi kısık kaydeder; tüm kayıtlar, kırpılmış çıktılar, Ses Lab ve oyun sesleri konuşma seviyesi -14 dBFS olacak şekilde otomatik yükseltilir, ileriye bakan bir sınırlayıcı patlamayı önler.
- **Tersine Tahmin** — 2-6 oyuncu. Anlatıcı en fazla 10 sn konuşur (konuşma bitince kayıt kendiliğinden durur), uygulama tersten çalar; tahminci taklit eder, taklidi ters çevrilir, kendi sesini düz duyup cümleyi tahmin eder. Gizli cümle yazılırsa tahmin otomatik puanlanır; taklidin benzerliği MFCC + DTW ile ölçülür.
- **Ses Lab** — 15 ses tipi (Robot, Tavşan, Dev, Bebek, Uzaylı, Canavar, Hayalet, Mağara, Kanyon, Telefon, Eski Radyo, Su Altı, Koro, Megafon, Keçi), 0,5x-2x hız (perdeyi koruyarak ya da korumadan), tersten çalma.
- **Sesli Görüşme** — iki kişi aynı anda bağlanıp konuşur. Biri "Oda aç" ile 6 haneli bir kod alır, diğeri bu kodla katılır. Her iki taraf seçtiği ses tipiyle (15 tipin canlı sürümü) konuşur; ses tipi görüşme sırasında değiştirilebilir ve karşı tarafa anında bildirilir. Ses WebRTC ile doğrudan iki telefon arasında, şifreli gider; kaydedilmez. Sessize alma ve "kendimi duy" seçenekleri vardır. Bir yankı bastırıcı, karşı taraf konuşurken hoparlörden mikrofona sızan sesi kısar; böylece karşı taraf kendi sesini geri duymaz.
- **Canlı analiz** — mikrofondan gelen sesin enerji, ZCR, gürültü tabanı, eşik ve konuşma/sessizlik kararını anlık gösterir.
- **Kayıtlarım** — kaydedilen sesler (IndexedDB), paylaşma, Kırpıcı/Ses Lab'de açma.

Tüm işlemler telefonda yapılır; internet gerekmez, kayıtlar hiçbir yere gönderilmez.

## Sesli görüşme nasıl çalışır?

- İki telefonun birbirini bulması için herkese açık, ücretsiz PeerJS sunucusu (`0.peerjs.com`) kullanılır. Bu sunucu yalnızca bağlantı bilgisini aktarır; ses ondan geçmez.
- Kendi sunucunu kullanmak istersen: `node server/signal.mjs` (ek paket gerekmez), sonra uygulamada Görüşme › Ayarlar › Bağlantı sunucusu alanına `ws://<bilgisayarın-ip>:9000/peerjs` yaz.
- Wi-Fi ve çoğu ev ağında doğrudan bağlanır. Bazı mobil operatörlerde doğrudan bağlantı kurulamayabilir; o zaman ikiniz de Wi-Fi'a geçin ya da Ayarlar'dan bir TURN sunucusu ekleyin.
- Canlı efektler `js/call/live-fx-worklet.js` (AudioWorklet: perde kaydırma, halka modülasyonu, vibrato, tremolo, bit azaltma) ve Web Audio düğümleriyle (filtre, yankı, distorsiyon, koro) yapılır. Hayalet sesindeki "ters yankı" canlı yapılamadığı için normal yankıyla yaklaşıklanır.

**Uygulamayı kurmadan denemek:** https://hasanhuseyinaltann-dotcom.github.io/Sessizlik-Tespiti/ (Chrome'da açıp "Uygulamayı yükle" / "Ana ekrana ekle" denebilir).

## Kurulum

Gerekenler: Node.js 20+, Android için Android Studio (JDK 17+), iOS için macOS + Xcode.

```bash
npm install
npm run android        # android/ klasörünü oluşturur, mikrofon izinlerini ekler, dosyaları kopyalar
npx cap open android   # Android Studio açılır → telefonu bağla → Run (▶)
```

APK almak için Android Studio'da *Build › Build Bundle(s) / APK(s) › Build APK(s)*.

Web dosyalarında (`www/`) değişiklik yaptıktan sonra `npx cap sync` çalıştırın. Uygulama simgesi ve açılış ekranı için: `npm run assets`.

iOS: `npm run ios` → `npx cap open ios` → Xcode'da imzalama ekibini seçip çalıştırın.

### Tarayıcıda denemek

```bash
npm start   # http://localhost:8080
```

Mikrofon yalnızca `localhost` veya `https` üzerinde çalışır.

## Yapı

```
www/
  index.html, css/app.css, fonts/ (Archivo, OFL lisanslı)
  js/app.js                 sekmeler ve ekran geçişleri
  js/modules/               home, trimmer, game, lab, live, library
  js/dsp/                   saf JavaScript sinyal işleme (arayüze bağımlı değil)
    vad.js                  enerji + ZCR, adaptif çift eşik, son işleme, kırpma, akışlı VAD
    spectral.js             gürültülü ortam modu: STFT, minimum istatistik, bant SNR, periyodiklik, lojistik regresyon
    filters.js              biquad filtreler, sıfır fazlı bant geçiren
    stretch.js              WSOLA zaman esnetme, perde kaydırma
    effects.js              15 ses tipi
    similarity.js           MFCC + DTW ses benzerliği, Türkçe metin benzerliği
    worker.js / client.js   ağır işlemleri Web Worker'da çalıştırır
  js/audio/                 kayıt (AudioWorklet), çalma, dosya çözme
  js/call/                  sesli görüşme: canlı efektler, WebRTC oturumu, sinyalleşme
server/signal.mjs           isteğe bağlı kendi sinyalleşme sunucun (ek paket gerekmez)
tests/dsp.test.mjs          Node.js birim testleri (npm test)
scripts/vad_cli.mjs         Python ile tutarlılık testi için komut satırı aracı
scripts/native-permissions.mjs  mikrofon izinlerini Android/iOS projesine ekler
```
