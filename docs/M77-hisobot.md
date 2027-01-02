# M68–M77 — Birinchi haqiqiy savdolardan oldingi hisobot

Holat: 2027-01-02, ChatGPT ikkinchi auditidan keyingi 3-tahrir. Merge qilinmagan, production sozlamalari va baza sxemasi o'zgartirilmagan. Haqiqiy do'kon, buyurtma va statistika bu yerda yo'q.

## 1. Qaror

| Xulosa | Qaror | Asos |
|---|---|---|
| **Texnik** | **Avval tuzatish** | Ikki audit topilmalari tuzatildi (2a-bo'lim), qayta tekshiruv kutilmoqda. Keyin ikki telefonda sinov |
| **Pilot** | **Dalil yetarli emas** | 0/50. Mahsulot ma'lumoti va reklama yo'q |

## 2. Tekshirish uchun PR'lar

Hammasi `main` `c147640` dan, migratsiyasiz. **Tartib: #115, #118, #116, #117, oxirida shu hisobot (#119).** #115 dan boshqalarida ham uning commit'lari bor: #115 `main` ga tushgach ular diff'dan o'zi yo'qoladi. Hammasi "Create a merge commit" bilan: squash bo'lsa qolganlarida ziddiyat chiqadi.

| PR | Head | Nima | Nimaga diqqat |
|---|---|---|---|
| [#115](https://github.com/RoziboyRoziboyev/Sellera/pull/115) M69 | `42d4055` | Telegram kartasi: vaqt chegarasi, o'chirilgan karta, parallel tahrir | `hasTimeFor`, `leaveLocked`, `withDeadline`, `lockCardSend` |
| [#118](https://github.com/RoziboyRoziboyev/Sellera/pull/118) M68 | `d73170f` | Tiklash mashqi ommaviy logga buyurtma sonini yozmaydi | Tekshiruvlar zaiflashmaganmi |
| [#116](https://github.com/RoziboyRoziboyev/Sellera/pull/116) M70–M76 | `17e1fe4` | Pilot repetitsiyasi, faqat test | `cashProblems`: kutilgan summa testning o'zidan |
| [#117](https://github.com/RoziboyRoziboyev/Sellera/pull/117) M75 | `28f2867` | Telefonda reklama hisobotida "Bekor" soni | Tor ekranda sig'ishi |

## 2a. Audit topilmalari (2027-01-02)

**1. #115, ishchining vaqti.** Topilma to'g'ri, xavf `main` da ham bor edi: ishchi 50-soniyada ham yangi so'rov boshlay olardi, so'rov esa 15 soniyagacha kutadi. Soxta Telegram butunlay osilganda #115 ning oldingi holatida (`12c1bed`) cron 60 soniyadan oshdi.

| Holat | Endi | Dalil |
|---|---|---|
| Telegram osilgan | Pastdagi vaqt jadvali. Boshlanmagan qator bazaga yozilmaydi, qulfi 60 s da tugagach o'zi qaytadi | `telegram-slow.spec.ts`, `outbox-worker.test.ts` |
| Vaqt oz qoldi | Yangi xabar faqat to'liq 15 s qolganda boshlanadi, tahrir qolgan vaqtga qisqaradi (kamida 5 s). Urinish sanalmaydi | `telegram-handler.test.ts` |
| 429 | Aytilgan vaqtdan keyin qaytadi, urinish sanalmaydi, o'sha karta tahrirlanadi | ikkalasi |
| O'chirilgan karta, ikki parallel ishchi | Yangi kartani faqat qulfni olgani yuboradi, ikkinchisi navbatga qaytib, uni tahrirlaydi | Eski kodda yiqildi, yangisida o'tdi |
| Xabar ketdi, raqami saqlanmadi | Saqlash 3 martagacha qaytariladi | `telegram-handler.test.ts` |
| 24 soatdan eski qator | Vaqt yetmasa `dead` bo'lmaydi, urinish oshmaydi (`attempts=7` da ham). 429 esa haqiqiy urinish, sanaladi | `telegram-slow.spec.ts`, `outbox-worker.test.ts` |

Karta qulfi mavjud `rate_limits` jadvalida, 60 soniyalik, migratsiyasiz.

**Vaqt chegaralari:**

| | Yangi qator boshlanmaydi | Telegram/Meta so'rovi tugaydi | Yozuvlar bilan jami |
|---|---|---|---|
| Cron | 45 s (Meta 39,5 s, yangi Telegram xabari 35 s) | 50 s | 55 s |
| Tezkor yuborish | 25 s da yangi xabar, 35 s da tahrir | 40 s | 45 s |

Oxirgi 5 s bazaga yozish uchun. Pochta, agent va CRM qismi ham 55 s dan keyin keyinga surishni yozmaydi.

**Ikkinchi audit (18:14), ikkala topilma takrorlandi:**

| Holat | `5a6d231` | `42d4055` |
|---|---|---|
| 20 ta tahrir, baza 300 ms (soxta soat) | 60 100 ms | 55 000 dan oshmaydi |
| 20 ta tahrir, baza 400 ms | 61 800 ms | oshmaydi |
| 20 ta tahrir, baza 1 000 ms | 69 000 ms | oshmaydi |
| Tezkor yuborish, 10 ta tahrir, 300 / 400 / 1 000 ms | 47 400 / 48 200 / 53 000 ms | 45 000 dan oshmaydi |
| Pochta qismi, 10 qator, 1 000 ms | 59 000 ms | 55 000 dan oshmaydi |
| Haqiqiy PostgreSQL, 20 karta, `outbox` yozuvi 400 ms | 60 s dan oshdi | **50,4 s**, 4 yurishning hammasida |
| Haqiqiy PostgreSQL, 25 soatlik, `attempts=7`, ~9 s qolgan | `dead`, 8 | `processing`, 7; qulfdan keyin bir marta yuborildi |

**Kafolat sharti va narxi:**
- Chegara oxirgi qatorning baza amallari jami 5 soniyaga sig'sa amal qiladi. Baza butunlay osilsa, funksiya 60 soniyada uziladi: qatorlar yo'qolmaydi (qulf), lekin aynan o'sha paytda ketgan bitta yangi karta takrorlanishi mumkin.
- Vaqt yetmagan qator qulf tugagandan keyingi cron'da ketadi, ya'ni odatda 1–2 daqiqaga kechikadi.
- Pochta, agent va CRM'da 24 soatdan eski qator vaqt yetmaganda hali ham `dead` bo'lishi mumkin. Bu `main` dagi eski xatti-harakat, #115 doirasidan tashqarida, **tuzatilmagan**. Pilot COD va Telegram'ga ta'sir qilmaydi.

**Qolgan chegara:** Telegram yangi xabarni qabul qilib, javobi 15 soniyada yetib kelmasa, u borgan-bormaganini bilib bo'lmaydi (Bot API'da takrorni aniqlash kaliti yo'q). Bunda qayta yuboriladi: takror karta chiqishi mumkin, lid esa yo'qolmaydi. Eski kartadagi tugma buyurtmani buzmaydi (M62).

**2. #116, 50 lid puli.** Har buyurtma `order_id` bo'yicha alohida: jami, yetkazishdan oldingi COD, yetkazilgach COD 0 va aynan bitta `cash / paid` yozuv shu summada; qolganlarida to'lov yo'q. Test bazada uch xatoni ataylab yasaydi va ularni topadi: ikki to'lov summasi almashgan, to'lov yetkazilmagan buyurtmaga yozilgan, ikki to'lov bitta buyurtmada. Birinchi ikkitasida **jami va sonlar o'zgarmaydi**, ya'ni eski tekshiruv ularni ko'rmasdi.

**3. #119, pilot statistikasi.** Birinchi amal, birinchi qo'ng'iroq urinishi va haqiqiy aloqa alohida (`docs/pilot-checklist.md`, 2-bo'lim). Oldingi tahrirda "Tasdiqlash" va "Bekor" birinchi aloqa deb sanalgani xato edi.

**#117 va #118 qizil CI.** Sababi #115 tuzatadigan beqaror test ([#117](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53280628783), [#118](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53280650182), 213-satr). Qayta yurgizilmadi: tuzatish branch'larga qo'shildi, yangi commit'da CI birinchi urinishda yashil.

## 2b. Testlar

Beshala PR birlashgan holatda, mahalliy, retries=0:

| To'plam | Natija |
|---|---|
| Unit | 711 / 711 |
| Haqiqiy bazali brauzer testi | 47 / 47, bitta yurishda |
| Fixture E2E | 82 / 82, bitta yurishda |
| SQL | 32 / 32 (PostgreSQL 16) |
| Telegram testlari 20 marta ketma-ket (osilgan holatdan tashqari) | 120 / 120 |
| Osilgan Telegram va 25 soatlik xabar, 3 marta | 6 / 6 |
| 50 lid repetitsiyasi 3 marta (birinchi auditdan keyin, `39b908d`) | 9 / 9 |
| Lint, typecheck, build | toza |

Yo'ldagi yiqilishlar: 20 martalik birinchi yurishda 429 testi 20/20 yiqildi. Sababi testdagi SQL shartida qavs yo'qligi edi, boshqa do'kon qatorlari ham sanalgan. Tuzatilgach 120 / 120. Shu xato bilan #115 ning oraliq commit'i `57b3096` ham CI'da [yiqilgan](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53285643451), keyingi `5a6d231` da tuzatilgan.

GitHub CI, har head'ning birinchi urinishi:

| PR | `check` | `migrations` | `integration` |
|---|---|---|---|
| #115 `42d4055` | ✅ | ✅ | ✅ [yurish](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53303431933) |
| #116 `17e1fe4` | ✅ | ✅ | ✅ [yurish](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53303460137) |
| #117 `28f2867` | ✅ | ✅ | ✅ [yurish](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53303461819) |
| #118 `d73170f` | ✅, tiklash mashqi ✅ | ✅ | ✅ [yurish](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53303463732) |

## 3. Bosqichlar

| Bosqich | Holat | Dalil |
|---|---|---|
| **M68** versiya | ✅ | `main` = production = `c147640`, sxema 36 / 36, `ok: true` (14:22) |
| **M68** zaxira | ✅ | [Zaxira 53277862554](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53277862554), 14:23, `c147640` |
| **M68** tiklash | ✅ | [Mashq 53278510148](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53278510148), 14:29: aynan shu zaxira (`run_id=53277862554`) bir martalik bazaga tiklandi. Sxema 36 / 36, 36 migratsiya, 27 jadval, `smoke_m35 OK`, heartbeat 200 |
| **M68** production huquqlari | ✅ | **ChatGPT auditi tekshirdi** (2027-01-02, asoschi yetkazdi): sxema 36 / 36, to'rt yangi funksiya `anon` va `authenticated` ga yopiq, trigger faol, 8 ta cron oxirgi bajarilishida xato yo'q, `dead` va kechikkan navbat 0. Claude production bazasiga kirmagan |
| **M69** | ✅ | Ikki sabab boshqariladigan kechikish bilan ajratildi, keyin vaqt chegarasi va parallel yuborish (2a-bo'lim), 120 / 120 (#115) |
| **M70** lokal | ✅ | Noldan do'kon, ikki do'kon ajralishi, Telegram'siz ish (#116) |
| **M70** production paneli | **asoschi amali** | 4-bo'lim |
| **M71** | **ma'lumot kutilmoqda** | Dona va paket summalari sun'iy mahsulotda checkout = baza = kabinet = Telegram = naqd |
| **M72** lokal | ✅ | Quyidagi jadval |
| **M72** ikki telefon | **kutilmoqda** | `docs/M60-qurilma-sinovi.md` |
| **M73** lokal | ✅ | Kabinet havolasi → kampaniya, ad set, e'lon; Meta hodisalari |
| **M73** haqiqiy Meta | **sinalmagan** | Pixel va token yo'q |
| **M74–M76** hisob | ✅ lokal | 50 lid, 7 xil yo'l, har buyurtma to'lovi alohida, qayta hisob (#116). Haqiqiy: 0/10, 0/25, 0/50 |

**M72 lokal qamrovi** (haqiqiy baza, soxta tashqi xizmat):

| Ssenariy | Test |
|---|---|
| Orqaga, paket almashtirish, dublikat yo'q, 429 | `mobile-checkout.spec.ts` |
| 3 daqiqalik uzatish: 170 s da yo'q, 181 s da bitta | `pilot-rehearsal.spec.ts` |
| Ikki marta bosish, ikki operator, yetkazildi va qaytdi bir lahzada | `cod.spec.ts`, `operators.spec.ts` |
| COD'da bitta to'lov, qaytgan va bekorda yo'q | `cod.spec.ts`, `pilot-rehearsal.spec.ts` |

Production'da haqiqiy kechikish 3 daqiqa + navbatdagi cron (har daqiqada), ya'ni taxminan 4 daqiqagacha. Jonli o'lchanmagan.

**M73 hodisalar** (`meta.spec.ts`, mahalliy):

| Hodisa | Kutilgan | Amalda |
|---|---|---|
| Lead, InitiateCheckout | brauzer va server bir xil ID bilan | ✅ |
| COD tanlash, tasdiq, jo'natish | Purchase 0 | 0 |
| Yetkazildi | Purchase 1, serverdan | 1 |
| Natija sahifasini qayta ochish, boshqa brauzer, qayta urinish | qo'shimcha 0 | 0 |
| Bekor, qaytgan | Purchase 0 | 0 |

## 4. Reklamaga tayyorlik

| Band | Holat |
|---|---|
| Sayt, sxema, CI, zaxira, tiklash | **tayyor** |
| COD yo'li, operator, pul hisobi, ikkinchi do'kondan ajralish | **tayyor** (mahalliy dalil) |
| Mahsulot, narx, rekvizit, operator, sarf chegarasi | **asoschi amali kerak** |
| Android Instagram va iPhone Safari | **asoschi amali kerak** |
| Ogohlantirish: "Sellera ops" guruhi yoki kuniga 3 marta qarash | **asoschi amali kerak.** Kim va soat nechada ekani belgilanmaguncha kuzatuv yo'q |
| Navbat va cron | **tayyor** (ChatGPT auditi). Reklama kuni yana bir qaraladi |
| `/admin/sellers/<do'kon>` tayyorlik kartasi | **asoschi amali kerak** (do'kon ma'lumoti kiritilgach) |
| Meta Pixel va CAPI | **asoschi qarori** |
| Nosoz | topilmadi |

**Ma'lum xavflar:**
- **Robot tekshiruvi Instagram'da ishlamasa**, bitta sahifa soatiga 30 ta shunday lidni qabul qiladi, keyingisi rad etiladi. Telefon sinovi buni ko'rsatadi. Belgisi: `/admin/health` → Lid to'siqlari → `unverified_funnel_limit`. Egasi: Claude, sinov natijasidan keyin.
- **Zaxirada kirish akkauntlari, rasmlar va kalitlar yo'q.** Rasmlarning asl nusxasi asoschida.
- **Buyurtmalar CSV eksporti yo'q** (faqat operatorlar faoliyati). 50 lid uchun qo'lda yetadi.
- **"Operator ko'rgan vaqt" va haqiqiy aloqa yozilmaydi.** Tizimda faqat birinchi amal va "Qo'ng'iroq qildim" bor, qolgani qo'lda yuritiladi.
- **Telegram'siz do'konda yangi lid haqida bildirishnoma kelmaydi.** Kimdir kabinetni ochib turishi kerak.
- `main` himoyasi, yurist (#79) va inson dasturchining pul kodi tekshiruvi ochiq. Birinchisi hozir, qolgan ikkisi boshqa sotuvchilardan oldin.

## 5. Production huquqlarini qayta tekshirish (faqat o'qish)

2027-01-02 da tekshirilgan (3-bo'lim). Keyingi migratsiyadan keyin takrorlash uchun.

Supabase → SQL Editor:

```sql
select public.schema_version() as sxema, (select count(*) from public.schema_migrations) as migratsiya;
select version, name from public.schema_migrations where version >= 35 order by 1;
select tgname, tgenabled from pg_trigger where tgname = 'orders_zz_status_version';
select p.proname, r.rolname, has_function_privilege(r.rolname, p.oid, 'execute') as ochiq
from pg_proc p cross join (values ('anon'), ('authenticated')) r(rolname)
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('return_lead_order', 'apply_operator_action', 'save_order_followup', 'bump_order_status_version');
```

Kutiladi: 36 va 36; `0035_m60_return_lead`, `0036_m62_operator_guard`; trigger `O`; hamma `ochiq` = `false`.

## 6. Davom etish nuqtasi

Avtomatik kuzatuv o'rnatilmagan. Keyingi ish quyidagi hodisadan boshlanadi:

| Hodisa | Ish |
|---|---|
| Mahsulot ma'lumoti keldi | M71: qoralama sahifa, summalar jadvali |
| Telefon varag'i to'ldirildi | M72 tahlili |
| Asoschi reklamani yoqdi va vaqtini aytdi | M74, birinchi 10 lid |
| 25, keyin 50 lid | M75, M76 (`docs/pilot-checklist.md`) |
