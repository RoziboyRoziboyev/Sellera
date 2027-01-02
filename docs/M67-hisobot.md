# M67 — Tekshiruv paketi va yakuniy hisobot

> **Tarixiy hujjat.** #105–#114 `main` ga qo'shilgan, `0035` va `0036` production'da. Joriy holat: `docs/M77-hisobot.md`. Quyidagi "kutilmoqda" yozuvlari qo'shilishdan oldingi holat.

## 1. Tekshiruv paketi

| PR | Head | Nima | Nimani diqqat bilan ko'rish |
|---|---|---|---|
| [#105](https://github.com/RoziboyRoziboyev/Sellera/pull/105) M58 | `6f116e8` | Haqiqiy bazali sinov to'plami, boshlang'ich holat | `tests/integration/stack.ts`: soxta kirish serveri ishlab chiqarish kodiga tegmaydimi |
| [#106](https://github.com/RoziboyRoziboyev/Sellera/pull/106) M59 | `6b6b24f` | Mahsulot formasi xatolari maydon yonida | `editor-fields.ts`, `validation.ts` |
| [#107](https://github.com/RoziboyRoziboyev/Sellera/pull/107) M60 | `a5d7848` | Paket almashtirgan xaridor to'silmaydi | **Migratsiya `0035`.** `return_lead_order` va 20 ta chegara |
| [#108](https://github.com/RoziboyRoziboyev/Sellera/pull/108) M61 | `761b2e2` | COD'da brauzer Purchase yubormaydi | `browser-purchase.ts` (24 soat), `result/page.tsx` |
| [#109](https://github.com/RoziboyRoziboyev/Sellera/pull/109) M62 | `bb4126e` | Eskirgan sahifadagi operator boshqasining ishini buzmaydi | **Migratsiya `0036`, asosi #107.** `orders.status_version` va trigger tartibi (0022 bilan), `apply_operator_action`, Telegram tugmalari |
| [#110](https://github.com/RoziboyRoziboyev/Sellera/pull/110) M63 | `52bb0c1` | Undiruv summasi hamma joyda bitta hisobdan | **Pul.** `getCashDueTiyin` va uning hamma chaqiruvi |
| [#111](https://github.com/RoziboyRoziboyev/Sellera/pull/111) M64 | `8eef0ae` | Dastlabki 50 lid guruhi | `analytics/cohort.ts`: qotish, kun chegarasi, "bir marta" va "hozir" tasdiqlangan |
| [#112](https://github.com/RoziboyRoziboyev/Sellera/pull/112) M65 | `b840bcf` | Telegram/Meta navbati do'konlar orasida teng | `worker.ts`: ro'yxat yangilanishi, ikki worker, bo'sh `locked_until` |
| [#113](https://github.com/RoziboyRoziboyev/Sellera/pull/113) M66 | `162dd2c` | Pilot varag'i | Faqat hujjat |

Muammo, qayta chiqarish qadami va qabul jadvali har PR tavsifida. Yangi commit tushsa xulosa yangi SHA bo'yicha beriladi.

**Qo'shish tartibi** (hammasi "Create a merge commit" bilan: "Squash" bo'lsa #106 da ziddiyat chiqishi sinab ko'rildi, #109 ham #107 ga tayanadi):
1. #105.
2. `0035` ni production'ga qo'llash → #107 ga `db:prod-applied` belgisi → qo'shish.
3. `0036` ni qo'llash → #109 (asosi `main` ga o'tkaziladi) → belgi → qo'shish.
4. #106, #108, #110, #111, #112 istalgan tartibda, keyin #113 va shu PR.
5. Har qadamdan keyin `/api/health`: `ok: true`, sxema mos.

`0035` faqat yangi funksiya qo'shadi. `0036` yangi funksiyalar, `orders` ga bitta ustun (`status_version`, standart 0) va trigger qo'shadi. Mavjud funksiyalar o'zgarmaydi, shuning uchun eski kod ham ishlayveradi. `migration-gate` #107 va #109 da **qizil turishi to'g'ri**: migratsiya hali qo'llanmagan.

## 1a. Birinchi tekshiruv topilmalari

| # | Topilma | Natija | Dalil |
|---|---|---|---|
| 1 | #107: limit tekshiruvi va yozuv alohida | Tasdiqlandi, tuzatildi. Limitdan oshgan so'rov baza tranzaksiyasida faqat bor buyurtmani oladi | `mobile-checkout.spec.ts`: eski kodda 4 so'rovdan 4 tasi 201, endi 429. `smoke_m60.sql` |
| 2 | #109: holat va izoh tekshiruvi atomik emas, Telegram himoyasiz, eski vaqt qaytib yoziladi | Tasdiqlandi, tuzatildi. Solishtirish `for update` ostida; Telegram tugmasi himoyalandi (1b da kengaytirildi); tegilmagan maydon yangi qiymatni oladi | `operators.spec.ts`: kabinetdagi 2 ta poyga testi eski kodda yiqildi. Telegram testi yangi tugma formatini talab qiladi. `smoke_m62.sql` |
| 3 | #108: `localStorage` boshqa qurilmada himoya qilmaydi | Tasdiqlandi, tuzatildi. Brauzer Purchase faqat to'lovdan keyingi 24 soatda, vaqt serverdan | `meta.spec.ts`: 2 daqiqa, 25 soat, 3 kun, toza brauzer |
| 4 | #105: sinov muhiti | Tuzatildi. Faqat `127.0.0.1`; terminal va `.env*` kalitlari o'tmaydi; ilovaning tashqi so'rovi bloklanadi; begona server bo'lsa testlar boshlanmaydi | `integration-env.test.ts`, `global-setup.ts`, begona server bilan qo'lda sinaldi |
| 5 | #106: maydon xaritasi to'liq emas | Tasdiqlandi: afzallik, sharh, savol va taymer (mazmun xatosi), chegirma bog'lanmagan edi. Tuzatildi, matnlar o'zbekcha | `m59-editor-fields.test.ts`: uchta sxemaning hamma maydoni |
| 6 | #111: "tasdiqlangan" ikki ma'noli | Tuzatildi: "Bir marta tasdiqlangan", "Tasdiqdan keyin bekor", "Hozir tasdiqlangan" | `m64-cohort.test.ts`, `analytics.spec.ts` |
| 7 | #112: ro'yxat eskiradi, bo'sh `locked_until` | Tasdiqlandi, tuzatildi. Ro'yxat har 5 qismda yangilanadi | `m65-outbox-rounds.test.ts`, `ops.spec.ts`: 1 200 xabar, ikki worker |

## 1b. Ikkinchi tekshiruv: qayta tiklangan buyurtma (#109)

**Xato tasdiqlandi.** `new → cancelled → xaridor COD → new` (0022) dan keyin holat operator ko'rganiga teng bo'ladi. Avvalgi `0036` faqat holatni solishtirardi, eski sahifadagi "Bekor" xaridor qayta bergan buyurtmani yopdi. Haqiqiy bazada takrorlandi.

**Yechim: `orders.status_version`.** Fulfillment holati o'zgarganda yoki xaridor rasmiylashtirganda bazadagi trigger uni +1 qiladi, hech qachon kamaymaydi. Amal faqat operator ko'rgan versiyaga qo'llanadi, solishtirish buyurtma qulfi ostida.

| Savol | Javob | Dalil |
|---|---|---|
| 0022 bilan birga ishlaydimi | Ha. 0022 holatni BEFORE trigger ichida o'zgartiradi, versiya trigger'i nom bo'yicha undan keyin ishlaydi. Qayta tiklash +1 beradi | `smoke_m62.sql`, 3a |
| Kabinet | Eski sahifa rad etiladi, sahifa yangilanadi, keyin tasdiqlash ishlaydi | `operators.spec.ts`: "xaridor qayta tikladi" (eski kodda yiqildi) |
| Telegram | Qo'ng'iroq, tasdiq, bekor, sabab, orqaga, jo'natildi, yetkazildi va qaytdi tugmalari versiyani olib yuradi | `operators.spec.ts`: haqiqiy karta tugmalari bilan, `telegram-webhook.test.ts` |
| Yangilanishdan oldingi kartalar | Versiyasiz tugma amal bajarmaydi: "Bu karta eskirgan edi" chiqadi, karta yangi tugmalar bilan qayta chiziladi, keyingi bosish ishlaydi | o'sha testlar |
| Tekshiruv va yozuv orasidagi poyga | Baza qulf ostida yana tekshiradi | `operators.spec.ts`, kutib turgan tranzaksiya bilan |

Pochta tugmalariga ("Pochtaga berish", "Pochtadan bekor qilish") versiya qo'yilmagan: ularning o'z funksiyasi buyurtma tasdiqlangan holatda ekanini, manzil va jo'natmani qulf ostida tekshiradi.

Birlashtirishda yana bitta nomuvofiqlik chiqdi: #110 testi #109 bilan birga typecheck'dan o'tmasdi. #110 da tuzatildi.

## 2. Texnik xulosa

| Savol | Javob |
|---|---|
| Qaysi versiya sinaldi | `main` `b144183` + #105–#113 birlashgan holati (mahalliy, hech qayerga yuborilmagan) |
| Testlar, birlashgan holatda | unit 681 / 681, fixture brauzer testi **82 / 82 bitta to'liq yurishda** (4,2 daqiqa, 1 worker, qayta urinishsiz), haqiqiy bazali brauzer testi 38 / 38, SQL 32 / 32 (PostgreSQL 16), lint, typecheck va build toza, ziddiyat yo'q. Undan oldingi yurish 62-testdan keyin mahalliy xotira yetmay dev server o'chgani uchun hisobga olinmadi; xotira qo'shib boshidan yurgizildi |
| CI | #105–#113: PostgreSQL 15 va 17 bilan yashil. Faqat #107 va #109 da `migration-gate` qizil (kutilgan) |
| Production bilan farq | Jonli sayt hali `b144183`. Quyidagi xatolar **hozir jonli saytda bor** |
| Migratsiya | `0035` (#107) va `0036` (#109), production'ga **qo'llanmagan**. Sxema 34 dan 36 ga o'tadi |
| Qaytish | Vercel'da avvalgi versiya. Yangi ustun va funksiyalar bazada qolaveradi va eski kodga xalaqit bermaydi, lekin `/api/health` sxema farqini ko'rsatadi va yangi Telegram kartalaridagi tugmalar karta yangilanguncha "Noto'g'ri tugma" deydi (kabinet ishlaydi). Ma'lumot o'chmaydi |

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
| 3 | Mahsulot rasmlarini zaxiraga qo'shish | Storage zaxirada yo'q (M65) | Rasm yo'qolsa sahifalar tiklanadi | Bitta kichik modul |
