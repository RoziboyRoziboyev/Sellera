# M58 — Pilot boshlanishidagi holat

Tekshirilgan versiya: `b144183` (#104), 2027-01-02, 10:15–10:30 Toshkent.

## 1. Testlar (shu versiyada qayta yurgizilgan)

| To'plam | Natija | Nimani isbotlaydi |
|---|---|---|
| Unit (`npm test`) | 646 / 646, 93 fayl | Hisob, holat, handler mantig'i. Baza soxta |
| Brauzer (`npm run test:e2e`) | 82 ta, `main` CI'da yashil | Sahifalar. Ma'lumot fixture'dan, baza yo'q |
| SQL (`supabase/tests/smoke_*.sql`) | 29 fayl, PostgreSQL 15 va 17, `main` CI'da yashil | Funksiya va triggerlar |
| **Yangi:** `npm run test:integration` | 3 / 3 | Brauzer → production build → haqiqiy Postgres → navbat |

Yangi to'plam `tests/integration/` da: toza bazaga hamma migratsiya, PostgREST (Supabase'dagi REST qatlami), oddiy kirish serveri. Telegram va Meta so'rovlari mahalliy soxta serverga ketadi. Supabase Auth, Storage, Vault shifrlashi va pg_cron sinalmaydi. Mahalliy ishga tushirish: Postgres'ni yoqing, `bash tests/integration/postgrest.sh`, `npm run test:integration`. Standart manzil `postgres:postgres@localhost:5432`, boshqasi `INTEGRATION_PG_URL` bilan. Hamma server faqat `127.0.0.1` da. Terminal va `.env*` dagi begona kalitlar sinovga o'tmaydi, tashqi so'rovlar bloklanadi. Port band bo'lsa yoki u yerdagi server sinov bazasiga ulanmagan bo'lsa testlar boshlanmaydi.

## 2. Ishchi muhit

| Band | Holat | Dalil |
|---|---|---|
| `/api/health` | ishlaydi | `ok: true`, versiya `b144183`, sxema 34 = `EXPECTED_SCHEMA_VERSION` 34 |
| Kunlik zaxira | ishlaydi | DB Backup, 2027-01-02 07:42 Toshkent, muvaffaqiyatli |
| Tiklash mashqi | **eskirgan** | Oxirgisi 2026-12-28, sxema 32 da. 33 va 34 tiklab ko'rilmagan (M65) |
| Haqiqiy lid, jo'natma, to'lov | tekshirilmagan | Hali real buyurtma yo'q |

## 3. #91–#104 kodda bormi

| PR | Nima | Holat |
|---|---|---|
| #91 | Audit hujjati | bor |
| #92, #95 | CRM: begona buyurtma yuborilmaydi, yopilgan buyurtmada undiruv 0 | ishlaydi (unit) |
| #93, #102 | Pixel xatosi va uzilgan javob lidni to'smaydi | ishlaydi (brauzer) |
| #94, #104 | Xarajat hisoblagichi, davr solishtirish | ishlaydi (brauzer) |
| #96 | Kechikkan qayta aloqa filtri | ishlaydi (brauzer) |
| #97, #99 | Mobil grafik, obuna muddati | ishlaydi |
| **#98** | Do'konlar navbatini tenglashtirish | **qisman**: Pochta, agent va CRM navbatida ishlaydi, Telegram/Meta navbatida emas (5-bo'lim, 4-band) |
| #100 | PostgreSQL 15 va 17 | ishlaydi (CI) |
| #101 | Qaytarilgan pulni qayd qilish | ishlaydi (unit, SQL) |
| #103 | Xodimlar hisoboti, CSV | ishlaydi (brauzer, fixture) |

## 4. Panellar nimani tekshiradi

**`/admin/sellers/[slug]` → "Pilotga tayyorlik".** Doimiy to'qqizta: faol sahifa, Telegram guruh, Telegram'ga yetgan xabar (7 kun), yo'qolgan lid (7 kun), Pixel, CAPI, kabinet egasi, sinov lidi, osilgan buyurtmalar. Faol sahifa bo'lsa "Sotuvchi rekvizitlari" (jami 10), valyuta USD bo'lsa "USD kursi" (jami 11) qo'shiladi. Telegram ixtiyoriy: ulanmagan bo'lsa ogohlantirish, to'siq emas.

**`/admin/pilot`.** Yo'qolgan lid 0; tashlab ketish 4 daqiqadan oshmasin; onlayn ulush 15% (Atmos ulanmagan bo'lsa baholanmaydi). Do'kon bo'yicha, voronka va boshlanish soati bo'yicha emas (M64).

**`/admin/health`.** Zaxira va mashq signali, baza hajmi va tozalash, lid to'siqlari, Oson Pochta tumanlari, sxema versiyasi, navbat (mavzu va holat), o'lik xabarlar, CAPI xatolari, webhook'lar, ops guruhi.

**Kabinet → "Sotishni boshlash".** Sahifa yaratish, rasm va rekvizit, yoqish, sinov buyurtmasi, Telegram (ixtiyoriy). Sahifa yoqilib, birinchi buyurtma tushgach yo'qoladi.

## 5. Rollar va topilgan kamchiliklar

| Rol | Holat | Dalil |
|---|---|---|
| Xaridor: reklama → lid → manzil → COD | ishlaydi | `baseline.spec.ts`, bazada 1 buyurtma, 175 000 so'm |
| Egasi | ishlaydi | O'z buyurtmasini ko'radi |
| Operator: tasdiq → jo'natish → yetkazish | ishlaydi | Yetkazilgach `paid`, undiruv 0. Boshqa 5 bo'lim yopiq, `/admin` 403 |
| Admin | ishlaydi | 6 sahifa 200 |
| Ikkinchi do'kon | ma'lumot aralashmaydi | Begona buyurtma, sahifa va oldindan ko'rish ochilmaydi |

Haqiqiy bazada qayta chiqarilgan xatolar:

1. **COD yetkazilgach brauzer ham Purchase yuboradi → M61.** COD buyurtmani "Yetkazildi" qiling, keyin xaridor natija sahifasini ochsin: Pixel'da `Purchase` chiqadi. Server uni allaqachon yuborgan. Meta bir xil ID'ni faqat 48 soat ichida birlashtiradi, kech ochilsa sotuv ikki marta sanaladi.
2. **Paketni almashtirib ko'rgan xaridor to'siladi → M60.** Lid yuboring, orqaga qaytib boshqa paket tanlang, yana yuboring. To'rtinchi yuborishda 429 va "Juda ko'p urinish". Buyurtma bor, lekin xaridor checkout'ga o'tolmaydi.
3. **Eskirgan sahifadagi operator boshqasining ishini bekor qiladi → M62.** Ikki operator bitta yangi buyurtmani ochadi. Birinchisi tasdiqlaydi, ikkinchisi yangilanmagan sahifada "Bekor" bosadi: buyurtma ogohlantirishsiz bekor bo'ladi. Teskari holat (bekor qilinganni tasdiqlash) to'g'ri rad etiladi.
4. **Telegram/Meta navbatida bitta do'kon boshqasini kutdiradi → M65.** A do'konda 200 ta kutayotgan xabar, B do'konda bitta: B ning xabari 201-bo'lib ketdi. Yangi lid xabari bunga tushmaydi (u darhol yuboriladi), qayta urinish va holat yangilanishi tushadi.

Eskirgan hujjatlar: RUNBOOK'da "reklama xarajati yo'q" degan band va SECURITY'dagi sir nomi shu PR'da tuzatildi. RUNBOOK va PRODUCTION'dagi "COD'da Purchase yuborilmaydi" M61 da, "Yetkazildi"ni SQL bilan qaytarish tartibi M63 da almashtiriladi.

## 6. Pilot hisobi qoidalari

- **Birlik:** bitta buyurtma raqami. Bitta telefonning ikki alohida buyurtmasi ikkita lid. Bir urinishning qayta yuborilishi yangi raqam ochmaydi.
- **Chegara:** bitta do'kon, bitta voronka, asoschi reklamani yoqqan vaqtdan (Toshkent) keyin yaratilgan buyurtmalar.
- **Chiqariladi:** sinov buyurtmalari. Bazada "sinov" belgisi yo'q, shuning uchun sinovlar reklamadan oldin tugatiladi, keyin qilingani raqami bilan yopiq qaydnomaga yoziladi.
- **Qoladi:** bekor qilingan haqiqiy lid.
- **Manba:** sayt (`orders.source = 'site'`) va tashqi forma (`form`) alohida. Konversiyada faqat sayt lidi.
- Do'kon nomi, buyurtma raqamlari, telefon va skrinshotlar bu ommaviy repoga yozilmaydi.
