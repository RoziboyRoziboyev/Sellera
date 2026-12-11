# Sellera — Kundalik operatsiyalar (Runbook)

Ushbu qo'llanma production ishlayotganda tez-tez uchraydigan vazifalar va muammolarni hal qilish uchun.

---

## 1. Yangi sotuvchini ulash (30 daqiqada)

1. Sotuvchidan oling: do'kon nomi, mahsulot nomi, narxlar (1/2/3 dona), rasmlar (3–5 ta, `jpg/jpeg/png/webp`, har biri `≤ 3 MB`), matnlar (afzalliklar, sharhlar, FAQ), Telegram guruh (yoki guruh admini), Pixel ID (bo'lsa).
2. Kompyuterda `.env.production.local` faylida `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL`, `TELEGRAM_BOT_USERNAME` borligini tekshiring.
3. **Voronka va paketlarni yaratish (`onboard:seller`):**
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

## 6. Meta `Test events` bilan tekshirish

1. Meta Events Manager → Pixel → **Test events** bo'limini oching va `TEST...` kodini oling.
2. Vercel → Environment Variables → `META_TEST_EVENT_CODE` ga shu kodni qo'yib, redeploy qiling (test tugagach olib tashlang).
3. Saytdan lid yuboring va checkout'ga o'ting.
4. **Test events** oynasida `Lead` va `InitiateCheckout` hodisalari **Browser** va **Server** dan kelib, **"Deduplicated"** holatiga o'tishini tekshiring.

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

## 8. Xaridor ma'lumotini o'chirish so'rovi (SQL namunasi)

Xaridor shaxsiy ma'lumotlarini o'chirishni so'raganda, buxgalteriya/buyurtma tarixini buzmasdan shaxsiy maydonlarni anonimizatsiya qiling (`<TELEFON>` o'rniga `998901234567` formatida):

```sql
begin;

update public.customers
set
  name = 'O''chirilgan mijoz',
  phone = '000000000000',
  updated_at = now()
where phone = '<TELEFON>';

update public.orders
set
  customer_name = 'O''chirilgan mijoz',
  customer_phone = '000000000000',
  address = null,
  customer_comment = null
where customer_phone = '<TELEFON>';

commit;
```
