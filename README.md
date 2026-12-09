# Kafa Takip

iPhone'un ön kamerası veya PC webcam'i ile **kafa takibi**. Oyunlara **TrackIR / FreeTrack** olarak bağlanır:
**MSFS 2024 / 2020, Assetto Corsa, ACC, DCS, ETS2/ATS, iRacing, War Thunder, IL-2, Elite Dangerous** ve
TrackIR destekleyen diğer oyunlar.

```
iPhone Safari / PC webcam / AirPods  →  Kafa Takip  →  (gömülü opentrack)  →  Oyun (TrackIR)
```

- **Ek program kurmak gerekmez:** [opentrack](https://github.com/opentrack/opentrack) programın içinde gelir,
  hazır ayarlarla arka planda (sistem tepsisinde) kendisi açılır ve takibi kendisi başlatır.
- iPhone'a uygulama kurmak gerekmez: programdaki QR kodu okutup Safari'de açmanız yeterli.
- Yüz takip modeli programın içinde gelir, internet gerekmez.
- Yeni sürümleri GitHub'dan **otomatik olarak** bulur ve günceller.

## Kurulum

[Releases](../../releases/latest) sayfasından `Kafa-Takip-Kurulum-x.y.z.exe`'yi indirip kurun.
Windows "bilgisayarınızı korudu" derse: **Ek bilgi → Yine de çalıştır**.
İlk açılışta Güvenlik Duvarı sorarsa **Özel ağlar**'a izin verin (iPhone bağlantısı için gerekir).

## Kullanım

1. **Kafa Takip**'i açın.
2. **iPhone:** aynı Wi-Fi'de, iPhone kamerasıyla ekrandaki QR kodu okutun → Safari'de açılır.
   "Bu bağlantı gizli değil" uyarısında **Ayrıntıları Göster → bu web sitesini ziyaret et**, sonra kameraya izin verin.
   **veya PC kamerası:** "PC kamerasını başlat" düğmesine basın.
3. Oyunu açın, oyunda TrackIR'ı etkinleştirin. Bu kadar.

- **Hassasiyet:** programdaki kaydırıcılarla (varsayılan yaw 3x, pitch 2.5x).
- **Ortalama:** oyundayken **F12** (programdan değiştirilebilir) bakışı sıfırlar.

### AirPods ile kafa takibi (kamerasız)

AirPods Pro / Pro 2 / Max / 3. nesil / 4 içindeki hareket sensörü kullanılır. Apple bu veriyi sadece iPhone
uygulamalarına verdiği için küçük bir **Kafa Takip AirPods** uygulaması gerekir (App Store'da yok, kendiniz yüklersiniz):

1. [Releases](../../releases/latest) sayfasından `Kafa-Takip-AirPods-x.y.z.ipa`'yı indirin.
2. Windows'a [Sideloadly](https://sideloadly.io/) kurun. Apple'ın sitesinden indirilen **iTunes** ve **iCloud**
   (Microsoft Store sürümü değil) gerekir.
3. iPhone'u kabloyla bağlayın, `.ipa`'yı Sideloadly'ye sürükleyin, Apple ID'nizi girip **Start**'a basın.
4. iPhone'da: **Ayarlar → Genel → VPN ve Cihaz Yönetimi** → Apple ID'nize güvenin.
   iOS 16 ve üstünde ayrıca **Ayarlar → Gizlilik ve Güvenlik → Geliştirici Modu**'nu açın (telefon yeniden başlar).
5. Kafa Takip'teki **AirPods QR kodunu** iPhone kamerasıyla okutun → uygulama PC adresiyle açılıp başlar.
   (Veya uygulamaya PC adresini elle yazıp **Başlat**'a basın.) Hareket ve yerel ağ izinlerine **İzin Ver**.

Notlar:
- Ücretsiz Apple ID ile uygulama **7 gün** çalışır; sonra Sideloadly ile tekrar yükleyin (ayarlar korunur).
- AirPods **iPhone'a bağlı** olmalı (sensör verisi iPhone üzerinden gelir); oyun sesi PC'den gelir.
- Sadece dönüş ölçülür (sağa-sola, yukarı-aşağı, yana yatma); öne-arka kayma yok.
- Zamanla hafif kayma olabilir: ekrana düz bakarken **F12** (veya uygulamadaki **Ortala**).
- Bir eksen ters gidiyorsa uygulamadaki **Yönü ters çevir** anahtarlarını kullanın.
- Ekran açık kalmalı; pil için **Ekranı karart** düğmesini kullanın.

### Oyun ayarları
- **MSFS 2024 / 2020:** Ayarlar → Kontroller/Kamera → TrackIR açık (kokpit görünümünde çalışır).
- **Assetto Corsa:** Content Manager → Ayarlar → Assetto Corsa → Kontroller → TrackIR açık.
- **ACC:** TrackIR'ı kendiliğinden algılar.

## Sorun giderme

| Sorun | Çözüm |
|---|---|
| iPhone sayfayı açamıyor | Aynı ağda mısınız? Güvenlik Duvarı'nda Kafa Takip'e izin verin. |
| Yön ters | Takip sayfasındaki "Ters çevir" kutularını kullanın. |
| Titreme | "Yumuşatma"yı artırın veya hassasiyeti düşürün. |
| Gecikme | Yumuşatmayı azaltın, telefonu 5 GHz Wi-Fi'ye bağlayın. |
| Yüz bulunamadı | Yüzünüz ışıklı olsun, arkanızda güçlü ışık olmasın. |
| Oyun kafa hareketini görmüyor | Oyunda TrackIR açık mı? Programda "opentrack: çalışıyor" yazıyor mu? Hata varsa `%APPDATA%\Kafa Takip\hata.log`. |

Gelişmiş ayarlar için sistem tepsisindeki opentrack (ahtapot) simgesine çift tıklayabilirsiniz.

## Geliştirici: yeni sürüm yayınlama

```powershell
npm version patch      # 1.1.0 -> 1.1.1, commit + etiket oluşturur
git push --follow-tags # GitHub Actions kurulumu derleyip Release'e koyar
```

Gömülü opentrack: `scripts/fetch-opentrack.js` resmi sürümü indirir, SHA256 ile doğrular ve sadece
gerekli parçaları (UDP girişi, freetrack/TrackIR çıkışı) alır. opentrack ISC lisanslıdır.
