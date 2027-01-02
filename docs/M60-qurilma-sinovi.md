# M60 — Haqiqiy telefonda sinov varag'i

Holat: **qurilmada tekshirilmagan.** Avtomatik sinov (`tests/integration/mobile-checkout.spec.ts`) Chromium'da 360, 390 va 430 px bilan o'tgan. Instagram ichki brauzeri va Safari'ni u almashtirmaydi.

Vaqt: har telefon uchun 5 daqiqa. Sinov buyurtmalari raqamini yozib qo'ying: pilot hisobidan chiqariladi.

## Havola

`https://sellera.uz/shop/<sahifa>?utm_source=sinov&utm_campaign=qurilma`

- **Android, Instagram:** havolani o'zingizga Direct'da yuboring va Instagram ichida bosing. Chrome'da ochmang.
- **iPhone, Safari:** havolani Telegram'da "Saqlangan xabarlar"ga yuboring, bosib turib "Safari'da ochish"ni tanlang.

## Qadamlar

| № | Nima qilinadi | Kutiladi |
|---|---|---|
| 1 | Sahifani oching, pastga suring | Rasm va narx ko'rinadi, ekran yon tomonga siljimaydi |
| 2 | Boshqa paketni tanlang | Formadagi narx o'zgaradi |
| 3 | Bo'sh formada tugmani bosing | "Ismingizni yozing" ism maydoni ostida |
| 4 | Telefon maydonini bosing | Raqamli klaviatura, maydon klaviatura ostida qolmaydi |
| 5 | To'g'ri raqam bilan yuboring | Manzil sahifasi, to'g'ri paket va summa |
| 6 | Telefonning "orqaga" tugmasi, boshqa paket, yana yuboring | Yangi narx, tugma qotmaydi |
| 7 | Viloyat va tumanni tanlang, tasdiqlang | "Buyurtma qabul qilindi" sahifasi |
| 8 | Aviarejimni yoqib, yangi raqam bilan yuboring, so'ng o'chirib qayta bosing | Avval xato matni, keyin bitta buyurtma |
| 9 | Kabinet → Buyurtmalar | 7-qadam buyurtmasi bitta, summa bir xil |
| 10 | **Robot tekshiruvi:** sinovdan oldin va keyin asoschi `/admin/health` → "Lid to'siqlari" ni yozib oladi | "Tekshiruvsiz qabul qilingan" va "Rad etilgan" oshmagan |
| 11 | Operatordan so'rang: lidni soat nechada va qayerda (Telegram yoki kabinet) ko'rdi | Aytilgan vaqt yoziladi, aytilmasa "o'lchanmagan" |

**10-qadam nega muhim:** robot tekshiruvi Instagram ichida ochilmasa, lid baribir qabul qilinadi, lekin bitta sahifada soatiga 30 tagacha. "Tekshiruvsiz" oshgan bo'lsa, reklama yoqilmay turib Claude'ga ayting.

## Natija

Skrinshotda ism, telefon va manzilda `?t=` dan keyingi qismni yashiring. To'ldirilgan varaq bu ommaviy repoga emas, yopiq qaydnomaga saqlanadi.

| Sana, vaqt | Telefon va tizim | Brauzer | Paket va summa | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | Izoh |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| | Android | Instagram | | | | | | | | | | | | | |
| | iPhone | Safari | | | | | | | | | | | | | |
