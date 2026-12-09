# Kafa Takip

iPhone'un ön kamerası veya PC webcam'i ile **kafa takibi**. Veriyi **opentrack**'e gönderir, opentrack de
**TrackIR / FreeTrack** olarak oyunlara iletir: **MSFS 2024 / 2020, Assetto Corsa, ACC, DCS, ETS2/ATS,
iRacing, War Thunder, IL-2, Elite Dangerous** ve TrackIR destekleyen diğer oyunlar.

```
iPhone Safari / PC webcam  →  Kafa Takip  →  UDP 4242  →  opentrack  →  Oyun (TrackIR)
```

- iPhone'a uygulama kurmak gerekmez: programdaki QR kodu okutup Safari'de açmanız yeterli.
- Yüz takip modeli programın içinde gelir, internet gerekmez.
- Yeni sürümleri GitHub'dan **otomatik olarak** bulur ve günceller.

## Kurulum

1. [Releases](../../releases/latest) sayfasından `Kafa-Takip-Kurulum-x.y.z.exe`'yi indirip kurun.
   Windows "bilgisayarınızı korudu" derse: **Ek bilgi → Yine de çalıştır**.
   İlk açılışta Güvenlik Duvarı sorarsa **Özel ağlar**'a izin verin (iPhone bağlantısı için gerekir).
2. [opentrack](https://github.com/opentrack/opentrack/releases/latest)'i kurun ve ayarlayın:
   - **Input:** `UDP over network`, port **4242**
   - **Output:** `freetrack 2.0 Enhanced`
   - **Options → Shortcuts:** `Center` için bir tuş (oyunda bakışı sıfırlar)
   - **Mapping:** eğrilerle hassasiyet (yaw ~3x, pitch ~2x iyi bir başlangıç)

## Kullanım

1. **Kafa Takip**'i açın.
2. **iPhone:** aynı Wi-Fi'de, iPhone kamerasıyla ekrandaki QR kodu okutun → Safari'de açılır.
   "Bu bağlantı gizli değil" uyarısında **Ayrıntıları Göster → bu web sitesini ziyaret et**, sonra kameraya izin verin.
   **veya PC kamerası:** "PC kamerasını başlat" düğmesine basın.
3. opentrack'te **Start** → oyunu açın, oyunda TrackIR'ı etkinleştirin.

### Oyun ayarları
- **MSFS 2024 / 2020:** Ayarlar → Kontroller/Kamera → TrackIR açık (kokpit görünümünde çalışır).
- **Assetto Corsa:** Content Manager → Ayarlar → Assetto Corsa → Kontroller → TrackIR açık.
- **ACC:** TrackIR'ı kendiliğinden algılar.
- Desteklemeyen oyunlar: opentrack Output → `Mouse emulation`.

## Sorun giderme

| Sorun | Çözüm |
|---|---|
| iPhone sayfayı açamıyor | Aynı ağda mısınız? Güvenlik Duvarı'nda Kafa Takip'e izin verin. |
| Yön ters | Takip sayfasındaki "Ters çevir" kutuları veya opentrack → Options → Output → Invert. |
| Titreme | "Yumuşatma"yı artırın / opentrack eğrilerine ölü bölge ekleyin. |
| Gecikme | Yumuşatmayı azaltın, telefonu 5 GHz Wi-Fi'ye bağlayın. |
| Yüz bulunamadı | Yüzünüz ışıklı olsun, arkanızda güçlü ışık olmasın. |

## Geliştirici: yeni sürüm yayınlama

```powershell
npm version patch      # 1.0.0 -> 1.0.1, commit + etiket oluşturur
git push --follow-tags # GitHub Actions kurulumu derleyip Release'e koyar
```
Kurulu programlar açılışta (ve 6 saatte bir) yeni sürümü indirip "Yeniden başlat ve güncelle" düğmesi gösterir.
