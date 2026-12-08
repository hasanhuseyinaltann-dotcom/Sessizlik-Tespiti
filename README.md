# Ses Kayıtlarında Konuşma ve Sessizlik Bölümlerinin Tespiti

Fırat Üniversitesi Bilgisayar Mühendisliği Tasarım Projesi — Veli Yener, Hasan Hüseyin Altan, Baver Eser

Ses kayıtlarındaki konuşma ve sessizlik bölümlerini otomatik olarak ayırt eden bir Ses Etkinliği Tespiti (VAD) algoritması ve bu algoritmayı kullanan **Duraksız** mobil uygulaması.

| Klasör | İçerik |
|---|---|
| `python/` | VAD algoritması (enerji + sıfır geçiş oranı, adaptif çift eşik, bant geçiren filtre, son işleme), sessizlik kırpma, değerlendirme, deneyler ve testler |
| `mobile/` | **Duraksız** mobil uygulaması (Capacitor ile Android/iOS): Sessizlik Kırpıcı, Tersine Tahmin oyunu, 15 ses tipli Ses Lab, ses efektli iki kişilik Sesli Görüşme, canlı analiz, kayıt geçmişi |
| `docs/raporlar/` | Haftalık raporlar: `onceki/` 1-4. hafta ve gereksinim analizi, `docx/` 5-10. hafta (Word + PDF) |

## Sonuçlar

24 kayıtlık test kümesinde (parametre seçiminde kullanılmadı):

| Yöntem | Doğruluk | Kesinlik | Duyarlılık | F1 |
|---|---|---|---|---|
| Sabit eşik (-45 dBFS) | 0,929 | 0,881 | 0,892 | 0,887 |
| Adaptif eşik + filtre + son işleme | 0,941 | 0,859 | 0,968 | **0,910** |

- Gürültülü kayıtlarda sabit eşiğin F1 skoru 0,47-0,56'ya düşerken önerilen yöntem 20 dB SNR'de 0,90-0,91, 0 dB SNR'de 0,72-0,84 aralığında kalır.
- Sessizlik kırpma, test kayıtlarının süresini ortalama **%57** kısaltır.

Tüm tablo ve grafikler `python/results/` klasöründedir.

## Python (algoritma)

```bash
cd python
pip install -r requirements.txt

# tek kayıt üzerinde
python -m vad kayit.wav                          # konuşma bölümlerini yazdır
python -m vad kayit.wav --plot sonuc.png         # dalga formu + enerji + ZCR grafiği
python -m vad kayit.wav --trim kirpilmis.wav     # sessizlikleri sil
python -m vad kayit.wav --ref kayit.txt          # Audacity etiketiyle karşılaştır (doğruluk, kesinlik, duyarlılık, F1)

# test kümesi ve deneyler (raporlardaki tüm tablo ve şekiller)
git clone https://github.com/Jakobovski/free-spoken-digit-dataset fsdd
python experiments/build_dataset.py fsdd/recordings data/test_set
python experiments/run_experiments.py data/test_set results

# testler (Python-JavaScript tutarlılık testi için Node.js gerekir)
python -m pytest tests
```

Kendi kayıtlarınızı etiketlemek için: Audacity'de kaydı açın, *Düzen › Etiketler › Seçime etiket ekle* ile konuşma bölümlerini işaretleyin, *Dosya › Dışa Aktar › Etiketleri dışa aktar* ile `kayit.txt` olarak kaydedin.

## Mobil uygulama

Ayrıntılar: [`mobile/README.md`](mobile/README.md)

```bash
cd mobile
npm install
npm test                 # DSP birim testleri
npm start                # tarayıcıda dene: http://localhost:8080
npm run android          # Android projesini oluştur (izinler otomatik eklenir)
npx cap open android     # Android Studio'da aç, telefona yükle / APK derle
```
