# Sellera — Kundalik operatsiyalar (Runbook)

Ushbu qo'llanma production ishlayotganda tez-tez uchraydigan vazifalar va muammolarni hal qilish uchun.

---

## 1. Yangi sotuvchini ulash (30 daqiqada)

### 1-usul — Asoschi paneli orqali (asosiy yo'l, terminalsiz)

1. Sotuvchidan oling: do'kon nomi, mahsulot nomi, narxlar (1/2/3 dona), rasmlar (3–5 ta, `jpg/jpeg/png/webp`, har biri `≤ 3 MB`), matnlar (afzalliklar, sharhlar, FAQ), Telegram guruh (yoki guruh admini), Pixel ID (bo'lsa).
2. `https://sellera.uz/admin/sellers` → **+ Yangi sotuvchi** (`/admin/sellers/new`) orqali do'kon nomi va slugini yarating (`telegram_connect_code` avtomatik beriladi).
3. Do'kon sahifasida (`/admin/sellers/<slug>`) **+ Yangi voronka** tugmasini bosib, mahsulot nomi, MXIK (ixtiyoriy), voronka slugi, narx, paketlar (1/2/3 dona), to'lov usullari (COD/predoplata) va `abandon_after_sec` ni kiriting. Voronka **Qoralama (draft)** holatida yaratiladi.
4. **Mazmun** tabida (`/admin/funnels/<slug>/content`) rasmlarni yuklang (bitta so'rovda 1 rasm, ≤ 3 MB), sarlavha, tavsif, afzalliklar, sharhlar (tasdiq belgisini faqat haqiqiy isbot bo'lganda yoqing), FAQ va aksiya taymerini (Toshkent vaqtida) kiriting.
5. **Oldindan ko'rish** (`/admin/funnels/<slug>/preview`) orqali ko'rinishni tekshiring.
6. **Telegram va Meta ulash (`/admin/sellers/<slug>`):**
   - **Telegram guruh:** `Telegram guruh` blokida `startgroup` havolasini sotuvchiga yuboring (yoki botni guruhga qo'shib `/start <kod>` yuborishini ayting). So'ng **Holatni yangilash** va **Test xabar yuborish** tugmalari bilan tekshiring.
   - **Meta Pixel va CAPI:** `Meta Pixel va CAPI` blokida Pixel ID (14–17 raqam), valyuta (`USD` va Markaziy bank kursi yoki `UZS`) hamda CAPI tokenni kiriting va saqlang (token Supabase Vault'da saqlanadi).
7. **Faollashtirish:** **Sozlamalar** sahifasidagi holat panelida **Faollashtirish** tugmasini bosing (sarlavha, ≥1 rasm, ≥1 paket va narx > 0 bo'lishi shart).
8. **Telefonda tekshirish:** `https://sellera.uz/shop/<mahsulot-slug>` sahifasini ochib, rasmlar, paketlar va taymerni ko'zdan kechiring hamda 1 ta test COD buyurtma yuboring.

### 2-usul — CLI skriptlar (zaxira / avtomatlashtirish)

Terminal orqali kiritish kerak bo'lganda (`onboard:seller`, `funnel:content:prod`, `meta:connect`):

1. Kompyuterda `.env.production.local` faylida `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL`, `TELEGRAM_BOT_USERNAME` borligini tekshiring.
2. **Voronka va paketlarni yaratish (`onboard:seller`):**
   ```bash
   npm run onboard:seller -- \
     --shop "Do'kon nomi" \
     --shop-slug dokon-slug \
     --product "Mahsulot nomi" \
     --slug mahsulot-slug \
     --price 199000 \
     --old-price 350000 \
     --offer2 349000 \
     --offer3 398000
   ```
   Tasdiqlash so'ralganda `ha` deb yozing. (Qayta ishga tushirilsa, mavjud mahsulot qayta ishlatiladi va voronka mazmuni o'zgarmaydi — mazmun faqat `funnel:content` orqali yangilanadi.)
4. **Kontent papkasini tayyorlash (`pilots/<mahsulot-slug>/`):**
   - `pilots/_example/` dan namuna olib, `pilots/<mahsulot-slug>/funnel.json` va `pilots/<mahsulot-slug>/images/` ni tayyorlang (bu papka `.gitignore` da, Git'ga tushmaydi).
5. **Oldindan tekshirish (`--dry-run` — hech narsa yuklamaydi):**
   ```bash
   npm run funnel:content:prod -- --dir pilots/<mahsulot-slug> --dry-run
   ```
6. **Matn va rasmlarni production'ga yuklash:**
   ```bash
   npm run funnel:content:prod -- --dir pilots/<mahsulot-slug> --prod
   ```
   > **Eslatma:** Landing sahifasi 60 soniya keshlanadi (`FUNNEL_REVALIDATE_SECONDS`), shuning uchun yangilangan mazmun saytda **1 daqiqagacha** kechikib ko'rinishi mumkin. Eski rasmlar Storage'dan avtomatik o'chirilmaydi.
7. Chiqqan **Telegram guruhni ulash** havolasini sotuvchiga yuboring — u botni guruhga qo'shsin va admin qilsin.
8. **Telefonda tekshirish:** `https://sellera.uz/shop/<mahsulot-slug>` sahifasini ochib, rasmlar, paketlar va taymerni ko'zdan kechiring hamda 1 ta test COD buyurtma yuborib, Telegram guruhga xabar tushganini tekshiring.

### Namuna landing (`namuna`) ni chiqarish

Bosh sahifadagi *"Namunani ko'rish"* (`/shop/namuna`) tugmasi uchun:
```bash
npm run onboard:seller -- \
  --shop "Namuna do'kon" \
  --shop-slug namuna \
  --product "Aqlli soat" \
  --slug namuna \
  --price 199000 \
  --old-price 350000 \
  --offer2 349000 \
  --offer3 398000

npm run funnel:content:prod -- --dir pilots/namuna --dry-run
npm run funnel:content:prod -- --dir pilots/namuna --prod
```


**Tayyorlik kartasi (M18):** `/admin/sellers/<slug>` tepasidagi "Pilotga tayyorlik" kartasi hammasi ✅ bo'lguncha real reklamani yoqmang. "Sotuvchi rekvizitlari" qatori ❌ bo'lsa: voronka mazmuni sahifasida nom, telefon, manzil, email va qaytarish tartibini kiriting (xaridor ularni `/shop/<slug>/shartlar` da ko'radi).

---

## 2. Telegram xabari kelmadi — nimani tekshirish

1. **Outbox holatini ko'ring:**
   ```bash
   npx tsx --env-file=.env.production.local scripts/outbox-status.ts
   ```
   Agar `telegram.send` da `pending` yoki `dead` bo'lsa — 3-bo'limga qarang.
2. **Guruh ulanganini tekshiring:** Supabase SQL Editor'da:
   ```sql
   select id, slug, telegram_chat_id, telegram_connect_code from workspaces;
   ```
   `telegram_chat_id` bo'sh (`null`) bo'lsa — sotuvchi botni guruhga qo'shmagan yoki `/start <code>` yubormagan.
3. **Bot huquqini tekshiring:** bot guruhda a'zo (yaxshisi Admin) ekanini tekshiring.
4. **Webhook holatini tekshiring:**
   ```bash
   curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getWebhookInfo"
   ```
   `url` maydoni `https://sellera.uz/api/webhooks/telegram` bo'lishi va `last_error_message` bo'lmasligi kerak.

---

## 3. Outbox tiqilib qoldi yoki `dead` yozuvlar chiqdi

1. **Holatni ko'rish:**
   ```bash
   npx tsx --env-file=.env.production.local scripts/outbox-status.ts
   ```
2. **Sababini ko'rish (dry-run — bazani o'zgartirmaydi):**
   ```bash
   npx tsx --env-file=.env.production.local scripts/outbox-requeue.ts --topic telegram.send
   ```
   Yoki aniq ID bo'yicha:
   ```bash
   npx tsx --env-file=.env.production.local scripts/outbox-requeue.ts --id 123
   ```
   > **Eslatma:** `crm.*` (5crm) yozuvlari M8 kechiktirilgani uchun `dead` yoki `pending` bo'lishi normal — `outbox:requeue` ularga tegmaydi.
3. **Muammo hal bo'lgach qayta navbatga qo'yish (`--apply`):**
   ```bash
   npx tsx --env-file=.env.production.local scripts/outbox-requeue.ts --topic telegram.send --apply
   ```
   Keyingi 1 daqiqa ichida `/api/cron/outbox` ularni qayta yuboradi.

---

## 4. Abandon ishlamayapti (3 daqiqada 🔴 ga o'tmayapti)

1. Supabase SQL Editor'da cron ishga tushganini tekshiring:
   ```sql
   select jobid, status, return_message, start_time
   from cron.job_run_details
   order by start_time desc
   limit 15;
   ```
2. `net._http_response` jadvalidan `/api/cron/abandon` javobini tekshiring:
   ```sql
   select status_code, content, created
   from net._http_response
   order by created desc
   limit 10;
   ```
   - `401`: Vault'dagi `sellera_cron_secret` Vercel'dagi `CRON_SECRET` bilan mos emas.
   - `404` yoki timeout: Vault'dagi `sellera_site_url` noto'g'ri (`https://sellera.uz` bo'lishi kerak, oxirida `/` siz).
3. Qo'lda sinash:
   ```bash
   curl -X POST https://sellera.uz/api/cron/abandon \
     -H "Authorization: Bearer <CRON_SECRET>"
   ```

---

## 5. Sentry'da xato ko'rish

1. [sentry.io](https://sentry.io) → `Sellera` loyihasi → **Issues**.
2. Filtrlash uchun teglar: `source:api`, `source:outbox`, `topic:telegram.send`.
3. Telefon raqami (`998...`), token va cookie'lar `beforeSend` orqali avtomatik `[REDACTED]` qilinadi — xatoni `order_id` yoki vaqt bo'yicha toping.

---

## 6. Meta `Test events` bilan tekshirish va USD kursini yangilash

1. Meta Events Manager → Pixel → **Test events** bo'limini oching va `TEST...` kodini oling.
2. Vercel → Environment Variables → `META_TEST_EVENT_CODE` ga shu kodni qo'yib, redeploy qiling (**sinov tugagach albatta olib tashlang**).
3. Saytdan landing, lid, checkout va (onlayn to'lov bo'lsa) natija sahifasidan o'ting.
4. **Test events** oynasida quyidagilarni tekshiring:
   - `PageView` va `ViewContent` (landing sahifasidan USD qiymat bilan);
   - `Lead` (**Browser** va **Server** dan bir xil `event_id` va USD qiymat bilan kelib, **"Deduplicated"** holatiga o'tishi);
   - `InitiateCheckout` (checkout sahifasida Browser + Server);
   - `Purchase`: to'liq onlayn to'lovda darhol (Browser + Server); COD'da buyurtma berilganda emas, operator "Yetkazildi"ni bosganda (faqat Server). Jadval: `docs/M61-meta-hodisalar.md`.

### Meta'ni ulash va USD kursini yangilash
Meta reklama kabinetida event qiymatlari USD da yuboriladi (bazadagi narxlar esa so'm/tiyinda qoladi):
- **Qachon:** yangi sotuvchiga Pixel + CAPI ulashda, shuningdek oyda bir marta yoki kurs **~3% dan ko'p** o'zgarganda.
- **Manba:** O'zbekiston Respublikasi Markaziy bankining rasmiy kursi ([cbu.uz](https://cbu.uz)).
- **1-usul (asosiy tavsiya — `meta:connect`):** `.env.production.local` da `META_PIXEL_ID`, `META_CAPI_TOKEN` (faqat token qo'shish/yangilashda), `META_CURRENCY=USD` va `META_USD_RATE_UZS=<KURS>` ni yozib, avval `--dry-run`, keyin haqiqiy ishga tushiring (mahsulot, voronka, paketlar, Telegram va Atmos'ga tegmaydi):
  ```bash
  npm run meta:connect -- --shop-slug <slug> --dry-run
  npm run meta:connect -- --shop-slug <slug>
  ```
  *(Faqat kursni yangilashda `META_CAPI_TOKEN` ni bo'sh qoldiring — Vault'dagi mavjud tokenga tegilmaydi.)*
  Har ishga tushirishdan keyin `META_PIXEL_ID` va `META_CAPI_TOKEN` ni `.env.production.local` dan o'chiring (keyingi sotuvchiga eski token yozilmasligi uchun).
- **2-usul (Supabase SQL Editor — faqat USD kursini yangilash):** `integrations.config` ichida `usd_rate_uzs` ni `jsonb_set` bilan yangilang (`<KURS>` o'rniga Markaziy bank kursini qo'ying):
  ```sql
  update public.integrations
  set config = jsonb_set(
    coalesce(config, '{}'::jsonb),
    '{usd_rate_uzs}',
    to_jsonb(<KURS>::numeric),
    true
  ) || jsonb_build_object('usd_rate_set_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
  where workspace_id = '<WORKSPACE_ID>'
    and provider = 'meta_capi'
    and config->>'currency' = 'USD';
  ```
  *(Natija `UPDATE 1` bo'lishi kerak; `UPDATE 0` chiqsa `<WORKSPACE_ID>` yoki valyutani (`config->>'currency' = 'USD'`) tekshiring.)*
- **Kurs sanasi (M18):** panel, `meta:connect` va `onboard:seller` kurs o'zgarganda `usd_rate_set_at` ni yozadi (kurs o'sha bo'lsa sana o'zgarmaydi). Kurs 7 kundan eski yoki sanasi noma'lum bo'lsa — tayyorlik kartasi va ops xulosasida ⚠️. Kurs eskirgani uchun Meta event'lari to'xtamaydi; Markaziy bank kursini kamida haftada bir yangilang.
- **Kesh:** Landing sahifasi `60` soniya keshlanadi (`FUNNEL_REVALIDATE_SECONDS`), yangilangan kurs 1 daqiqagacha ko'rinadi.

---

## 7. To'lov callback'i kelmadi (`webhook_logs`)

1. Supabase SQL Editor'da oxirgi webhook yozuvlarini tekshiring:
   ```sql
   select id, provider, signature_valid, processed_at, error, created_at
   from webhook_logs
   where provider = 'atmos'
   order by created_at desc
   limit 20;
   ```
2. `signature_valid = false` bo'lsa: Vault'dagi Atmos `api_key` yoki `store_id` ni tekshiring.
3. Yozuv umuman yo'q bo'lsa: Atmos kabinetida callback URL `https://sellera.uz/api/webhooks/atmos/<workspace_id>` to'g'ri kiritilganini va IP `ATMOS_ALLOWED_CIDR` (`92.63.207.0/24`) ga mosligini tekshiring.

---

## 8. Xaridor ma'lumotini o'chirish so'rovi (`/admin/privacy`)

Xaridor shaxsiy ma'lumotlarini o'chirishni so'raganda qo'lda SQL **ishlatmang** (eski SQL `customers` jadvalidagi `unique (workspace_id, phone)` cheklovi tufayli ikkinchi xaridorda yiqiladi va `customers` da `updated_at` ustuni yo'q).

1. `https://sellera.uz/admin/privacy` sahifasini oching.
2. **1-qadam (Tekshirish / dry-run):** xaridor telefon raqamini kiriting → **"Tekshirish"** (`N ta buyurtma, M ta do'kon`). Yetkazilayotgan (`confirmed`/`shipped`) buyurtma bo'lsa, amal bloklanadi — avval buyurtmani yakunlang.
3. **2-qadam (Tasdiqlash):** `O'CHIRISH` so'zini yozib tasdiqlang. `erase_customer_data` barcha do'konlarda ism/telefon/manzil va texnik maydonlarni anonimlashtiradi (`customers.phone = 'erased:<uuid>'`, `orders.customer_phone = '000000000000'`), `crm.*` pending outbox yozuvlarini `dead` (`erased`) qiladi va `admin_audit_log` ga telefonsiz/ismsiz yozuv qo'shadi.
4. **Muhim:** Telegram guruhidagi eski xabarlar o'chmaydi — sotuvchiga ularni o'zi o'chirishini ayting. Amalni ortga qaytarib bo'lmaydi.

---

**GAPI agenti gaplashgan bo'lsa:** `erase_customer_data` Sellera'dagi suhbat matnini o'chiradi, lekin yozuv va matn GAPI'da qoladi. O'chirishdan **oldin** qo'ng'iroq raqamlarini oling va yozuvlarni GAPI tomonida alohida o'chirtiring:

```sql
select ac.gapi_call_id
from public.agent_calls ac
join public.orders o on o.id = ac.order_id
where o.customer_phone = '998XXXXXXXXX' and ac.gapi_call_id is not null;
```

## 9. Zaxira nusxa (Backup va tiklash)

Supabase Free tarifida avtomatik kunlik backup bo'lmagani uchun, `.github/workflows/db-backup.yml` har kecha (`22:17 UTC` = **03:17 Toshkent**) `public` sxemasini shifrlangan holda GitHub Artifact sifatida **14 kun** saqlaydi.

### 1. GitHub Secrets qo'shish (bir marta)
GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:
1. **`SUPABASE_DB_URL`:** Supabase Dashboard → `Sellera prod` → yuqoridagi **Connect** tugmasi → **Session pooler** (IPv4 bilan ishlaydigan `aws-0-...pooler.supabase.com:5432` ulanish satri; `[YOUR-PASSWORD]` o'rniga bazaning parolini qo'ying). *(Direct connection IPv6 bo'lgani uchun GitHub Actions'dan ulanmasligi mumkin — Session pooler ishlating.)*
2. **`BACKUP_PASSPHRASE`:** uzun tasodifiy parol iborasi yarating (`openssl rand -base64 32`) va **parol menejeriga** (masalan, 1Password / Bitwarden) saqlab qo'ying.
   > **Diqqat:** parol iborasi yo'qolsa, shifrlangan `.dump.gpg` fayllarni deshifrlashning imkoni yo'q.

### 2. Qo'lda ishga tushirish va 60 kunlik GitHub cheklovi
- Qo'lda zaxira olish uchun: GitHub → **Actions → DB Backup → Run workflow**.
- **60 kunlik to'xtash:** GitHub public repoda 60 kun davomida yangi commit bo'lmasa, rejalashtirilgan (`schedule`) workflow'larni avtomatik o'chirib qo'yadi. Agar **Actions → DB Backup** sahifasida *"This scheduled workflow is disabled..."* yozuvi chiqsa, **Enable workflow** tugmasini bosing.

### 3. Haftalik avtomatik tiklash mashqi va tiklash tartibi
- **Avtomatik mashq:** `.github/workflows/db-restore-drill.yml` har hafta yakshanba `23:17 UTC` (**dushanba 04:17 Toshkent**) da oxirgi shifrlangan artifactni (`≤ 48 soat`) yuklab, vaqtinchalik Postgres 17 ga tiklaydi va `schema_version()`, `schema_migrations`, qatorlar soni hamda `anon` huquqlarini tekshiradi (qo'lda ishga tushirish: GitHub → **Actions → DB Restore Drill → Run workflow**).
- Qo'lda lokal Postgres 17 da tiklab sinash tartibi:
1. GitHub → **Actions → DB Backup** → oxirgi run → **Artifacts** dan `sellera-db-YYYY-MM-DD` ni yuklab oling (arxiv bo'lsa ochib, `sellera-db-YYYY-MM-DD.dump.gpg` ni oling).
2. Deshifrlash (parol iborasini parol menejeridan kiritasiz):
   ```bash
   gpg --decrypt --output sellera.dump sellera-db-YYYY-MM-DD.dump.gpg
   ```
3. Yangi/bo'sh lokal Postgres 17 bazasiga avval `supabase/tests/ci-prelude.sql` ni (Supabase'ning `anon`, `authenticated`, `service_role` rollari va `auth`/`vault` stub'lari, chunki RLS policy va FK'lar ularga bog'liq), so'ng dump'ni tiklang:
   ```bash
   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ci-prelude.sql
   pg_restore --no-owner --clean --if-exists --schema=public -d "$TARGET_DB_URL" sellera.dump
   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f supabase/restore-lockdown.sql
   ```
   *(Eslatma: maqsadli bo'sh bazada `public` sxemasi allaqachon borligi sababli `pg_restore --clean --if-exists` oxirida `"schema public already exists"` ogohlantirishi chiqishi normal — xato emas.)*
4. Haqiqiy yangi Supabase loyihasiga tiklashda `ci-prelude.sql` kerak emas (u yerda rollar va `auth`/`vault` allaqachon bor), faqat quyidagi buyruq ishlatiladi:
   ```bash
   pg_restore --no-owner --schema=public -d "$TARGET_DB_URL" sellera.dump
   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f supabase/restore-lockdown.sql
   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/smoke_m35.sql
   ```
   > **Diqqat:** `restore-lockdown.sql` o'tkazib yuborilmasin. Supabase yangi obyektlarni `anon` ga o'zi ochadi, zaxira esa ularning yopilganini saqlamaydi: busiz mijozlar ma'lumoti va funksiyalar ommaviy kalit bilan ochiq qolishi mumkin. `smoke_m35.sql` "smoke_m35 OK" demaguncha saytni bu bazaga ulamang.

   Tiklashdan keyin vaqtinchalik `sellera.dump` faylini o'chiring (`rm -f sellera.dump`), so'ng quyidagi tartibda xizmatlarni tiklang:
   1. **Vault sirlari va `secret_id` bog'lanishi:**
      Yangi Supabase loyihasiga tiklashda `vault` sxemasi olinmagani uchun Vault sirlari yangi `id` (UUID) oladi va `integrations.secret_id` (hamda boshqa `*_secret_id` ustunlari) eski UUID'larga ishora qilib qoladi:
      - Platforma sirlari (`sellera_site_url`, `sellera_cron_secret`) ni Supabase SQL Editor'da `vault.create_secret(...)` bilan qayta kiriting.
      - Sotuvchi integratsiyalari uchun:
        - **Meta (`meta_capi`):** har bir sotuvchi uchun `npm run meta:connect -- --shop-slug <slug>` ni `META_CAPI_TOKEN` bilan ishga tushiring (voronka/paketlarga tegmaydi; eski `secret_id` `vault.secrets` da topilmasa avtomatik yangi Vault siri yaratib bog'laydi);
        - **Atmos (`atmos`):** `npm run onboard:seller` ni Atmos kalitlari va mavjud paket argumentlari bilan ishga tushiring.
      - **Tekshiruv SQL** (`secret_id`'si `vault.secrets` da yo'q integratsiyalar — `0` qator qaytishi shart):
        ```sql
        select i.id, i.workspace_id, w.slug as workspace_slug, i.provider, i.status, i.secret_id
        from public.integrations i
        join public.workspaces w on w.id = i.workspace_id
        left join vault.secrets s on s.id = i.secret_id
        where i.secret_id is not null
          and s.id is null;
        ```
   2. **`pg_cron` jadvallari:** `supabase/cron.sql` skriptini SQL Editor'da qayta ishga tushiring.
   3. **Telegram webhook:** `npm run telegram:set-webhook` orqali Telegram webhookni qayta ulang.
   4. **Storage rasmlari:** har bir faol voronka uchun `npm run funnel:content:prod -- --dir pilots/<slug> --prod` bilan `funnel-media` rasmlarini qayta yuklang.
   5. **Health tekshiruvi:** `https://sellera.uz/api/health` manzilini ochib, `"ok": true`, `"db": "ok"` va `"schema": { "ok": true }` qaytishini tasdiqlang.

### 4. Nima zaxiralanmaydi
- **Storage fayllari** (`funnel-media` bucket rasmlari — manbalari `pilots/` papkalarida saqlanadi).
- **Supabase Vault sirlari** (`vault` sxemasi xavfsizlik uchun olinmaydi — Atmos, Meta va `sellera_cron_secret` kalitlari tiklashdan keyin qayta kiritiladi).
- **`pg_cron` jadvallari** (`supabase/cron.sql` faylidan qayta ishga tushiriladi).

---

## 10. Asoschi paneli (`/admin`): parolni almashtirish va kirish muammolari

1. **Parolni almashtirish:**
   - Supabase Dashboard → **Authentication → Users** bo'limidan asoschi foydalanuvchisini oching → **Reset password** yoki **Send password recovery** (yoki foydalanuvchini yangi parol bilan yangilang).
   - Parol o'zgargandan keyin eski sessiyalar ham tugashi uchun kerak bo'lsa **Sign out user** ni bosing.
2. **403 (`Kirishga ruxsat berilmagan`) chiqsa:**
   - Vercel → **Settings → Environment Variables** da `ADMIN_EMAILS` qiymati kiritilganini va foydalanuvchi email'i bilan aniq mos kelishini tekshiring (katta-kichik harf farqi yo'q, vergul bilan ajratilgan).
   - O'zgartirishdan keyin **Redeploy** qiling (`ADMIN_EMAILS` bo'sh bo'lsa panel avtomatik yopiq bo'ladi).
3. **429 (`Juda ko'p urinish`) chiqsa:**
   - Login IP bo'yicha daqiqasiga `5` marta va email bo'yicha 15 daqiqada `10` marta cheklangan. 1–15 daqiqa kutib qayta urining.
4. **Login'dan keyin qayta `/admin/login` ga qaytaraversa:**
   - Vercel'da `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` va `NEXT_PUBLIC_SITE_URL` (`https://sellera.uz`) to'g'ri ekanini tekshiring.
   - Brauzerda cookie'lar yoqilganini va `sellera.uz` domenidan kirayotganingizni tekshiring.

---

## 11. Sotuvchi kabineti (`/kabinet`): kirish berish, parol tiklash va o'chirish

1. **Yangi sotuvchiga kirish berish:** `/admin/sellers/<slug>` sahifasining **"Kabinetga kirish"** bo'limida sotuvchi emailini kiriting → **"Kirish berish"**. Chiqadigan vaqtinchalik parolni nusxalab sotuvchiga yuboring (parol qayta ko'rsatilmaydi; birinchi kirishda sotuvchi o'zi yangi parol o'rnatadi).
2. **Parolni unutsa:** shu bo'limda **"Parolni tiklash"** tugmasini bosing → yangi vaqtinchalik parolni yuboring.
3. **Kirishni o'chirish:** **"Kirishni o'chirish"** tugmasi `workspace_members` yozuvini o'chiradi va Supabase Auth akkauntini bloklaydi (`ban_duration: 876000h`).
4. **Cheklov:** MVP'da bitta email faqat bitta do'konga biriktirilishi mumkin; `ADMIN_EMAILS` dagi asoschi emaillarini sotuvchi sifatida qo'shib bo'lmaydi.
5. **Sotuvchi o'zi ulashi (M29, M30a):** birinchi kirishda parolini almashtirgach, sotuvchi `/kabinet/ulanishlar` sahifasida Telegram guruh (`/start <kod>`), Meta Pixel/CAPI (va 60 daqiqalik sinov kodi), Ads Manager reklama parametrlari, CRM webhook hamda **Oson Pochta** (1-qadam: `op_live_` API kalit va 1 dona og'irlik; 2-qadam: webhook URL ni Oson Pochta kabinetiga qo'yib `shipment.status` hodisasini tanlash va webhook sirini saqlash) ni o'zi sozlaydi, `/kabinet/buyurtmalar/<raqam>` da esa manzilni tahrirlaydi.

---

## 12. Narx qotirish migratsiyasi (`0011_m13_price_freeze.sql`)

1. **Merge'dan OLDIN migratsiyani qo'llash:** Supabase Dashboard → **SQL Editor** orqali `supabase/migrations/0011_m13_price_freeze.sql` ni ishga tushiring.
2. **Tekshiruv SQL:**
   ```sql
   select is_nullable from information_schema.columns
   where table_schema = 'public' and table_name = 'orders' and column_name = 'lead_delivery_fee_tiyin';
   -- kutilgan: NO

   select tgname from pg_trigger where tgname = 'orders_set_lead_delivery_fee';
   -- kutilgan: orders_set_lead_delivery_fee

   select
     has_function_privilege('anon', 'public.place_cod_order(uuid,uuid,text,text,text,text,bigint,bigint,bigint)', 'EXECUTE') as anon_cod,
     has_function_privilege('anon', 'public.start_payment(uuid,uuid,text,bigint,bigint,bigint,bigint,bigint,text,text,text,text)', 'EXECUTE') as anon_pay,
     has_function_privilege('anon', 'public.set_order_lead_delivery_fee()', 'EXECUTE') as anon_trg;
   -- kutilgan: false, false, false
   ```

---

## 13. Pilot hisoboti (`/admin/pilot`) va `0012_m14_pilot_metrics.sql`

1. **Haftalik nazorat:** har hafta `https://sellera.uz/admin/pilot` sahifasini ochib, har bir pilot sotuvchi bo'yicha 3 ta mezonni tekshiring.
2. **Agar ❌ chiqsa:**
   - **Yo'qolgan lid (`tg_lost > 0`):** ro'yxatdagi buyurtma raqamiga kiring; `outbox` holati `dead` bo'lsa terminalda `npm run outbox:status` va `npm run outbox:requeue -- --apply` bilan qayta urining, Telegram guruh ulanganini tekshiring.
   - **Tashlab ketish > 4 daq:** `pg_cron` (`abandon` va `outbox`) hamda `/api/cron/abandon` loglarini tekshiring (4-bo'lim).
3. **`0012` ni production'ga qo'llash va tekshirish:**
   Supabase Dashboard → **SQL Editor** orqali `supabase/migrations/0012_m14_pilot_metrics.sql` ni ishga tushiring, so'ng tekshiring:
   ```sql
   select column_name from information_schema.columns
   where table_schema = 'public' and table_name = 'outbox' and column_name = 'done_at';
   -- kutilgan: done_at

   select has_function_privilege('anon', 'public.pilot_metrics(uuid,timestamptz,timestamptz)', 'EXECUTE') as anon_pilot;
   -- kutilgan: false

   select pg_get_functiondef('public.outbox_complete(bigint,text)'::regprocedure) ilike '%done_at%' as has_done_at;
   -- kutilgan: true
   ```

---

## 14. Ogohlantirish guruhi (`Sellera ops`) va ulanmagan do'kon lidlari (`0013`)

1. **Ogohlantirish guruhini ulash:**
   - Telegram'da "Sellera ops" guruhini yarating va `@Sellera_uzbot` ni qo'shing (admin qiling).
   - `https://sellera.uz/admin/health` sahifasidagi **"Ogohlantirish guruhi (Sellera ops)"** blokida **"Ulash kodi yaratish"** ni bosing (15 daqiqa amal qiladi).
   - Chiqqan `/start ops_<kod>` buyrug'ini guruhga yuboring (yoki Telegram havolasini oching).
2. **Telegram ulanmagan do'kon lidlari:**
   - Guruh 24 soat ichida ulansa, kutayotgan xabarlar 5 daqiqa ichida avtomatik ketadi.
   - 24 soatdan keyin `dead` bo'lgan xabarlarni guruh ulangach `npm run outbox:requeue -- --apply` orqali qayta yuboring.
3. **`0013` va `cron.sql` ni production'ga qo'llash va tekshirish:**
   - Avval `supabase/migrations/0013_m15_ops_alerts.sql`, so'ng `supabase/cron.sql` dagi `sellera-ops-alerts` blokini SQL Editor'da ishga tushiring:
   ```sql
   select jobname, schedule, active from cron.job where jobname = 'sellera-ops-alerts';
   select has_table_privilege('anon', 'public.platform_settings', 'SELECT') as anon_ps,
          has_function_privilege('anon', 'public.enqueue_ops_alerts(int)', 'EXECUTE') as anon_enq;
   -- kutilgan: false, false
   ```

## 15. COD buyurtmani yakunlash (`0014_m16_cod_fulfillment.sql`)

1. **Operator uchun qisqa yo'riqnoma (sotuvchiga yuboriladi):**
   - Buyurtma kuryer/pochtaga topshirilgach Telegram xabarida **🚚 Jo'natildi** tugmasini bosing.
   - Xaridor mahsulotni olib pulini to'lagach **📬 Yetkazildi** tugmasini **30 soniya ichida 2 marta** bosing (1-bosish tasdiq so'raydi, 2-bosish yakunlaydi).
   - Xaridor mahsulotni qaytarsa **↩️ Qaytdi** tugmasini **30 soniya ichida 2 marta** bosing.
   - `Yetkazildi` va `Qaytdi` yakuniy holatlar — ortga qaytarib bo'lmaydi.
2. **Xato bosilgan "Yetkazildi" (qo'lda ko'rib chiqish, holat orqaga qaytarilmaydi):**
   - **SQL bilan `orders` yoki `payments` ni o'zgartirmang, qatorni o'chirmang.** Naqd to'lov yozuvi, voqea tarixi, CRM va Meta bir-biriga zid bo'lib qoladi, Meta'dagi Purchase esa baribir qaytmaydi.
   - **Aniqlash:** `/admin/orders/<raqam>` → voqealar: kim, qachon bosgan (`seller:<email>`, `telegram:`, `admin:` yoki `pochta:`). To'lovlar jadvalida `cash` yozuvi va summasi.
   - **Tekshirish:** kuryer yoki pochtadan holatni so'rang. Mijoz haqiqatan olgan bo'lsa, hech narsa qilinmaydi.
   - **Mijoz hali olmagan, keyin oladi:** buyurtma kabinetdagi izohiga "Xato bosilgan, <sana>da yetkaziladi" deb yozing. Yetkazilgach izohni yangilang.
   - **Mijoz olmaydi, posilka qaytdi:** izohga "Xato yetkazilgan, aslida qaytdi" deb yozing. Yopiq pilot qaydnomasida shu raqamni "qaytgan" deb hisoblang, yetkazilgan summadan ayiring. Panel va Meta'da sotuv bo'lib qoladi: farq soni va summasini qaydnomaga yozing.
   - **Mijozdan pul olingan va qaytarilishi kerak:** sotuvchi pulni o'zi qaytaradi. "Yetkazildi" buyurtmada qaytarish qaydi yopiq, shuning uchun summa va sana izohga yoziladi.
   - **CRM:** 5crm yoki boshqa CRM'dagi bitimni sotuvchi qo'lda to'g'rilaydi.
   - Oyiga 2 martadan ko'p takrorlansa, maxsus tuzatish amali (audit yozuvi bilan, yangi migratsiya) alohida vazifa sifatida rejalashtiriladi.
3. **`0014` ni production'ga qo'llash va tekshirish:**
   - `supabase/migrations/0014_m16_cod_fulfillment.sql` ni SQL Editor'da ishga tushiring, so'ng tekshiring:
   ```sql
   select has_function_privilege('anon', 'public.apply_fulfillment_action(uuid,uuid,text,text,bigint,bigint)', 'EXECUTE') as anon_act,
          has_function_privilege('anon', 'public.fulfillment_metrics(uuid,timestamptz,timestamptz)', 'EXECUTE') as anon_fm;
   -- kutilgan: false, false
   ```

## 16. Migratsiyali PR tartibi (`migration-gate`) va `PRICE_MISMATCH` (`0015`)

1. **Migratsiyali PR tartibi:**
   - Agar PR `supabase/migrations/` ga fayl qo'shsa yoki tahrirlasa, `.github/workflows/migration-gate.yml` (`migration-gate` job) `db:prod-applied` label'isiz qizil bo'ladi.
   - Tartib: (1) Claude PR'ni tekshiradi → (2) asoschi "ha" deydi → (3) Claude migratsiyani production bazasiga qo'llaydi va `select public.schema_version();` natijasi `EXPECTED_SCHEMA_VERSION` ga tengligini tekshiradi → (4) Claude PR'ga `db:prod-applied` label'ini qo'yadi → (5) asoschi PR'ni merge qiladi.
   - Agar `db:prod-applied` label'i qo'yilgandan keyin PR'ga yangi migratsiya commit'i kelsa, label'ni olib tashlab migratsiyani qayta qo'llash va label'ni qayta berish shart.
   - GitHub'da `main` branch protection: **Settings → Branches → main → Require status checks to pass before merging** ichida `migration-gate` job'ini majburiy qiling.
2. **`PRICE_MISMATCH` alert kelsa nima qilish:**
   - Buyurtma raqami (`#<order_number>`) ni `https://sellera.uz/admin/orders/<number>` sahifasida oching.
   - Quyidagi SQL bilan summalarni tekshiring (`total_tiyin`, `paid_tiyin`, `cod_tiyin` va `payments` yig'indisi):
     ```sql
     select id, number, stage, payment_status, fulfillment_status, total_tiyin, paid_tiyin, cod_tiyin
     from public.orders where number = <ORDER_NUMBER>;
     select id, provider, kind, state, amount_tiyin, created_at
     from public.payments where order_id = '<ORDER_UUID>';
     ```
   - Holat o'zgarmagan bo'ladi — qo'lda to'g'rilashdan oldin Claude'ga murojaat qiling.

---

## 17. Kunlik xulosa (`0016_m18_daily_digest.sql`)

- **Qachon:** har kuni 10:03 Toshkent (`sellera-daily-digest`, `3 5 * * *` UTC). Sotuvchi guruhiga — kechagi raqamlar va osilib qolgan buyurtmalar; "Sellera ops" ga — har sotuvchi bo'yicha bitta qator.
- **Kelmasa nimani tekshirish:**
  1. Cron: `select jobname, schedule, active from cron.job where jobname = 'sellera-daily-digest';` va `select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'sellera-daily-digest') order by start_time desc limit 3;`
  2. Navbat: `select id, workspace_id, status, attempts, last_error, created_at from public.outbox where payload->>'kind' in ('daily_digest','ops_digest') order by id desc limit 10;` — `done` + `last_error` bo'sh bo'lsa xabar ketgan; guruh ulanmagan bo'lsa `skipped` (xabar yo'q).
  3. Ops guruhi ulanganmi — `/admin/health`. Kecha faollik ham, osilgan buyurtma ham bo'lmasa — sotuvchiga xabar yuborilmaydi (bu normal).
- **Qo'lda ishga tushirish:** `curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://sellera.uz/api/cron/daily-digest` → `{"ok":true,"data":{"job":"daily-digest","enqueued":N}}`. Shu kuni ikkinchi marta `0` qaytaradi (dedupe) — bu normal.
- **Osilgan buyurtma bilan nima qilish:** operator Telegram'dagi buyurtma xabarida `Jo'natildi` / `Yetkazildi` / `Qaytdi` ni bosadi (yoki panelda `/admin/orders/<raqam>`). Bekor qilingan bo'lsa — bekor qiling. Chegaralar (24 soat, 7 kun) `m18_stale_limits()` da.

---

## 18. Zaxira nazorati (heartbeat) va `0017_m21_ops_heartbeats.sql`

1. **Sir yaratish va joylash (`0017` va merge'dan OLDIN):**
   - Asoschi o'zi yangi sir yaratadi (alohida sir — `CRON_SECRET` ishlatilmaydi):
     ```bash
     openssl rand -hex 32
     ```
   - **Vercel:** Project → **Settings → Environment Variables** → `OPS_HEARTBEAT_SECRET` (**Secret** turi, Production), so'ng **Redeploy**.
   - **GitHub:** Repo → **Settings → Secrets and variables → Actions → New repository secret** → `OPS_HEARTBEAT_SECRET`.
2. **Ogohlantirish kelsa nima qilish:**
   - **`job_failed` (`DB Backup yiqildi` / `DB Restore Drill yiqildi`):** xabardagi GitHub Actions run havolasini ochib logni tekshiring. Xatoni tuzatgach **Actions → DB Backup** (yoki **DB Restore Drill**) → **Run workflow** (`main` branch).
   - **`backup_stale` (> 30 soat) / `drill_stale` (> 192 soat / 8 kun):**
     - GitHub → **Actions → DB Backup** / **DB Restore Drill** sahifasini oching.
     - Public repoda 60 kun commit bo'lmasa GitHub schedule'ni o'chiradi: *"This scheduled workflow is disabled..."* chiqsa **Enable workflow** tugmasini bosing.
     - Workflow'ni qo'lda ishga tushiring (**Run workflow**, `main`). Oxirgi qadamda `heartbeat: 200` chiqishini va `https://sellera.uz/admin/health` dagi **"Zaxira nazorati"** kartasida ✅ bo'lganini tasdiqlang.
     - Agar `heartbeat: 401` chiqsa — Vercel va GitHub'dagi `OPS_HEARTBEAT_SECRET` qiymatlari bir xil ekanini tekshiring.
3. **`0017` ni production'ga qo'llash va tekshirish:**
   - Supabase Dashboard → **SQL Editor** orqali `supabase/migrations/0017_m21_ops_heartbeats.sql` ni ishga tushiring, so'ng tekshiring:
   ```sql
   select public.schema_version();
   -- kutilgan: 17

   select
     has_table_privilege('anon', 'public.ops_heartbeats', 'SELECT') as anon_tbl,
     has_table_privilege('authenticated', 'public.ops_heartbeats', 'SELECT') as auth_tbl,
     has_function_privilege('anon', 'public.m21_heartbeat_limits()', 'EXECUTE') as anon_lim,
     has_function_privilege('anon', 'public.record_ops_heartbeat(text,text,bigint,timestamptz)', 'EXECUTE') as anon_rec,
     has_function_privilege('anon', 'public.enqueue_ops_alerts(int)', 'EXECUTE') as anon_enq;
   -- kutilgan: false, false, false, false, false
   ```
   - `0017` qo'llangach `main` dan qo'lda `DB Backup` ishga tushirib, PR'dagi `DB Restore Drill` ni qayta yurgizing va `db:prod-applied` label'idan keyin o'sha kuni merge qiling (aks holda 30 soatdan keyin `backup_stale` ogohlantirishi keladi).

---

## 19. Ma'lumot gigiyenasi, baza hajmi va `0018_m22_data_hygiene.sql`

1. **Kechki tozalash:** `sellera-data-retention` cron (`47 22 * * *` UTC = **03:47 Toshkent**, tungi backup 03:17 dan keyin) `select public.run_data_retention();` ni chaqiradi. Muddatlar `m22_hygiene_limits()` da (`orders` texnik maydonlar 45/180 kun, `new` himoyalanmaydi; `webhook_logs` 30/365/90 kun; `visits` 400 kun; `batch_size = 5000`).
2. **Ogohlantirish kelsa nima qilish:**
   - **`db_size_high` (≥ 400 MB / 500 MB Free kvota):**
     1. `/admin/health` dagi **"Baza va tozalash"** kartasini yoki SQL Editor'da `select public.db_size_report();` natijasini ko'ring.
     2. Tozalash natijasini tekshiring: `select public.run_data_retention(p_dry_run => true);` (kerak bo'lsa bir necha marta `select public.run_data_retention();`).
     3. Agar hajm baribir `400 MB` atrofida tursa — **Supabase Pro** tarifiga o'ting (kvota oshmasdan yozish to'xtamasligi uchun).
   - **`retention_stale` (> 36 soat):**
     1. `select jobname, schedule, active from cron.job where jobname = 'sellera-data-retention';` va `cron.job_run_details` dan oxirgi xatoni tekshiring.
     2. Qo'lda `select public.run_data_retention();` ni ishga tushiring va `/admin/health` da ✅ bo'lganini tasdiqlang.
3. **`0018` va cron'ni production'ga qo'llash va tekshirish:**
   - Supabase Dashboard → **SQL Editor** orqali `supabase/migrations/0018_m22_data_hygiene.sql` ni ishga tushiring, so'ng tekshiring:
   ```sql
   select public.schema_version();
   -- kutilgan: 18

   select
     has_function_privilege('anon', 'public.m22_hygiene_limits()', 'EXECUTE') as anon_lim,
     has_function_privilege('anon', 'public.run_data_retention(timestamptz,boolean)', 'EXECUTE') as anon_ret,
     has_function_privilege('anon', 'public.db_size_report()', 'EXECUTE') as anon_sz,
     has_function_privilege('anon', 'public.erase_customer_data(text,text,boolean)', 'EXECUTE') as anon_er,
     has_function_privilege('anon', 'public.enqueue_ops_alerts(int)', 'EXECUTE') as anon_enq;
   -- kutilgan: false, false, false, false, false

   select public.run_data_retention(p_dry_run => true);
   select public.db_size_report();
   ```
   - **0018 qo'llangan zahoti** `supabase/cron.sql` dagi `sellera-data-retention` blokini SQL Editor'da ishga tushiring (aks holda 36 soatda yolg'on `retention_stale` ogohlantirishi keladi) va bir marta `select public.run_data_retention();` bajarib `/admin/health` ni tekshiring.

## 20. Xavfsizlik sarlavhalari, CSP va Dependabot

1. **Yangi tashqi xizmat (masalan, 5crm vidjeti, Atmos iframe) qo'shish:**
   - Domenlar yagona manbada: `src/config/security-headers.ts` (`next.config.ts` → `headers()` orqali qo'llanadi). `src/proxy.ts` ga CSP qo'shilmaydi.
   - Kerakli eng minimal direktivani (`script-src`, `connect-src`, `img-src`, `frame-src`) va faqat kerakli `scope` ni (`public` — xaridor sahifalari; `private` — `/admin` va `/kabinet`) kengaytiring.
   - `tests/unit/security-headers.test.ts` va `tests/e2e/security-headers.spec.ts` ni yangilang; `'unsafe-eval'` yoki keng wildcard domenlarni production'ga qo'shmang.
   - Nonce va experimental SRI ishlatilmaydi — ular landing'ning 60 s keshini va PPR'ni buzadi.
2. **CSP buzilishini brauzer konsolida ko'rish:**
   - Chrome DevTools → **Console** da `Refused to ... because it violates the following Content Security Policy directive` xabarlarini qidiring.
   - **Network** panelida bloklangan so'rov `(blocked:csp)` holatida ko'rinadi; asosiy hujjat javob sarlavhasida `Content-Security-Policy` qiymati bitta ekanini tasdiqlang.
   - Muammo chiqsa Vercel'da oldingi deploy'ga **Promote** qilib 1 daqiqada qaytaring, keyin domen qo'shib tuzating.
3. **Dependabot PR'larini qabul qilish tartibi:**
   - `.github/dependabot.yml`: `npm` haftalik (dushanba, `Asia/Tashkent`, minor/patch guruhda, `next`/`react`/`react-dom` major e'tiborsiz), `github-actions` oylik.
   - Tartib: GitHub CI (`check` — shu jumladan `npm audit --omit=dev --audit-level=high`, `migrations`, `migration-gate`) yashil → Claude diffni tekshiradi → asoschi merge qiladi.
   - `next`, `react`, `react-dom` major yangilanishlari alohida modul sifatida bajariladi.
4. **GitHub'da secret scanning va push protection yoqish (asoschi, bir marta):**
   - Repo → **Settings** → **Code security and analysis** (yoki **Advanced Security**).
   - **Secret scanning** → **Enable**.
   - **Push protection** → **Enable**.
   - Branch protection (`main`): **Settings** → **Branches** → **Add rule** → `main` → Require status checks: `migration-gate`, `check`, `migrations`.

## 21. Operator konteksti (`0019_m24_operator_context.sql`)

1. **Production'ga qo'llash va tekshirish:**
   - **Muhim:** `0019` qo'llangandan PR merge va Vercel deploy tugaguncha **`❌ Bekor` bosilmaydi** (eski kod sababsiz `cancel` yuboradi va webhook 500 qaytaradi).
   - Supabase Dashboard → **SQL Editor** orqali `supabase/migrations/0019_m24_operator_context.sql` ni ishga tushiring, so'ng tekshiring:
   ```sql
   select public.schema_version();
   -- kutilgan: 19

   select
     to_regprocedure('public.apply_telegram_action(uuid,uuid,text,text,bigint)') is null as old_removed,
     has_function_privilege('anon', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') as anon_exec,
     has_function_privilege('authenticated', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') as auth_exec,
     has_function_privilege('service_role', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') as sr_exec;
   -- kutilgan: true, false, false, true
   ```
   - `schema_version() = 19` tasdiqlangach PR'ga `db:prod-applied` label qo'ying va **shu zahoti** merge qiling.
2. **Sotuvchi va operatorlarga tushuntirish:**
   - Endi Telegram'da `❌ Bekor` tugmasi bosilganda buyurtma darhol bekor qilinmaydi — **5 ta sabab** chiqadi: Javob bermadi, Fikridan qaytdi, Qimmat, Takroriy / xato, Boshqa (hamda `↩️ Orqaga`).
   - Sabab tugmalari xabar keyingi marta yangilanguncha turadi; 120 soniyadan keyin bosilgan sabab ham qabul qilinadi. Bekor qilmaslik uchun ↩️ Orqaga bosiladi.
   - Agar xaridor shu do'kondan avval ham buyurtma bergan bo'lsa, Telegram xabarida telefon raqamidan keyin `🔁 Avval: N ta` (qaytarish bo'lsa `⚠️` bilan) va ochiq buyurtmasi bo'lsa `⏳ Ochiq buyurtmasi bor: N ta` qatori chiqadi.
   - Bekor qilish sabablari statistikasi `/admin/pilot` va `/kabinet` da ("Shu davrda kelgan lidlardan") ko'rinadi; M24 dan oldin bekor qilingan buyurtmalar "Sabab ko'rsatilmagan" qatorida sanaladi.

## 22. Operator COD tasdig'i (`0020_m25_operator_cod.sql`)

1. **Production'ga qo'llash va tekshirish:**
   - Tartib: Claude tekshiradi → asoschi tasdig'i → Supabase Dashboard → **SQL Editor** da `supabase/migrations/0020_m25_operator_cod.sql` → `db:prod-applied` label → **darhol** merge.
   - `apply_telegram_action` 6-parametrli imzosi o'zgarmaydi; `enqueue_ops_alert` ga `p_action default 'deliver'` qo'shilgani uchun eski 3-parametrli chaqiruvlar ham oraliq davrda uzluksiz ishlaydi.
   ```sql
   select public.schema_version();
   -- kutilgan: 20

   select
     has_function_privilege('anon', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') as tg_anon,
     has_function_privilege('authenticated', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') as tg_auth,
     has_function_privilege('service_role', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') as tg_sr,
     to_regprocedure('public.enqueue_ops_alert(uuid,uuid,text)') is null as old_alert_removed,
     has_function_privilege('anon', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE') as alert_anon,
     has_function_privilege('authenticated', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE') as alert_auth,
     has_function_privilege('service_role', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE') as alert_sr;
   -- kutilgan: false, false, true, true, false, false, true
   ```
2. **Ishlash qoidasi:**
   - Operator Telegram guruhda `✅ Tasdiqlash` bossa, `lead_captured`, `checkout_opened` yoki `abandoned` holatidagi lid avtomatik `stage = 'placed'`, `payment_method = 'cod'`, `fulfillment_status = 'confirmed'` bo'ladi (summa lid paytida qotirilgan `subtotal_tiyin + lead_delivery_fee_tiyin`, chegirma `0`).
   - `stage = 'payment_started'` (xaridor onlayn to'lov sahifasida) bo'lsa, tasdiq rad etiladi: **"Mijoz hozir onlayn to'layapti — 15 daqiqa kuting."**
   - `PRICE_MISMATCH` bo'lsa, buyurtma o'zgarmaydi va ops guruhga `"Tasdiqlash bosilganda bazada summa invarianti buzildi"` ogohlantirishi boradi (`RUNBOOK: PRICE_MISMATCH`).
   - Operator yo'lida 🚨 "qo'ng'iroq qilmang" `telegram.reply` yuborilmaydi.
   - `/admin/pilot` → "To'lov usullari (placed)" kartasida `Yetkazganda to'lash (COD)` ostida `Operator orqali COD` soni (`order_events.data->>'via' = 'operator'`) ko'rinadi.

## 23. Buyurtma manzilini panelda kiritish (`0021_m27_order_address.sql`)

1. **Production'ga qo'llash va tekshirish:**
   - `0021` faqat yangi `update_order_address` funksiyasini qo'shadi; eski kod unga tegmaydi.
   - Tartib: Claude tekshiradi → asoschi tasdig'i → Supabase Dashboard → **SQL Editor** da `supabase/migrations/0021_m27_order_address.sql` (SHA-256 xesh bilan) → `db:prod-applied` label → merge → `/api/health`.
   ```sql
   select public.schema_version();
   -- kutilgan: 21

   select
     has_function_privilege('anon', 'public.update_order_address(uuid,uuid,text,text,text,text,timestamptz,text)', 'EXECUTE') as anon_exec,
     has_function_privilege('authenticated', 'public.update_order_address(uuid,uuid,text,text,text,text,timestamptz,text)', 'EXECUTE') as auth_exec,
     has_function_privilege('service_role', 'public.update_order_address(uuid,uuid,text,text,text,text,timestamptz,text)', 'EXECUTE') as sr_exec;
   -- kutilgan: false, false, true
   ```
2. **Ish tartibi:**
   - Operator Telegram'da tasdiqlagan (M25) yoki manzilsiz qolgan `placed` buyurtma `/admin/orders` ro'yxatida `📍 yo'q`, Telegram kartasida esa `📍 Manzil kiritilmagan` deb ko'rinadi.
   - Asoschi `/admin/orders/[number]` sahifasidagi **"Yetkazish manzili"** kartasida **Tahrirlash** ni bosib viloyat, tuman (`UZ_REGIONS` ro'yxatidan) hamda ixtiyoriy ko'cha/uy va izohni (≤ 500 belgi) kiritadi.
   - Tahrir faqat `stage = 'placed'` va `fulfillment_status in ('new', 'confirmed')` bo'lganda va mijoz o'chirilmagan bo'lsa ishlaydi (`shipped` va keyin qulflanadi).
   - Saqlangach `orders` va `customers` bitta tranzaksiyada yangilanadi, Telegram kartasi qayta yuboriladi (`telegram.edit`). `order_events`, `admin_audit_log` va outbox payload'ida manzil/izoh matni saqlanmaydi — faqat o'zgargan maydon nomlari yoziladi.
   - Parallel tahrirda `STALE_ORDER` chiqsa sahifani yangilab qayta urining.

## 24. Bekor qilingan buyurtma qayta ochilishi (`0022_m28_1_revive_cancelled.sql`)

1. Guruhda 🔄 xabari: operator bekor qilgan lidni xaridor saytda o'zi rasmiylashtirgan (yoki to'lagan). Buyurtma yana `new` — odatdagidek tasdiqlang yoki yana bekor qiling.
2. Qo'llash tartibi 23-bo'limdagidek: SQL Editor (SHA-256) → `db:prod-applied` → merge → `/api/health` (`expected 22, db 22`). Migratsiya faqat ikkita trigger qo'shadi, eski kod bilan ham ishlaydi.
3. Eski qotib qolganlarni topish: `select number from orders where stage='placed' and fulfillment_status='cancelled' and placed_at > (select max(created_at) from order_events e where e.order_id=orders.id and e.type='fulfillment' and e.to_value='cancelled');`

## 25. CRM webhook (M29 PR-B, `0023_m29_crm_webhook.sql`)

1. **Migratsiya (`0023`):** `integrations.provider` ga `crm_webhook` qo'shadi, eski `pending` `crm.*` yozuvlarni `done` (`crm_not_connected`) qiladi va `enqueue_ops_alerts` dagi `outbox_dead` dan `crm.*` ni chiqaradi.
2. **CRM tomonida imzoni tekshirish (Node.js namunasi):**
   ```js
   import { createHmac, timingSafeEqual } from "node:crypto";

   function verifySelleraWebhook(secret, headers, rawBody) {
     const ts = headers["x-sellera-timestamp"];
     const sig = headers["x-sellera-signature"] || "";
     const expected = "v1=" + createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
     return sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
   }
   ```
   - `X-Sellera-Event-Id` (`outbox.id`) bo'yicha takror va eskirgan xabarlarni ajrating; `order.created` / `order.updated` / `test` da tana joriy holatni olib boradi.

## 26. Oson Pochta ulanishi (M30 PR-A, `0024_m30a_pochta_connect.sql`)

1. **Production'ga qo'llash va tekshirish:**
   - Tartib: Claude tekshiradi → asoschi tasdig'i → Supabase Dashboard → **SQL Editor** da `supabase/migrations/0024_m30a_pochta_connect.sql` (SHA-256 xesh bilan) → `db:prod-applied` label → merge → `/api/health` (`expected 24, db 24`).
   ```sql
   select public.schema_version();
   -- kutilgan: 24

   select
     has_table_privilege('anon', 'public.pochta_districts', 'SELECT') as anon_pd,
     has_table_privilege('authenticated', 'public.pochta_districts', 'SELECT') as auth_pd,
     has_function_privilege('anon', 'public.patch_integration_config(uuid,uuid,jsonb)', 'EXECUTE') as anon_patch,
     has_function_privilege('anon', 'public.apply_pochta_geo_result(uuid,text,text,text,timestamptz)', 'EXECUTE') as anon_geo,
     has_function_privilege('anon', 'public.sync_pochta_districts(jsonb,timestamptz)', 'EXECUTE') as anon_sync;
   -- kutilgan: false, false, false, false, false
   ```
2. **Sotuvchi ulashi (2 qadam):**
   - **1-qadam:** `/kabinet/ulanishlar` → **Oson Pochta** kartasiga `op_live_...` API kaliti va 1 dona mahsulot og'irligini (gramm) kiritib **Saqlash** ni bosing (`pochta.geo` kalitni tekshirib tumanlarni yuklaydi).
   - **2-qadam:** kartadagi webhook manzilini (`https://sellera.uz/api/webhooks/osonpochta/<integration_id>`) nusxalab, Oson Pochta kabineti → **Integratsiya** → webhook qo'shish → hodisa `shipment.status` ga qo'ying, so'ng webhook sirini kartaga saqlang.
   - Oson Pochta kabinetidagi **Senariylar** orqali sinov hodisasi yuborilganda **Oxirgi webhook** vaqti yangilanadi.
3. **Tumanlar mosligi:** `/admin/health` → **Oson Pochtada topilmagan tumanlar** kartasida Sellera ro'yxatida bog'lanmay qolgan `(viloyat, tuman)` lar ko'rinadi.

## 27. Lid to'siqlari (robot tekshiruvi va cheklovlar)

1. `/admin/health` → **Lid to'siqlari**. "Rad etilgan" 0 bo'lishi kerak. Reklama yoqilgan kunlari har kuni qarang.
2. Kodlar: `rejected:ip_limit` — bitta IP'dan daqiqada 30 tadan ko'p; `rejected:unverified_ip_limit` va `rejected:unverified_funnel_limit` — robot tekshiruvidan o'tmaganlar chegarasi (IP 5/daq, voronka 30/soat); `rejected:phone_limit` — bitta telefon soatiga 3 tadan ko'p; `rejected:funnel_inactive` — reklama o'chiq voronkaga ketyapti; `rejected:internal` — baza xatosi.
3. "Tekshiruvsiz qabul qilingan" ko'p bo'lsa, Turnstile xaridorlar brauzerida ishlamayapti: Cloudflare → Turnstile → widget domenlarini tekshiring. Lidlar soxta bo'lsa (telefonlar ishlamaydi), chegarani `src/lib/orders/create.ts` da kamaytiring.

## 28. Oson Pochta jo'natmalari va `auto_deliver` (M30 PR-B, `0025_m30b_pochta_shipments.sql`)

1. **Production'ga qo'llash va tekshirish:**
   - Tartib: Claude tekshiradi → asoschi tasdig'i → Supabase **SQL Editor** (`0025_m30b_pochta_shipments.sql`, SHA-256 bilan) → `db:prod-applied` label → merge → `/api/health` (`expected 25, db 25`).
   ```sql
   select public.schema_version();
   -- kutilgan: 25

   select
     has_table_privilege('anon', 'public.pochta_shipments', 'SELECT') as anon_ps,
     has_table_privilege('authenticated', 'public.pochta_shipments', 'SELECT') as auth_ps,
     has_function_privilege('anon', 'public.guard_orders_active_pochta_shipment()', 'EXECUTE') as anon_trg,
     has_function_privilege('anon', 'public.apply_fulfillment_action(uuid,uuid,text,text,bigint,bigint)', 'EXECUTE') as anon_afa,
     has_function_privilege('anon', 'public.request_pochta_shipment(uuid,uuid,int,text,text,text,bigint)', 'EXECUTE') as anon_req,
     has_function_privilege('anon', 'public.apply_pochta_status(uuid,uuid,text,boolean,timestamptz,bigint,timestamptz,int,text)', 'EXECUTE') as anon_sts,
     has_function_privilege('anon', 'public.detach_pochta_shipment(uuid,uuid,text)', 'EXECUTE') as anon_det,
     has_function_privilege('anon', 'public.enqueue_stale_pochta_syncs(int)', 'EXECUTE') as anon_stale;
   -- kutilgan: false, false, false, false, false, false, false, false
   ```
2. **Operator jarayoni (Telegram guruh):**
   - `confirmed` buyurtmada viloyat, tuman va ko'cha/uy kiritilgan bo'lsa **📮 Pochtaga berish** tugmasini bosing (sinov rejimida `(SINOV)` yozuvi bilan).
   - Ochiq jo'natma paytida buyurtmani bekor qilish va manzilni tahrirlash qulflanadi (`Avval pochtadagi jo'natmani bekor qiling`).
   - Posilka hali `created` bo'lsa **↩️ Pochtadan bekor qilish** tugmasi ishlaydi (`Pochtadan bekor qilinmoqda…`). 8 urinishdan keyin javob kelmasa tugma qaytadi.
   - Xatolikda (`failed`) sabab kartada o'zbekcha ko'rsatiladi; to'g'rilab **📮 Qayta urinish** bosing (`ref_taken` yoki `detached` da yangi `SEL...R<seq>` kodi ochiladi).
3. **`auto_deliver` ni yoqish shartlari (faqat asoschi, `/admin/sellers/[slug]`):**
   - Oson Pochta 1-savolga rasmiy javob berishi (`delivered` = naqd pul to'liq olindi, `partial_at` qanday to'ladi).
   - Inson dasturchi `0025` dagi `apply_pochta_status` va `apply_fulfillment_action` pul kodini tekshirishi.
   - `auto_deliver` yoqilganda ham o'tgan `delivered` posilkalar avtomatik yopilmaydi — faqat yangi keladiganlar.
4. **Favqulodda qulfdan chiqarish ("Pochtadan ajratish"):**
   - Faqat asoschi `/admin/orders/[number]` sahifasidagi **Oson Pochta jo'natmasi** kartasidan ikki bosqichli tasdiq bilan ajrata oladi (`error_code = 'detached'`).
   - **Diqqat:** bu amal Oson Pochtadagi haqiqiy jo'natmani bekor qilmaydi — zarur bo'lsa Oson Pochta kabinetida qo'lda bekor qiling.
5. **Ulanishni uzish:** haqiqiy ochiq (`creating`/`active`, `is_test = false`) jo'natma bor do'konda "Uzish" bloklanadi (`Avval ochiq jo'natmalarni yakunlang`). Kalit almashtirish ruxsat, lekin ogohlantirish chiqadi.

## Reklama tahlili (`/admin/reklama`, `/kabinet/reklama`)

1. Kampaniya, ad set va e'lon bo'yicha: lid, tasdiqlangan, yetkazilgan, qaytgan, bekor va yetkazilgan summa. Manba faqat `orders`, Meta'dan so'ralmaydi.
2. Reklama nomi ko'rinishi uchun `/kabinet/ulanishlar` dagi URL parametrlari Ads Manager'da e'lonning "URL parameters" maydoniga qo'yiladi. Belgisiz lidlar alohida qatorda.
3. Davr lid kelgan kun bo'yicha. Yetkazish foizi = yetkazilgan / (yetkazilgan + qaytgan).
4. Reklama xarajati qo'lda kiritiladi ("Reklama xarajatlarini hisoblash"): bitta lid, tasdiq va yetkazish narxi, ROAS shu zahoti chiqadi. Kiritilgan son saqlanmaydi, pilot qaydnomasiga alohida yozing. Meta'dan avtomatik olish yo'q.

## 29. Ro'yxatdan o'tish, sinov muddati va tariflar (M32 PR-A, `0026_m32a_signup_trial.sql`)

1. **Production'ga qo'llash:** 16-bo'limdagi tartib. Keyin:
   ```sql
   select public.schema_version(); -- 26
   select
     has_table_privilege('anon', 'public.signup_requests', 'SELECT') as anon_sr,
     has_table_privilege('authenticated', 'public.plan_limits', 'SELECT') as auth_pl,
     has_function_privilege('anon', 'public.complete_seller_signup(text,uuid,text,text,text)', 'EXECUTE') as anon_cs,
     has_function_privilege('anon', 'public.set_workspace_plan(uuid,text,timestamptz,text)', 'EXECUTE') as anon_sp;
   -- hammasi false
   select count(*) from public.workspaces where plan is not null or access_until is not null; -- 0: eski do'konlar muddatsiz
   ```
2. **Ro'yxatni ochish:** `/admin/health` → "Ro'yxatdan o'tish" → "Ochish". Yopiq paytda saytdagi tugmalar Telegram'ga olib boradi. Yopish boshlab qo'yganlarni to'xtatmaydi (30 daqiqa).
3. **To'lov keldi:** `/admin/sellers/[slug]` → "Tarif": tarifni tanlang, "+30 kun", "Saqlash". Muddat tanlangan kun oxirigacha (Toshkent). Sahifalar shu zahoti qayta sotadi.
4. **Muddat tugasa:** sahifa yangi buyurtma olmaydi. Kabinet, ochiq buyurtmalar, to'lov, jo'natish va Meta Purchase ishlayveradi. Eslatma 3 kun, 1 kun qolganda va tugaganda egasining Telegram'iga boradi (`sellera-daily-digest` cron ichida).
5. **Shubhali do'kon:** "Bloklash". Natija muddat tugaganidek, sotuvchi buni o'zi ocholmaydi.
6. **Chegaralar** `plan_limits` jadvalida. Tarif pasaysa ortiqcha faol sahifalar o'chmaydi, yangisini yoqib bo'lmaydi.
7. **Mijoz ro'yxatdan o'ta olmayapti:** `/admin/health` dagi "boshlagan → tasdiqlagan → ochgan" sonlariga qarang. "Raqamda do'kon bor" bo'lsa, `/admin/sellers` dan raqam bo'yicha toping. Parolni unutgan bo'lsa, 11-bo'limdagidek tiklanadi.

## 30. Mini CRM va Telegram'siz do'kon (M33, `0027_m33_mini_crm.sql`)

- Sotuvchi buyurtmani kabinetda ham, Telegram'da ham boshqaradi; holat bitta.
- Guruh ulanmagan do'konda yangi lid haqida push xabar yo'q: sotuvchi kabinetni ochib turishi kerak.
- Kabinetdan "Yetkazildi" bosilsa pul olingan deb yoziladi va Meta'ga Purchase ketadi. Xato bosilgani ortga qaytmaydi: 15-bo'lim, 2-band.
- Migratsiya merge'dan OLDIN qo'llanadi: yangi kod `operator_note` va `callback_at` ustunlarini so'raydi.

## 31. Forma lidlari (M34, `0028_m34_form_leads.sql`)

- Sotuvchi: "Ulanishlar" → "Forma lidlari" → sahifa → "Manzil olish" → manzilni yuboraman.uz yoki Make'ning webhook maydoniga qo'yadi (POST, JSON).
- Lid kelmasa: `webhook_logs` da `provider = 'lead_form'`. `not_found` — kalit eski yoki uzilgan; `fields_not_found` — ism/telefon maydoni topilmadi, `body.shape` dagi nomlarni `src/lib/leads/payload.ts` ro'yxatiga qo'shish kerak.
- Kalit tarqalib ketsa: "Yangi manzil", eskisi darhol ishlamaydi.

## 32. GAPI ovozli agenti (M36) (`0030_m36_gapi_agent.sql`)

1. **Migratsiyani qo'llash va tekshirish:**
   - `0030_m36_gapi_agent.sql` ni production'ga faqat asoschi "ha" degandan keyin xesh bilan qo'llang.
   - Tekshiruv SQL: `select public.schema_version();` (`30`), `has_table_privilege('anon', 'public.agent_calls', 'SELECT')` (`false`), `has_function_privilege('anon', 'public.enqueue_due_agent_calls(int,timestamptz)', 'EXECUTE')` (`false`).
   - Yangi cron kerak emas — `enqueue_due_agent_calls` mavjud `outbox` cron boshida chaqiriladi.
2. **Sotuvchi uchun GAPI ulash (`/admin/sellers/[slug]`):**
   - Tokenni kiriting va **Saqlash** bosing (token qayta ko'rsatilmaydi; `function_secret` Vault'da avtomatik yaratiladi).
   - Bir nechta raqam bo'lsa ro'yxatdan keraklisini tanlang (`line_selection_required`).
   - **Sinov qo'ng'irog'i** (10 daqiqada ko'pi bilan 3 ta, istalgan vaqtda ketadi) bilan 3 ta ssenariyni tekshiring: rozi, "qimmat, olmayman", "keyinroq".
   - Sinov muvaffaqiyatli (`ended` + `decision`) bo'lgach `auto_abandoned` va `auto_cod` ni yoqing; boshlanishida **kunlik chegara = 5**. Birinchi 10 ta yozuvni GAPI kabinetida tinglab, keyin chegarani oshiring.
3. **Prompt versiyasi o'zgarganda:** panelda `"Agent matni yangilandi"` chiqadi — **Yangilash** tugmasini bosing (`last_test_ok_at` tozalanadi, kalitlar o'chadi), qayta sinov qilib yoqing.
4. **Muammolar:** `voice_not_available` / `access_identify_required` — GAPI balansini to'ldiring; `unknown_dial` — POST timeout/5xx dan keyin shart yoki ish vaqti o'zgarganda GAPI kabinetida qo'ng'iroq ketgan-ketmaganini tekshiring.
   - `agent_not_found` — token boshqa GAPI loyihasidan; agent 1–2 daqiqada o'zi qayta yaratiladi.
   - `test_expired` — sinov 15 daqiqada ketmadi (odatda balans); balansni tekshirib qayta bosing.
   - `NO_ACTIVE_FUNNEL` — sinovda haqiqiy narx aytiladi, avval sahifani yoqing.
5. **Kim qo'ng'iroq qiladi:** sinovdan keyin sotuvchi `/kabinet/ulanishlar` da o'zi tanlaydi. "AI agent" uch turdagi lidga ham yoqadi (tashlab ketilgan, COD, Facebook formasi). "O'zim" bosilsa navbatdagi qo'ng'iroqlar ham to'xtaydi. Tarif: Pro va Agency, sinov davrida yopiq.
6. **Facebook formasi:** forma lidlari saytdagi qo'ng'iroqqa rozilik matnini ko'rmaydi. Agentni yoqishdan oldin Facebook formasining maxfiylik qismiga "sun'iy intellekt yordamchisi qo'ng'iroq qilishi mumkin" deb qo'shing.
7. **Suhbat matni:** qo'ng'iroqdan 15 soniya keyin olinadi, 4 urinishda ham bo'lmasa GAPI kabinetida qoladi. Mijoz o'chirilsa Sellera'dagi matn ham o'chadi.

## 33. Operator akkauntlari (M37, `0031_m37_operators.sql`)

- Migratsiya merge'dan OLDIN qo'llanadi: `operator` roli bazadagi ro'yxatda bo'lmasa akkaunt ochilmaydi.
- Operator parolini unutsa: egasi "Sozlamalar" → "Operatorlar" → "Yangi parol". Asoschi ham `/admin/sellers/[slug]` dan qila oladi.
- Ishdan ketgan operator: "O'chirish". Ochiq turgan sahifasi ham keyingi bosishda yopiladi.
- Operator "Yetkazildi" ni bosa oladi, bu to'lovni yozadi va Meta'ga Purchase yuboradi (Telegram guruhidagi tartib bilan bir xil).

## 34. Parolni tiklash (M42, `0032_m42_password_reset.sql`)

- Migratsiya merge'dan OLDIN qo'llanadi.
- Sotuvchi "kod kelmadi" desa: do'kon bot orqali ro'yxatdan o'tganmi (`workspaces.owner_telegram_id` bo'sh emasmi) tekshiring. Bo'sh bo'lsa parolni `/admin/sellers/[slug]` dan yangilang.
- Boshqa Telegram akkauntidan kirsa bot kod bermaydi: bu to'g'ri ishlash. Egasi ekanini boshqa yo'l bilan aniqlamasdan parol bermang.
- Kodni hech kim, Sellera xodimi ham so'ramaydi.

## 35. Pilot paytida nosozlik: signal, amal, natija (M65)

Mas'ul: **asoschi** kuzatadi va reklamani to'xtatadi, **Claude yoki ChatGPT** sababni topib tuzatadi, **sotuvchi** mijozga qo'ng'iroq qiladi.

| Signal | Nima bo'lyapti | Amal | Tiklangani belgisi |
|---|---|---|---|
| `/api/health` `ok: false` yoki ochilmaydi | Sayt yoki baza ishlamayapti | Reklamani to'xtating. 2-bandga qarang | `ok: true`, sxema mos |
| `/admin/health` → Lid to'siqlari → "Rad etilgan" > 0 | Xaridor lid qoldirolmayapti | 27-bo'lim kodlari. `rejected:internal` bo'lsa reklamani to'xtating | Yangi sinov lidi kabinetda |
| `/admin/pilot` → yo'qolgan lid > 0 | Telegram'ga yetmadi, **kabinetda bor** | Kabinetdan qo'ng'iroq qiling, keyin 2-3-bo'lim | Yo'qolgan lid 0 |
| Ulanishlar'da CRM xatosi | CRM javob bermayapti | CRM'ni tekshiring, xabarlar o'zi qayta ketadi (8 urinish) | Holat "Ulangan" |
| `/admin/health`: "Eng eski kutayotgan xabar yoshi" o'sib bormoqda | Telegram/Meta sekin yoki cron to'xtagan. Vaqt yetmagan xabar `Jarayonda` bo'lib 1–2 daqiqa kutadi, bu o'zi xato emas | 4-bo'limdagi cron tekshiruvi. Yosh 10 daqiqadan oshsa lidlarni kabinetdan ko'ring | Yosh kamayadi |
| Zaxira nazorati ❌ | Zaxira yoki mashq yurmagan | 18-bo'lim | ✅ |

**Telegram ulanmagan va Telegram xatosi boshqa-boshqa.** Ulanmagan do'konda xabar `done` va `no_chat` bilan yopiladi, yo'qolgan lid sanalmaydi: sotuvchi kabinetni ochib turadi. Xatoda `pending` (qayta urinadi) yoki `dead` (to'xtagan) bo'ladi.

**Ogohlantirishlar qayerga boradi.** "Sellera ops" guruhi ulangan bo'lsa o'sha yerga, 5 daqiqada bir. Ulanmagan bo'lsa **hech qayerga bormaydi va navbatga ham tushmaydi**: asoschi reklama yoqilgan har kuni ertalab, kunduzi va kechqurun `/admin/health` va `/admin/pilot` ni ochadi. CRM xatosi ops guruhiga umuman yuborilmaydi, u faqat Ulanishlar sahifasida.

**To'xtatish va qaytish tartibi:**
1. **Reklamani to'xtatish.** Ads Manager'da kampaniyani asoschi o'chiradi. Sahifani o'chirish shart emas: kelayotgan xaridor lid qoldira oladi.
2. **Avvalgi versiyaga qaytish.** Vercel → Deployments → oxirgi sog'lom versiya → Promote. Baza o'zgarmaydi: yangi migratsiyalar eski kod bilan ishlaydigan qilib yozilgan. Ma'lumotni o'chiradigan yoki sxemani orqaga qaytaradigan SQL ishlatilmaydi.
3. **Navbatni tekshirish.** `/admin/health` matritsasi. `dead` lar sabab tuzatilgach 3-bo'limdagi buyruq bilan qayta qo'yiladi. Takror yuborilmaydi: har xabarning `dedupe_key` i bitta, Meta hodisasi `capi_events` bilan himoyalangan.
4. **Qayta sinash.** `/api/health`, bitta sinov lidi → kabinet → Telegram → bekor qilish. Raqamini pilot hisobidan chiqaring.
5. **Reklamani yoqish.** Faqat asoschi, 4-band o'tgach. Uzilish vaqti va ta'siri qaydnomaga yoziladi.
