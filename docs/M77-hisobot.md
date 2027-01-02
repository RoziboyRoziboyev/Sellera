# M68–M77 — Birinchi haqiqiy savdolardan oldingi hisobot

Holat: 2027-01-02, 15:30 Toshkent. Merge qilinmagan, production sozlamalari va baza sxemasi o'zgartirilmagan. Haqiqiy do'kon, buyurtma va statistika bu yerda yo'q.

## 1. Qaror

| Xulosa | Qaror | Asos |
|---|---|---|
| **Texnik** | **Avval tuzatish** | To'siq darajasidagi xato topilmadi. #115 va #117 tekshirilib qo'shilsin, ikki telefonda sinov o'tsin |
| **Pilot** | **Dalil yetarli emas** | 0/50. Mahsulot ma'lumoti va reklama yo'q |

## 2. Tekshirish uchun PR'lar

Hammasi `main` `c147640` dan, migratsiyasiz, birga qo'shilganda ziddiyat yo'q. **Tartib: #115 birinchi** (pastdagi CI jadvaliga qarang), keyin #118, #116, #117, oxirida shu hisobot (#119).

| PR | Head | Nima | Nimaga diqqat |
|---|---|---|---|
| [#115](https://github.com/RoziboyRoziboyev/Sellera/pull/115) M69 | `12c1bed` | Kechikkan eski tahrir Telegram kartasini eskirtirmaydi; beqaror test | `syncOrderCard`: to'xtashi, "xabar o'chirilgan", guruh almashgan, 429 |
| [#118](https://github.com/RoziboyRoziboyev/Sellera/pull/118) M68 | `fd3baa2` | Tiklash mashqi ommaviy logga buyurtma sonini yozmaydi | Tekshiruvlar zaiflashmaganmi |
| [#116](https://github.com/RoziboyRoziboyev/Sellera/pull/116) M70–M76 | `0c83ae4` | Pilot repetitsiyasi, faqat test | Kutilgan qiymatlar ilovadan emas, testning o'zidan hisoblanganmi |
| [#117](https://github.com/RoziboyRoziboyev/Sellera/pull/117) M75 | `933c6ae` | Telefonda reklama hisobotida "Bekor" soni | Tor ekranda sig'ishi |

GitHub CI, birinchi urinish, qayta yurgizilmagan:

| PR | `check` | `migrations` | `integration` |
|---|---|---|---|
| #115 | ✅ | ✅ | ✅ |
| #116 | ✅ | ✅ | ✅ |
| #117 | ✅ | ✅ | ❌ [37 o'tdi, 1 yiqildi](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53280628783) |
| #118 | ✅, tiklash mashqi ✅ | ✅ | ❌ [37 o'tdi, 1 yiqildi](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53280650182) |

Ikki yiqilish ham `operators.spec.ts` 213-satr, M69 dagi o'sha matn: bu branch'larda #115 tuzatishi yo'q. Tasodifan yashil chiqarish uchun qayta yurgizilmadi. #115 qo'shilgach ikkala branch `main` bilan yangilanadi va CI **yangidan** yashil bo'lishi shart.

To'rttasi birlashgan holatda, mahalliy:

| To'plam | Natija |
|---|---|
| Unit | 684 / 684 |
| Haqiqiy bazali brauzer testi | 43 / 43, bitta yurishda, retries=0 |
| Fixture E2E | 82 / 82, bitta yurishda |
| SQL | 32 / 32 (PostgreSQL 16) |
| Lint, typecheck, build | toza |

## 3. Bosqichlar

| Bosqich | Holat | Dalil |
|---|---|---|
| **M68** versiya | ✅ | `main` = production = `c147640`, sxema 36 / 36, `ok: true` (14:22) |
| **M68** zaxira | ✅ | [Zaxira 53277862554](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53277862554), 14:23, `c147640` |
| **M68** tiklash | ✅ | [Mashq 53278510148](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53278510148), 14:29: aynan shu zaxira (`run_id=53277862554`) bir martalik bazaga tiklandi. Sxema 36 / 36, 36 migratsiya, 27 jadval, `smoke_m35 OK`, heartbeat 200 |
| **M68** production huquqlari | **kutilmoqda** | Supabase'ga kirish yo'q edi. Mahalliy bazada to'rt yangi funksiya `anon` va `authenticated` ga yopiq, trigger yoqilgan. Production uchun so'rov 5-bo'limda |
| **M69** | ✅ | Ikki sabab boshqariladigan kechikish bilan ajratildi, 80 / 80 (#115) |
| **M70** lokal | ✅ | Noldan do'kon, ikki do'kon ajralishi, Telegram'siz ish (#116) |
| **M70** production paneli | **asoschi amali** | 4-bo'lim |
| **M71** | **ma'lumot kutilmoqda** | Dona va paket summalari sun'iy mahsulotda checkout = baza = kabinet = Telegram = naqd |
| **M72** lokal | ✅ | Quyidagi jadval |
| **M72** ikki telefon | **kutilmoqda** | `docs/M60-qurilma-sinovi.md` |
| **M73** lokal | ✅ | Kabinet havolasi → kampaniya, ad set, e'lon; Meta hodisalari |
| **M73** haqiqiy Meta | **sinalmagan** | Pixel va token yo'q |
| **M74–M76** hisob | ✅ lokal | 50 lid, 7 xil yo'l, qayta hisob (#116). Haqiqiy: 0/10, 0/25, 0/50 |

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
| `/admin/health`: navbatda `dead`, oxirgi cron; `/admin/sellers/<do'kon>` tayyorlik kartasi | **asoschi amali kerak.** Panelga kirmadim |
| Meta Pixel va CAPI | **asoschi qarori** |
| Nosoz | topilmadi |

**Ma'lum xavflar:**
- **Robot tekshiruvi Instagram'da ishlamasa**, bitta sahifa soatiga 30 ta shunday lidni qabul qiladi, keyingisi rad etiladi. Telefon sinovi buni ko'rsatadi. Belgisi: `/admin/health` → Lid to'siqlari → `unverified_funnel_limit`. Egasi: Claude, sinov natijasidan keyin.
- **Zaxirada kirish akkauntlari, rasmlar va kalitlar yo'q.** Rasmlarning asl nusxasi asoschida.
- **Buyurtmalar CSV eksporti yo'q** (faqat operatorlar faoliyati). 50 lid uchun qo'lda yetadi.
- **"Operator ko'rgan vaqt" yozilmaydi.** Birinchi aloqa vaqti bor.
- **Telegram'siz do'konda yangi lid haqida bildirishnoma kelmaydi.** Kimdir kabinetni ochib turishi kerak.
- `main` himoyasi, yurist (#79) va inson dasturchining pul kodi tekshiruvi ochiq. Birinchisi hozir, qolgan ikkisi boshqa sotuvchilardan oldin.

## 5. Production huquqlarini tekshirish (faqat o'qish)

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
