# M78–M87 — Birinchi savdolardan oldingi ikkinchi hisobot

Holat: 2027-01-02, kechqurun. Merge qilinmagan, production'da faqat `/api/health` o'qilgan. Haqiqiy do'kon, buyurtma, sarf va savdo sonlari bu yerda yo'q.

## 1. Uch alohida qaror

| Savol | Qaror | Asos |
|---|---|---|
| **Texnik tayyorlik** | COD yo'li **tayyor** (mahalliy dalil). Ikki telefonda sinov ochiq | `main` `c6219bc`, yangi to'siq darajasidagi xato topilmadi |
| **Reklamaga ruxsat** | **Yo'q, hali emas** | Mahsulot, telefon sinovi, operator, kuzatuvchi va sarf chegarasi yo'q |
| **Pilot natijasi** | **Yo'q.** 0/50, boshlanmagan | Sinov savdo deb sanalmagan |

## 2. Bosqichlar

| Bosqich | Holat | Dalil yoki kutilayotgan narsa |
|---|---|---|
| **M78** versiyalar | bajarildi | `main` = production = `c6219bc`, sxema 36/36, `ok: true` (19:08). #115 → #118 → #116 → #117 → #119 merge commit bilan, [CI yashil](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53307267643) |
| **M78** navbat, cron, zaxira (production) | **tekshirilmagan** | Bu bosqichda bazaga kirish bo'lmadi. Oxirgi ma'lumot: ChatGPT auditi (2027-01-02, `c147640` da): `dead` 0, kechikkan 0, 8 cron xatosiz. Shundan keyin #115–#119 chiqdi, baza sxemasi o'zgarmadi. Oxirgi zaxira 14:23, mashq 14:29 |
| **M79** | bajarildi | [#120](https://github.com/RoziboyRoziboyev/Sellera/pull/120) |
| **M80** | bajarildi | #120, [#121](https://github.com/RoziboyRoziboyev/Sellera/pull/121), [#122](https://github.com/RoziboyRoziboyev/Sellera/pull/122) |
| **M81** | **kutilmoqda** | Mahsulot ma'lumoti |
| **M82** | bajarildi, mahalliy | [#123](https://github.com/RoziboyRoziboyev/Sellera/pull/123) va 4-bo'limdagi qamrov |
| **M83** | **kutilmoqda** | Varaq tayyor (`docs/M60-qurilma-sinovi.md`), robot tekshiruvi qadami qo'shildi. Dalil yo'q |
| **M84** | **kutilmoqda** | Varaq tayyor (`docs/pilot-checklist.md`, 1 va 6-bo'lim). Asoschi qarorlari yo'q |
| **M85, M86** | **kutilmoqda** | Haqiqiy lid yo'q |
| **M87** | bajarildi | shu hujjat |

## 3. PR'lar

Hammasi `c6219bc` dan, migratsiyasiz (keyingi bo'sh raqam `0037`), birga qo'shilganda ziddiyat yo'q. **Tartib: #120 → #121 → #122 → #123 → shu hisobot.** #121 ichida #120 ning commit'i bor, shuning uchun "Create a merge commit".

| PR | Head | Xato | Oldin → keyin | Qolgan xavf | CI |
|---|---|---|---|---|---|
| #120 | `857d70a` | Pochta, GAPI va CRM'da 24 soatdan eski qator so'rov ketmasdan `dead` bo'lardi, bitta 429 ham o'ldirardi; sekin bazada cron 55,6 s | `dead` → bir martadan `done` (haqiqiy PostgreSQL) | Haqiqiy xizmatlar bilan sinalmagan | [✅](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53311680526) |
| #121 | `5f8ee41` | Telegram osilsa pochta, GAPI va CRM'dan hech narsa ketmasdi | 0 → 6 ta CRM hodisasi o'sha cron'da; cron 50,4 → 35,0 s | Osilish paytida ba'zi kartalar 1–2 daqiqa kechroq uriniladi | [✅](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53311682796) |
| #122 | `a7aab68` | #115 dan keyin kutib qolgan xabar `/admin/health` yoshida ko'rinmasdi | "—" → haqiqiy yosh | `outbox:status` skripti hali faqat `pending` ni ko'radi | [✅](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53311685665) |
| #123 | `7261e9c` | Faqat test | | Haqiqiy telefon o'rnini bosmaydi | [✅](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53311686960) |

CI: har head'ning birinchi urinishi, qayta yurgizilmagan. Qaytarish: har biri alohida revert, #121 #120 dan oldin.

**COD pilotiga shart emas:** #120 va #121 o'chiq xizmatlarga tegishli, #121 Telegram navbatiga ham tegadi. #122 pilot nazorati uchun foydali.

### To'rttasi birlashgan holatda, mahalliy, retries=0

| To'plam | Natija |
|---|---|
| Lint, tsc, build | toza |
| Unit | 762 / 762 |
| Haqiqiy PostgreSQL bilan brauzer testi | 53 / 53, bitta yurishda |
| E2E | 82 / 82, bitta yurishda |
| SQL | 32 / 32 (PostgreSQL 16) |

**Yozish davomidagi yiqilishlar** (kod emas, yangi testlarning o'zi): CRM hodisalari sanog'i (6 o'rniga 10: lid paytidagilar ham ketgan), yashirin turgan oldingi sahifa matni, `checkout_opened` bosqichi, operatorga javob xabarlari karta deb sanalgani, "Jarayonda" yorlig'i. Har biri sababi aniqlangach tuzatilgan.

**O'zgartirilgan eski testlar:** uchtasi qator bazaga "60 soniyadan keyin" deb yozilishini kutardi, xatoning o'zi shu edi. Osilgan Telegram testida pastki chegara 40 dan 25 s ga tushdi, yuqori chegaralar o'zgarmadi. Tafsilot PR tavsiflarida.

## 4. Navbat qoidalari

| Nima bo'ldi | Urinish | Keyin |
|---|---|---|
| Vaqt yetmadi, boshqa ishchi band, do'konning oldingi qatori yiqildi, xizmat shu yurishda osilgan | sanalmaydi | 60 s qulf tugagach qaytadi, yoshidan qat'i nazar |
| 429 | 24 soatgacha sanalmaydi, keyin sanaladi | Aytilgan vaqtdan keyin |
| Javob kelmadi (noaniq) | sanaladi | Takror himoyasi bilan: pochta qidiruv + kalit, GAPI kalit, CRM hodisa raqami, Meta hodisa raqami |
| 4xx rad | qoidasi bo'yicha | To'xtaydi, xatosi ko'rinadi |

**Vaqt:** tashqi so'rovlar 50 s da, hammasi 55 s da; tezkor yo'l 40 va 45 s. 300, 400 va 1 000 ms bazada sinalgan.
**Baza butunlay javobsiz bo'lsa:** Supabase so'rovlariga o'z vaqt chegarasi qo'yilmagan. Funksiyani Vercel uzadi, qatorlarni qulf qaytaradi, urinish sanalmaydi. Aynan o'sha lahzada ketgan bitta Telegram kartasi takrorlanishi mumkin.

**M82 qamrovi:** paket narxi, yetkazish, kabinet, Telegram, naqd (`pilot-rehearsal`); orqaga, paket, qo'sh bosish, 360–430 px (`mobile-checkout`); eski tugmalar, bekor va qayta tiklash (`operators`); bitta to'lov, qaytgan (`cod`); bitta Purchase (`meta`); hammasi bitta buyurtmada (`buyer-journey`).

## 5. Qolgan xavflar

| Xavf | Egasi | Qachon |
|---|---|---|
| Robot tekshiruvi Instagram'da ochilmasa soatiga 30 lid chegarasi | Claude, telefon sinovidan keyin | Reklamadan oldin |
| "Sellera ops" ulanmagan: nosozlikdan hech kim xabar topmaydi | Asoschi | Reklamadan oldin |
| `main` himoyasi o'chiq: qizil CI bilan ham merge mumkin | Asoschi, GitHub sozlamasi | Hozir |
| Zaxirada kirish akkauntlari, rasmlar, kalitlar yo'q | Asoschi rasmlarning aslini saqlaydi | Doimiy |
| Pul kodini inson dasturchi ko'rmagan, #79 yuristni kutmoqda | Asoschi | Boshqa sotuvchilardan oldin |

## 6. Davom etish nuqtasi

Avtomatik kuzatuv o'rnatilmagan. Mahsulot ma'lumoti kelsa M81, telefon varag'i to'lsa M83, asoschi reklamani yoqsa M85.
