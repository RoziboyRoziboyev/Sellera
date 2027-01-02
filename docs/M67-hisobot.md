# M67 — Tekshiruv paketi va yakuniy hisobot

Holat: 2027-01-02. Mustaqil tekshiruv (ChatGPT) **hali o'tmagan**, hech bir PR `main` ga qo'shilmagan.

## 1. Tekshiruv paketi

| PR | Head | Nima | Nimani diqqat bilan ko'rish |
|---|---|---|---|
| [#105](https://github.com/RoziboyRoziboyev/Sellera/pull/105) M58 | `3f700f0` | Haqiqiy bazali sinov to'plami, boshlang'ich holat | `tests/integration/stack.ts`: soxta kirish serveri ishlab chiqarish kodiga tegmaydimi |
| [#106](https://github.com/RoziboyRoziboyev/Sellera/pull/106) M59 | `51adfb4` | Mahsulot formasi xatolari maydon yonida | `validation.ts`, `funnel/mutations.ts` |
| [#107](https://github.com/RoziboyRoziboyev/Sellera/pull/107) M60 | `e8bb7bf` | Paket almashtirgan xaridor to'silmaydi | `orders/create.ts`: cheklov yumshashi suiiste'molga yo'l ochmaydimi (20 ta chegara) |
| [#108](https://github.com/RoziboyRoziboyev/Sellera/pull/108) M61 | `fb52358` | COD'da brauzer Purchase yubormaydi | `OrderResultClient.tsx`, `result/page.tsx` |
| [#109](https://github.com/RoziboyRoziboyev/Sellera/pull/109) M62 | `3603515` | Eskirgan sahifadagi operator boshqasining ishini buzmaydi | `operator-actions.ts`: tekshiruv va yozuv ikkita so'rov |
| [#110](https://github.com/RoziboyRoziboyev/Sellera/pull/110) M63 | `fe9873b` | Undiruv summasi hamma joyda bitta hisobdan | **Pul.** `getCashDueTiyin` va uning hamma chaqiruvi |
| [#111](https://github.com/RoziboyRoziboyev/Sellera/pull/111) M64 | `124acdf` | Dastlabki 50 lid guruhi | `analytics/cohort.ts`: qotish, kun chegarasi, nolga bo'lish |
| [#112](https://github.com/RoziboyRoziboyev/Sellera/pull/112) M65 | `504fb65` | Telegram/Meta navbati do'konlar orasida teng | `worker.ts`: ikki worker, ro'yxat o'qilmagan holat |
| [#113](https://github.com/RoziboyRoziboyev/Sellera/pull/113) M66 | `0b4d2d6` | Pilot varag'i | Faqat hujjat |

Muammo, qayta chiqarish qadami va qabul jadvali har PR tavsifida. Yangi commit tushsa xulosa yangi SHA bo'yicha beriladi.

**Qo'shish tartibi:**
1. **#105 birinchi, "Create a merge commit" bilan.** "Squash" qilinsa #106 da `tests/integration/stack.ts` ziddiyati chiqadi (sinab ko'rildi).
2. Qolgan PR'larning asosini (base) `main` ga o'tkazish, keyin istalgan tartibda. Hujjatlar (#113 va shu PR) oxirida.
3. Har qo'shishdan keyin `/api/health`. Migratsiya yo'q, baza o'zgarmaydi.

## 2. Texnik xulosa

| Savol | Javob |
|---|---|
| Qaysi versiya sinaldi | `main` `b144183` + #105–#112 birlashgan holati (mahalliy, hech qayerga yuborilmagan) |
| Testlar, birlashgan holatda | unit 668 / 668, haqiqiy bazali brauzer testi 30 / 30, fixture brauzer testi 82 / 82, lint va typecheck toza. Ziddiyat yo'q |
| CI | #105–#112: hamma tekshiruv yashil (PostgreSQL 15 va 17 bilan) |
| Production bilan farq | Jonli sayt hali `b144183`. Quyidagi xatolar **hozir jonli saytda bor** |
| Migratsiya | Yo'q, sxema 34 qoladi |
| Qaytish | Vercel'da avvalgi versiya yoki PR'ni revert. Ma'lumot o'chmaydi |

**Topilgan va tuzatilgan (haqiqiy bazada qayta chiqarilgan):**

| Xato | Oqibat | PR |
|---|---|---|
| COD yetkazilgach brauzer ham Purchase yuboradi | Meta'da sotuv ikki marta sanalishi mumkin | #108 |
| 4-marta paket almashtirishda 429 | Xaridor checkout'ga o'tolmaydi | #107 |
| Eskirgan sahifadan tasdiqlangan buyurtma bekor bo'ladi | Tasdiqlangan sotuv yo'qoladi | #109 |
| Yopilgan buyurtmada admin va Telegram undiruv ko'rsatadi | Operator ortiqcha pul so'rashi mumkin | #110 |
| Forma lidi sayt konversiyasiga qo'shiladi | Konversiya yuqori ko'rinadi | #111 |
| Bitta do'kon navbati boshqasini kutdiradi | Xabar kechikadi | #112 |

**Ochiq qolgan:**
- M62: tekshiruv va yozuv orasida millisekundlik oraliq bor. Telegram tugmalarida bu tekshiruv yo'q.
- Bitta raqam 30 daqiqa ichida boshqa ism bilan yuborsa, avvalgi buyurtma qaytadi.
- Xato bosilgan "Yetkazildi" ilovada ortga qaytmaydi, qo'lda hujjatlashtiriladi.
- Auth va Storage zaxirasi yo'q.

**Haqiqiy xizmatda sinalmagan:** Android Instagram va iPhone Safari, Meta Test Events va EMQ, CRM, GAPI, Oson Pochta, Atmos.

## 3. Biznes xulosasi

**0/50, pilot boshlanmagan.** Mahsulot ma'lumoti va reklama kutilmoqda. Mahalliy sinov raqamlari bu yerga yozilmaydi.

To'ldirish shakli (haqiqiy raqamlar yopiq nusxada):

| Savol | Javob |
|---|---|
| Nechta haqiqiy lid kuzatildi | __/50 |
| Eng ko'p mijoz qaysi bosqichda ketdi (tashrif → lid → tasdiq → yetkazish) | |
| Asosiy sabablar | |
| Sarf, bitta yetkazish narxi, ROAS | |
| Nechta jo'natma ochiq, natijani qanchaga o'zgartirishi mumkin | |
| Hisob olingan vaqt | |

## 4. Qaror qoidasi

| Holat | Qaror |
|---|---|
| Lid yo'qolgan, pul noto'g'ri yoki do'konlar ma'lumoti aralashgan (ochiq) | Kengaytirilmaydi. Trafik to'xtaydi, tuzatiladi |
| 50 ga yetmagan yoki ochiq jo'natma ko'p | Pilot davom etadi |
| 50 lid, natija barqaror, yuqoridagilar yo'q | 5-bo'lim yopilgach 3–5 sotuvchi bilan cheklangan sinov |

**Hozirgi qaror:** kengaytirish uchun dalil yo'q. Avval o'z do'konida pilot.

## 5. Boshqa sotuvchilardan oldin

| Shart | Holat | Dalil |
|---|---|---|
| Oferta va maxfiylik (yurist) | **ochiq** | #79 ochiq, qo'shilmaydi |
| Inson dasturchining pul va xavfsizlik tekshiruvi | **qilinmagan** | Xarita: `docs/SECURITY.md`. AI tekshiruvi o'rnini bosmaydi |
| Xizmat tariflari | **ochiq** | Ichki qaydga ko'ra Vercel Hobby (notijorat uchun), Supabase Free. Bugun kabinetlardan qayta tekshirilmagan |
| `main` himoyasi | **yo'q** | GitHub API, 2027-01-02: `protected: false`, qoidalar ro'yxati bo'sh. Qizil PR ham qo'shilishi mumkin |
| Sirlarni saqlash | **qisman** | Do'kon kalitlari Vault'da. Vercel'da bir nechta maxfiy o'zgaruvchini Secret turiga o'tkazish asoschi ro'yxatida ochiq, bugun tekshirilmagan |

## 6. Keyingi uchta ish

Haqiqiy pilot o'lchovi yo'q, tartib mahalliy sinov va ochiq xavfga asoslangan. 10 liddan keyin qayta ko'riladi.

| # | Ish | Asos | Foyda | Xarajat |
|---|---|---|---|---|
| 1 | Android Instagram va iPhone Safari'da COD sinovi | Hamma trafik shu yerdan keladi, qurilmada hech sinalmagan | Reklama puli ishlamaydigan sahifaga ketmaydi | Asoschining bir necha daqiqasi, kod yo'q |
| 2 | `main` himoyasini yoqish | API'da himoya yo'q, bir nechta AI bitta repoda ishlaydi | Yiqilgan kod jonli saytga chiqmaydi | Bir marta sozlash, kod yo'q |
| 3 | M62 tekshiruvini bazaning o'zida, Telegram tugmalari bilan birga qilish | Millisekundlik oraliq va Telegram'da himoya yo'qligi kodda ko'rilgan | Ikki operator ishi hech qachon bir-birini buzmaydi | Bitta modul, migratsiya kerak |
