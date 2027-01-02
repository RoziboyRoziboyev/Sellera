# Pilot varag'i: birinchi lidgacha va 50 lidgacha (bo'sh shakl)

Bu fayl **bo'sh shakl**. Nusxasini yopiq joyda to'ldiring. Ommaviy repoga do'kon nomi, buyurtma raqami, telefon, skrinshot va haqiqiy raqamlar yozilmaydi.

Hisob qoidalari: `docs/M58-pilot.md`, 6-bo'lim. Nosozlikda nima qilish: RUNBOOK 35-bo'lim (M65).

## 0. Asoschidan kerak ma'lumot

| Ma'lumot | Tayyormi |
|---|---|
| Mahsulot nomi va 2–3 afzalligi | ☐ |
| 3–5 rasm (asl nusxasi kompyuterda ham tursin) | ☐ |
| Dona va paketlar tarkibi, narxlari, mavjud zaxira (dona) | ☐ |
| Yetkazish hududi, narxi, muddati, topshirish usuli (filial yoki uy) | ☐ |
| Sotuvchi nomi (YaTT yoki MChJ), telefon, email, manzil | ☐ |
| Qaytarish shartlari | ☐ |
| Operator, ish vaqti, kuzatuvchi, sinov telefonlari kimda | ☐ |
| Reklama boshlanishi, kunlik va jami sarf chegarasi | ☐ |

Yo'q narsa o'ylab topilmaydi. JSHSHIR va pasport raqami yozilmaydi.

## 1. Reklamadan oldin

| Tekshiruv | Mas'ul | Qanday | Natija | Sana |
|---|---|---|---|---|
| Mahsulot va narx to'g'ri | Asoschi | Jonli sahifani telefonda o'qiydi | ☐ | |
| Mobil COD sinovi: Android Instagram | Asoschi | `docs/M60-qurilma-sinovi.md` (M60) | ☐ | |
| Mobil COD sinovi: iPhone Safari | Asoschi | shu varaq | ☐ | |
| Sinov buyurtmasi yakuniy summasi = sahifadagi narx + yetkazish | Asoschi | Kabinet → buyurtma | ☐ | |
| "Pilotga tayyorlik" kartasida qizil yo'q | Asoschi | `/admin/sellers/<do'kon>` | ☐ | |
| Kim qo'ng'iroq qiladi, soat nechadan nechagacha; u bo'lmasa kim (zaxira) | Asoschi | Ismlar yopiq varaqda | ☐ | |
| Yangi lidni kim ko'rib turadi (Telegram yoki kabinet) | Operator | Telegram'siz do'konda bildirishnoma kelmaydi | ☐ | |
| Kuzatuv: "Sellera ops" guruhi ulangan **yoki** kuniga 3 marta `/admin/health` va `/admin/pilot` | Asoschi | RUNBOOK 14, 35. Kim va aniq soatlar: ____ / ____ / ____ | ☐ | |
| Manba: reklama havolasi kabinetdan olingan, sinov lidida kampaniya ko'rinadi | Asoschi | Kabinet → Ulanishlar, Reklama | ☐ | |
| Meta qarori: **hozir** yoki **keyin** | Asoschi | Hozir: kalitni o'zi kabinetga kiritadi, keyin Events Manager → Test Events: Lead va InitiateCheckout bittadan, Purchase faqat "Yetkazildi" dan keyin bitta. Keyin: reklama havolasidagi belgilar (`utm_*`) qoladi, sarf har kuni 5-bo'limga qo'lda yoziladi | ☐ | |
| Kunlik va umumiy sarf chegarasi | Asoschi | Ads Manager | kunlik ____ / jami ____ | |
| #79 oferta va maxfiylik | Yurist | Ochiq. Yurist ko'rmaguncha qo'shilmaydi | ☐ | |
| Sinov buyurtmalari yakunlangan, raqamlari yozilgan | Operator | Hisobdan chiqariladi | ☐ | |

**Reklamaga ruxsat qoidasi:** yuqoridagi har qator ✅ bo'lsa yoki asoschi bo'sh qolganini sababi bilan yozgan bo'lsa. Ikki telefon, operator, kuzatuvchi va sarf chegarasi bo'sh qoldirilmaydi.

**Ruxsat:** asoschi ____ · pilot boshlangan vaqt (Toshkent) ____ · sahifa ____

## 2. Birinchi 10 lid

Har lid kabinetda va manbasi bilan solishtiriladi.

| # | Kelgan vaqt | Kabinetda bor | Manba / kampaniya | Telefon to'g'ri | Takror emas | Operator ko'rdi | 1-amal | 1-qo'ng'iroq urinishi | Haqiqiy aloqa | Ochiq vazifa |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | ☐ | | ☐ | ☐ | | | | | |
| 2 | | ☐ | | ☐ | ☐ | | | | | |
| 3 | | ☐ | | ☐ | ☐ | | | | | |
| 4 | | ☐ | | ☐ | ☐ | | | | | |
| 5 | | ☐ | | ☐ | ☐ | | | | | |
| 6 | | ☐ | | ☐ | ☐ | | | | | |
| 7 | | ☐ | | ☐ | ☐ | | | | | |
| 8 | | ☐ | | ☐ | ☐ | | | | | |
| 9 | | ☐ | | ☐ | ☐ | | | | | |
| 10 | | ☐ | | ☐ | ☐ | | | | | |

**Uch xil vaqt, biri boshqasining o'rniga yozilmaydi:**

| Ko'rsatkich | Ma'nosi | Qayerdan |
|---|---|---|
| **1-amal** | Operator buyurtmaga birinchi marta tegdi: "Qo'ng'iroq qildim", "Tasdiqlash" yoki "Bekor" | Kabinet → buyurtma → "Buyurtma tarixi", eng birinchi operator yozuvi |
| **1-qo'ng'iroq urinishi** | Operator qo'ng'iroq qildi. Mijoz javob bergani noma'lum | O'sha tarixdagi birinchi "Qo'ng'iroq qildim". Bosilmagan bo'lsa "o'lchanmagan" |
| **Haqiqiy aloqa** | Mijoz bilan gaplashildi yoki u yozma javob berdi | Tizim **yozmaydi**. Operator gaplashgan zahoti shu varaqqa yozadi, telefon tarixi bilan solishtirsa bo'ladi |

- "Tasdiqlash" yoki "Bekor" bosilgani mijoz bilan gaplashilganini **isbotlamaydi**: operator qo'ng'iroqsiz ham bosa oladi. Bunday lidda haqiqiy aloqa alohida dalilsiz "o'lchanmagan" bo'lib qoladi.
- "Operator ko'rdi" vaqtini ham tizim yozmaydi: operator aytgani yoziladi.
- Katak uch xil bo'ladi: **vaqt**, **"bo'lmagan"** (masalan mijoz hech javob bermadi, buni operator tasdiqlagan) yoki **"o'lchanmagan"** (bilmaymiz). 0 yozilmaydi.

| Kelgandan keyin o'tgan vaqt | Median, daqiqa | O'lchangan | Bo'lmagan | O'lchanmagan |
|---|---|---|---|---|
| 1-amal | | __ / 10 | | |
| 1-qo'ng'iroq urinishi | | __ / 10 | | |
| Haqiqiy aloqa | | __ / 10 | | |

Median faqat o'lchangan qatorlardan olinadi. Bitta ham o'lchanmagan bo'lsa median o'rniga "o'lchanmagan" yoziladi. Aloqa ulushi = haqiqiy aloqa ÷ (aloqa + bo'lmagan), yonida o'lchanmaganlar soni.

"Takror emas": bitta telefonning ikki alohida buyurtmasi ikkita lid. Takror deb faqat bir urinishning qayta yuborilishi sanaladi.

Xulosa: davom etamiz ☐ · avval tuzatamiz ☐ · sabab ____

## 3. 25 lid

Hisob olingan vaqt: ____

| Kesim (manba / kampaniya / e'lon) | Lid | Tasdiq | Bekor | Yo'lda | Yetkazilgan | Qaytgan | Yakunlanmagan | Sarf |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |
| Yorliqsiz | | | | | | | | |
| **Jami** | | | | | | | | |

| Bekor sababi | Soni |
|---|---|
| | |

- "Bekor" ustunida tasdiqdan keyin bekor bo'lganlar ham bor. Yo'lda va kutayotganlar = Tasdiq − Yetkazilgan − Qaytgan.
- **Yo'ldagi jo'natma qaytgan hisoblanmaydi.**
- Yorlig'i yo'q lid taxmin bilan kampaniyaga yozilmaydi.
- Uch vaqt ko'rsatkichi (2-bo'lim) 25 va 50 lidda ham alohida yuritiladi. Bo'sh yoki o'lchanmagan katak 0 deb qo'shilmaydi.
- "Tasdiq" hozirgi holat: ichida jo'natilgan, yetkazilgan va qaytganlar ham bor, tasdiqlanib keyin bekor bo'lgani yo'q. Ustunlar qo'shilmaydi.

Xulosa va bitta o'zgarish: ____

## 4. 50 lid

`/admin/pilot` → "Pilot guruhi: dastlabki 50 lid" (M64) hisoblaydi. Sahifa, boshlanish vaqti va sinov raqamlarini kiriting.

| Ko'rsatkich | Birinchi hisob | Qayta hisob (ochiqlar yopilgach) |
|---|---|---|
| Hisob olingan vaqt | | |
| Lid (sayt / forma) | | |
| Yakunlanmagan | | |
| Sayt konversiyasi | | |
| Bir marta tasdiqlangan / tasdiqdan keyin bekor | | |
| Hozirgi tasdiq ulushi | | |
| Yetkazish ulushi | | |
| Yakunlangan jo'natmalar natijasi | | |
| Sarf | | |
| Bitta lid / bitta yetkazish narxi | | |
| Yetkazilgan summa | | |
| ROAS (sof foyda emas) | | |

Guruh qotadi: 51-lid unga qo'shilmaydi. Qayta hisobda **shu buyurtmalar** sanaladi. Boshlanish vaqti va sinov raqamlarini o'zgartirsangiz guruh ham o'zgaradi, shuning uchun ularni birinchi hisobdayoq yozib qo'ying: ____

**Pul farqi** (yopiq nusxada, har farqqa izoh yoki mas'ul):

| Ko'rsatkich | Qayerdan | Summa |
|---|---|---|
| Kutilgan undiruv | Yetkazilgan buyurtmalar jami − oldindan to'langan | |
| Qayd etilgan naqd | Kabinet → buyurtma → "To'lovlar" | |
| Amalda olingan | Operator yoki pochta hisob-kitobi | |
| Qaytarish qoldig'i | Kabinetdagi "pulni qaytaring" ogohlantirishi | |

Buyurtmalarning CSV eksporti **yo'q**. Yuklab olinadigan CSV faqat operatorlar faoliyati. 50 ta raqam `/admin/pilot` dagi ro'yxatdan ko'chiriladi.

## 5. Kunlik qaydnoma

Har kuni bitta qator. Sarf saytda saqlanmaydi, faqat shu yerda qoladi.

| Sana va vaqt | Manba | Tashrif | Lid | Tasdiq | Jo'natilgan | Yetkazilgan | Qaytgan | Bekor | Ochiq | Sarf | Yetkazilgan summa | Qaytarish qoldig'i | Muammo | Mas'ul | Keyingi amal |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | | | | | | |

"Tashrif" sahifa ochilishi, noyob odam soni emas.

## 6. To'xtatish signallari

| Signal | Qayerda ko'rinadi |
|---|---|
| Tasdiqlangan lid yo'qolgan | Xaridor "buyurtma berdim" deydi, kabinetda yo'q; `/admin/health` → Lid to'siqlari |
| Boshqa do'kon ma'lumoti ko'rindi | Kabinet, Telegram guruhi, CRM |
| Takroriy to'lov yoki noto'g'ri summa | Kabinetdagi undiruv ≠ sahifadagi summa, buyurtmada ikkita to'lov |
| Operator kanali uzildi | Yangi lid 10 daqiqada hech kimga ko'rinmadi: Telegram jim, kabinetda operator yo'q; `/admin/health` → "Eng eski kutayotgan xabar yoshi" o'sib bormoqda |
| Sarf chegarasiga yetdi | Ads Manager: kunlik yoki jami sarf 1-bo'limdagi songa yetdi |

Bittasi bo'lsa ham:
1. Darhol asoschiga xabar beriladi, trafikni to'xtatish tavsiya qilinadi. Reklamani **asoschi o'zi** to'xtatadi.
2. Dalil saqlanadi: vaqt, buyurtma raqami, skrinshot (yopiq joyda). Buyurtma o'chirilmaydi.
3. Sabab topiladi, tuzatiladi, xato qayta chiqmasligi sinaladi.
4. Asoschi reklamani qayta yoqadi.

| Vaqt | Signal | Trafik to'xtadimi | Sabab | Tuzatish (PR) | Qayta sinov | Yoqildi |
|---|---|---|---|---|---|---|
| | | | | | | |
