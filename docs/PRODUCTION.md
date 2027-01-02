# Sellera — Production'ga chiqarish qo'llanmasi

Ushbu qo'llanma dasturchi bo'lmagan asoschi uchun yozilgan. Har bir qadamni tartib bilan bajaring.
> **Muhim:** Hech qanday haqiqiy kalit, token yoki parolni Git'ga (`.env.example`, hujjatlar yoki kodga) yozmang.

---

## 1. Supabase loyihasini ochish (Frankfurt)

1. [supabase.com](https://supabase.com) saytiga kiring → **New project** tugmasini bosing.
2. **Name:** `sellera-prod`
3. **Database Password:** kuchli parol yarating va parol menejeriga (masalan, 1Password) saqlang.
4. **Region:** **Central EU (Frankfurt)** (`eu-central-1`) ni tanlang — O'zbekistondan eng past kechikish va Vercel `fra1` bilan bir mintaqada.
5. **Create new project** tugmasini bosing (1–2 daqiqa kuting).
6. Loyiha tayyor bo'lgach: chap menyudan **Project Settings → API** ga kiring va quyidagi 3 qiymatni nusxalab oling:
   - **Project URL** (`NEXT_PUBLIC_SUPABASE_URL`)
   - **anon / public** kalit (`NEXT_PUBLIC_SUPABASE_ANON_KEY`)
   - **service_role** kalit (`SUPABASE_SERVICE_ROLE_KEY`) — buni hech kimga bermang!

---

## 2. Ma'lumotlar bazasi migratsiyalarini ishga tushirish (`0001` → `0008`)

1. Supabase chap menyusidan **SQL Editor** → **New query** tugmasini bosing.
2. Loyihadagi `supabase/migrations/` papkasidagi fayllarni **qat'iy tartibda** bitta-bitta nusxalab, **Run** tugmasini bosing:
   1. `0001_mvp_schema.sql`
   2. `0002_vault_helpers.sql`
   3. `0003_m2_lead.sql`
   4. `0004_m3_checkout.sql`
   5. `0005_m4_outbox_telegram.sql`
   6. `0006_m5_atmos.sql`
   7. `0007_m6_abandon.sql`
   8. `0008_m9_outbox_ops.sql`
3. Har biridan keyin pastda **Success. No rows returned** chiqishini tekshiring.

---

## 3. Supabase Vault sirlari va `cron.sql`

Avval `CRON_SECRET` uchun tasodifiy uzun matn o'ylab toping (masalan, kamida 32 belgili tasodifiy satr).

1. **SQL Editor** da yangi oyna ochib, quyidagini ishga tushiring (`<CRON_SECRET>` o'rniga o'zingizning maxfiy satringizni qo'ying):
   ```sql
   select vault.create_secret('https://sellera.uz', 'sellera_site_url');
   select vault.create_secret('<CRON_SECRET>', 'sellera_cron_secret');
   ```
2. Endi `supabase/cron.sql` faylining to'liq matnini nusxalab, **SQL Editor** ga tashlang va **Run** bosing.
3. Tekshirish uchun:
   ```sql
   select jobname, schedule, active from cron.job;
   ```
   5 ta faol vazifa (`sellera-outbox`, `sellera-abandon`, `sellera-rate-limits-cleanup`, `sellera-telegram-updates-cleanup`, `sellera-payment-poll`) ko'rinishi kerak.

---

## 4. Cloudflare Turnstile (botlardan himoya)

1. [dash.cloudflare.com](https://dash.cloudflare.com) → chap menyudan **Turnstile** → **Add widget** bosing.
2. **Widget name:** `Sellera Production`
3. **Domains:** `sellera.uz` (va kerak bo'lsa `*.vercel.app`) qo'shing.
4. **Widget Mode:** **Managed** ni tanlang → **Create**.
5. Chiqqan ikkita kalitni saqlang:
   - **Site Key** → `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
   - **Secret Key** → `TURNSTILE_SECRET_KEY`

---

## 5. Telegram bot yaratish

1. Telegram'da `@BotFather` ga kiring → `/newbot` yuboring.
2. Bot nomini (masalan, `Sellera`) va username'ini (masalan, `SelleraUzBot`) kiriting.
3. `@BotFather` bergan tokenni saqlang → `TELEGRAM_BOT_TOKEN`.
4. Bot username'ini (`@` belgisisiz, masalan `SelleraUzBot`) saqlang → `TELEGRAM_BOT_USERNAME`.
5. Webhook xavfsizligi uchun kamida 24 belgili tasodifiy satr tayyorlang → `TELEGRAM_WEBHOOK_SECRET`.
6. `@BotFather` da `/setprivacy` → botingizni tanlang → **Disable** (yoki botni guruhda Admin qiling), shunda bot guruhdagi `/start` buyrug'ini ko'ra oladi.

---

## 6. Sentry (xatolarni kuzatish)

1. [sentry.io](https://sentry.io) da akkaunt oching → **Data Storage Region** sifatida **European Union (EU)** ni tanlang → **Create Project** → **Next.js**.
2. Yaratilgan **DSN** manzilini nusxalang.
3. Bu DSN ni Vercel'da `SENTRY_DSN` va `NEXT_PUBLIC_SENTRY_DSN` ga qo'yasiz.
4. **Muhim:** `NEXT_PUBLIC_SENTRY_DSN` brauzer kodi build qilinayotganda ichiga yoziladi. Agar uni keyinroq qo'shsangiz yoki o'zgartirsangiz, Vercel'da **Deployments → Redeploy** tugmasini bosing.

---

## 7. Vercel loyihasini sozlash (`fra1`)

1. [vercel.com](https://vercel.com) → **Add New... → Project** → GitHub'dan `Sellera` repozitoriyasini tanlang (`Import`).
2. **Project Settings → Functions → Function Region** bo'limidan **Frankfurt, Germany (fra1)** ni tanlang.
3. **Project Settings → Environment Variables** bo'limiga quyidagilarni kiriting:

| O'zgaruvchi | Muhit | Sensitive | Izoh |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Production, Preview | Yo'q | Supabase Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Production, Preview | Yo'q | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Production | **Ha** | Supabase service_role kaliti |
| `NEXT_PUBLIC_SITE_URL` | Production | Yo'q | `https://sellera.uz` |
| `CRON_SECRET` | Production | **Ha** | Vault'dagi `sellera_cron_secret` bilan bir xil |
| `TELEGRAM_BOT_TOKEN` | Production | **Ha** | `@BotFather` tokeni |
| `TELEGRAM_BOT_USERNAME` | Production | Yo'q | `@` siz username |
| `TELEGRAM_WEBHOOK_SECRET` | Production | **Ha** | Webhook uchun tasodifiy sir |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Production, Preview | Yo'q | Cloudflare Site Key |
| `TURNSTILE_SECRET_KEY` | Production | **Ha** | Cloudflare Secret Key |
| `META_GRAPH_VERSION` | Production | Yo'q | `v27.0` |
| `ATMOS_API_BASE` | Production | Yo'q | `https://apigw.atmos.uz` |
| `ATMOS_CHECKOUT_BASE` | Production | Yo'q | `https://checkout.pays.uz/invoice/get` (testda `test-checkout.pays.uz`) |
| `ATMOS_ALLOWED_CIDR` | Production | Yo'q | `92.63.207.0/24` |
| `SENTRY_DSN` | Production | **Ha** | Sentry DSN |
| `NEXT_PUBLIC_SENTRY_DSN` | Production | Yo'q | Sentry DSN (brauzer uchun) |
| `SENTRY_ENVIRONMENT` | Production | Yo'q | `production` |
| `NEXT_PUBLIC_LEGAL_DRAFT` | Production | Yo'q | Yurist tasdiqlaguncha `true`, keyin `false` |

4. **Deploy** tugmasini bosing.

---

## 8. `sellera.uz` domenini ulash

1. Vercel → loyiha → **Settings → Domains** → `sellera.uz` ni yozib **Add** bosing.
2. Vercel ko'rsatgan DNS yozuvlarini (odatda `A` yozuv `76.76.21.21` va `www` uchun `CNAME` `cname.vercel-dns.com`) domen registratoringiz panelida kiriting.
3. SSL sertifikati avtomatik berilishini kuting (5–15 daqiqa).

---

## 9. Telegram webhook'ni o'rnatish

Kompyuteringizda loyiha papkasida `.env.production.local` faylini yarating (bu fayl `.gitignore` da, Git'ga kirmaydi) va ichiga `NEXT_PUBLIC_SITE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` hamda Supabase kalitlarini yozing.

So'ng terminalda ishga tushiring:
```bash
npx tsx --env-file=.env.production.local scripts/telegram-set-webhook.ts
```
Natijada `✅ Telegram webhook o'rnatildi` xabari chiqishi kerak.

---

## 10. Birinchi sotuvchini ulash (`onboard:seller`)

`.env.production.local` fayli tayyor bo'lgach, terminalda ishga tushiring:
```bash
npm run onboard:seller -- \
  --shop "Sotuvchi nomi" \
  --shop-slug sotuvchi-slug \
  --product "Mahsulot nomi" \
  --slug mahsulot-slug \
  --price 199000 \
  --old-price 350000
```
Skript production bazasiga yozishdan oldin tasdiq so'raydi — `ha` deb yozing. Oxirida chiqqan **Telegram guruhni ulash** havolasini ochib, botni sotuvchining Telegram guruhiga qo'shing.

---

## 11. Ishga tushirishdan keyingi tekshiruv ro'yxati

Quyidagilarni ketma-ket tekshiring:
- [ ] `https://sellera.uz/api/health` ochiladi va `{"ok":true,"db":"ok","schema":{"ok":true,...},...}` qaytaradi.
- [ ] `https://sellera.uz/maxfiylik` va `https://sellera.uz/oferta` sahifalari ochiladi.
- [ ] Voronka sahifasi (`https://sellera.uz/shop/<slug>`) ochiladi va lid formasi yuboriladi.
- [ ] Telegram guruhga **3 soniya** ichida yangi buyurtma xabari keladi; tugmalar (`Qo'ng'iroq qildim`, `Tasdiqlash`, `Bekor`) ishlaydi.
- [ ] Checkout sahifasida **Kuryerga naqd (COD)** tanlanganda buyurtma `placed` holatiga o'tadi.
- [ ] Yana bir test lid yuborib, 3 daqiqa kuting — `abandon` cron uni `abandoned` qilib, Telegram xabarini 🔴 ga yangilashi kerak.

---

## 12. Kalitlar kelgach (Atmos va Meta)

Atmos shartnomasi va Meta Business kabineti tayyor bo'lganda:
1. **Atmos:** `.env.production.local` ga `ATMOS_STORE_ID`, `ATMOS_CONSUMER_KEY`, `ATMOS_CONSUMER_SECRET`, `ATMOS_API_KEY` va `ATMOS_TEST_MODE=false` yozib, `npm run onboard:seller` ni qayta ishga tushiring — sirlar avtomatik Supabase Vault'ga saqlanadi. Vercel'da `ATMOS_CHECKOUT_BASE` ni `https://checkout.pays.uz/invoice/get` ga o'zgartiring.
2. **Meta Pixel + CAPI (USD valyutasida):**
   - Lokal `.env.production.local` fayliga (git'ga qo'yilmaydi) quyidagilarni yozing:
     - `META_PIXEL_ID=<PIXEL_ID>` (`workspaces.meta_pixel_id` ga yoziladi, CAPI tokendan mustaqil);
     - `META_CAPI_TOKEN=<TOKEN>` (Supabase Vault'ga yoziladi; keyinchalik faqat kursni yangilashda bo'sh qoldirish mumkin);
     - `META_CURRENCY=USD`
     - `META_USD_RATE_UZS=<MARKAZIY_BANK_KURSI>` (masalan `12850`).
   - Mavjud sotuvchining mahsuloti, voronkasi va paketlariga tegmasdan Meta'ni ulash uchun avval `--dry-run` bilan tekshiring, keyin qo'llang:
     ```bash
     npm run meta:connect -- --shop-slug <slug> --dry-run
     npm run meta:connect -- --shop-slug <slug>
     ```
     Har ishga tushirishdan keyin `META_PIXEL_ID` va `META_CAPI_TOKEN` ni `.env.production.local` dan o'chiring (keyingi sotuvchiga eski token yozilmasligi uchun).
   - **Sinov tartibi:**
     1. Vercel → Settings → Environment Variables'ga `META_TEST_EVENT_CODE` qo'shib **Redeploy** qiling;
     2. Landing sahifasini oching → lid yuboring → checkout sahifasini ochib **Kuryerga naqd (COD)** buyurtma bering;
     3. Meta Events Manager → **Test events** bo'limida tekshiring:
        - [ ] `PageView` va `ViewContent` — landing sahifasida **USD** da ko'rinadi;
        - [ ] `Lead` — **Browser** va **Server** dan bir xil `event_id` / USD summa bilan kelib **"Deduplicated"** bo'ladi;
        - [ ] `InitiateCheckout` — checkout sahifasida USD da keladi;
        - [ ] `Purchase` — COD buyurtma berilganda **kelmaydi**, operator "Yetkazildi"ni bosgach bir marta **Server** dan keladi.
     4. Sinov tugagach Vercel'dan `META_TEST_EVENT_CODE` ni **o'chiring** va **Redeploy** qiling.

---

## 13. Kechki zaxira nusxa (GitHub Actions Backup)

Production ishga tushgandan so'ng GitHub → **Settings → Secrets and variables → Actions** ga `SUPABASE_DB_URL` (Session pooler IPv4) va `BACKUP_PASSPHRASE` sirlarini qo'shib, **Actions → DB Backup → Run workflow** orqali birinchi zaxirani tekshiring. Batafsil tartib va tiklash qo'llanmasi — [RUNBOOK.md](RUNBOOK.md) 9-bo'limda.

---

## 14. Asoschi paneli (`/admin`)

Panelga faqat asoschi kiradi; ommaviy ro'yxatdan o'tish yopiq bo'lishi shart:

1. **Supabase'da sign-up ni o'chirish:** Supabase Dashboard → **Authentication → Sign In / Providers → Email** → **"Allow new users to sign up"** tugmasini **OFF (o'chirilgan)** holatga keltiring va saqlang.
2. **Asoschi foydalanuvchisini yaratish:** Supabase Dashboard → **Authentication → Users → Add user → Create new user**:
   - Email va kuchli parol kiriting;
   - **Auto Confirm User** belgisini yoqib yarating.
3. **Vercel env qo'shish:** Vercel → **Settings → Environment Variables** → `ADMIN_EMAILS` (Environment: **Production**, turi: Config/Plain) qiymatiga asoschi email'ini yozing (bir nechta bo'lsa vergul bilan, masalan `owner@sellera.uz`). So'ng **Redeploy** qiling.
4. **M11-B migratsiyasini qo'llash:** Supabase Dashboard → **SQL Editor** (yoki `supabase db push`) orqali `supabase/migrations/0009_m11_admin_audit.sql` ni ishga tushiring (`workspaces.updated_at` va `admin_audit_log` jadvali yaratiladi).
5. **Kirish:** `https://sellera.uz/admin` manziliga kiring (`/admin/login` ga yo'naltiriladi). `ADMIN_EMAILS` bo'sh bo'lsa panel hamma uchun yopiq bo'ladi.

---

## 15. Sotuvchi kabineti (M12 — `0010_m12_seller_members.sql`)

1. **Merge'dan OLDIN migratsiyani qo'llang:** Supabase Dashboard → **SQL Editor** (yoki `supabase db push`) orqali `supabase/migrations/0010_m12_seller_members.sql` ni ishga tushiring. Bu migratsiya `workspace_members` ni kengaytiradi hamda `0001` dan qolgan `is_member()` va `anon`/`authenticated` jadval grantlarini olib tashlaydi.
2. **Tekshiruv:** `/admin/sellers/<slug>` dan pilot sotuvchiga kirish bering va `https://sellera.uz/kabinet` orqali faqat o'z do'koni buyurtmalari ko'rinishini tekshiring.
