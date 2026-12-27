# C4 B7 Teşhis (Citroën C4 II · 1.2 PureTech EAT6)

Citroën C4 II (B7) — özellikle **1.2 PureTech + EAT6** başta olmak üzere PSA araçlar için Android teşhis ve canlı kokpit uygulaması. ELM327 Bluetooth (Klasik / BLE) adaptörle tamamen çevrimdışı çalışır. **Sadece okuma yapar**; beyne yazma, kodlama ve programlama komutları engellidir.

## Arızalar
- **12 PSA beyni** (Motor, EAT6, ABS/ESP, Airbag, BSI, Gösterge, Direksiyon, Park, Klima, Radyo, Ekran, Multimedya): UDS (`0x19`) ve KWP2000 (`0x17`/`0x18`) arıza hafızası, geçmiş (kaçak) arızalar, araç şeması üzerinde durum
- **Standart OBD (pin 6/14, ara kablo gerekmez):** kayıtlı / bekleyen / kalıcı kodlar (mod 03 / 07 / 0A)
- **Donmuş kare (mod 02):** arıza lambasını yakan kod kaydedildiği andaki devir, hız, yük, su / yağ sıcaklığı, turbo basıncı…
- **Muayene hazırlık monitörleri** (PID 01 / 41), **silindir bazında tekleme sayaçları** (mod 06), **motor yazılım kimliği (CALID)** — hepsi tam taramaya dahil
- **Arıza sözlüğü:** 530+ kod açıklaması, kod ailesi açıklamaları, PureTech / EAT6 ipuçları (yağ basıncı, yağlı kayış, VVT, vakum pompası, termostat…), otomatik VIN çözücü

## Canlı Veri
- 92+ standart OBD PID + desteklenen bilinmeyen PID keşfi + özel UDS/KWP DID (formüllü)
- **Hızlı okuma:** tek istekte 6 PID (desteklemeyen araçta kendiliğinden tek tek okumaya döner)
- **Hesaplanan değerler:** göreceli turbo basıncı (bar), gerçek tork (Nm), tahmini güç (PS), anlık tüketim (L/sa, L/100 km), toplam yakıt düzeltme, 1000 devirde hız, **EAT6 tahmini vites & konvertör kilidi / kayması**, **1.2 PureTech LSPI yük riski**, adaptör voltajı (ATRV)
- **Hazır C4 B7 sensör şablonları:** Pin 6/14 (`7E0` / `7E1`) ve Pin 3/8 (`6A8` / `752`) için aday UDS `0x22` şablonlarını tek tıkla araçta deneyip ekleme; özel sensörleri düzenleme/silme ve işaretli sayı (`±`) formül desteği
- **4 görünüm:** Kokpit, Tablo, Kart, **Grafik** · **HUD** (büyük ekran, ön cama yansıtma için ayna modu)
- **Parametre detayı:** değere dokun → büyük grafik, min / ortalama / maks, kendi uyarı sınırın
- **Uyarılar:** bip, titreşim ve **Türkçe sesli uyarı** ("Dikkat. Soğutma suyu 106 derece"); hararet / yağ / akü tabloda olmasa da arka planda izlenir
- **Yolculuk bilgisayarı:** mesafe, süre, ortalama hız, yakıt, ortalama tüketim, maliyet (TL)
- **Kara kutu:** son 60 sn sürekli tutulur; arıza lambası yanınca, yeni kod gelince ya da "Şimdi Oldu" tuşuyla o an (öncesi + 10 sn sonrası) kaydedilir — aralıklı arızalar için
- Özel tablolar, hazır C4 B7 profilleri (Hararet, PureTech Turbo & Yakıt, EAT6 & Tork, Katalizör, Akü, **Yakıt Tüketimi**, **Turbo-Tork-Güç**), CSV kayıt

## Testler
- **Motor sağlık analizi:** rölanti + 2500 devir ölçümü; yakıt düzeltmeleri (hava kaçağı / zengin karışım ayrımı), rölanti kararlılığı, şarj, yakıt rayı basıncı, oksijen sensörleri, katalizör, tekleme sayaçları ve kodları birlikte yorumlar
- **Termostat & ısınma eğrisi:** soğuk marştan itibaren su/yağ sıcaklığını izleyip ısınma hızı, termostat dengelenme noktası ve açık/kapalı takılma (`P0128` / `P0597`) uyarısı verir
- **Akü & şarj testi:** durgun voltaj (doluluk %), marş anı voltaj düşümü (grafikli), rölanti ve yük altında şarj
- **Performans:** 0–100, 0–60, 60–100, 80–120 km/s, 402 m, 100–0 fren (süre + mesafe, sesli sonuç)
- Muayene hazırlığı, mod 06 monitör testleri, araç & beyin bilgisi (VIN, CALID, CVN, monitör oranları), çevrimdışı kod sözlüğü

## Raporlar
- Tarama raporları (önceki taramayla fark), **PDF / yazdırma**, metin paylaşımı
- **Bakım takibi:** 11 kalem, km ve tarih hatırlatması, kalem başına geçmiş
- **Yağ tüketimi takibi:** her eklemede L / 1000 km hesabı
- Test, yolculuk ve kara kutu olayı geçmişi (olaylar grafikli, CSV dışa aktarım)

## Diğer
- **Ayarlar:** açılışta son adaptöre otomatik bağlanma, bağlantı koparsa yeniden bağlanma, **arka plan sürüş servisi (navigasyon açıkken canlı bildirimde Su/Yağ/Akü)**, uyarı tercihleri, yakıt fiyatı, motor hacmi
- **Yedekle / geri yükle** (tek JSON dosyası), renkli ELM327 terminali (komut geçmişi), 4 kadran teması, **Demo modu** (sürüş döngüsü, donmuş kare, tekleme simülasyonu)

APK her `main` push'unda GitHub Actions ile derlenir, **Releases** bölümünden indirilir.

Testler: `node test/run.js`
