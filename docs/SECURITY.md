# Sellera — Xavfsizlik xaritasi (inson tekshiruvchisi uchun)

Bu hujjat pilotdan oldingi xavfsizlik tekshiruvida qayerga birinchi qarash kerakligini ko'rsatadi. Sirlarning **qiymatlari** bu yerda yo'q — faqat fayl, funksiya va muhit o'zgaruvchisi nomlari.

## 1. Arxitektura bir qarashda

- **Baza kirishi faqat serverda `service_role` orqali:** `src/lib/db/admin.ts` (`adminDb()`). Brauzerga `service_role` hech qachon chiqmaydi; `createBrowserClient` ishlatilmaydi.
- **RLS va huquqlar:** `0010_m12_seller_members.sql` da 0001 dan qolgan SELECT siyosatlari, `anon`/`authenticated` jadval/sequence huquqlari va `public.is_member` olib tashlangan. Barcha jadvallarda RLS yoqiq; yangi RPC funksiyalarda `revoke all ... from public, anon, authenticated; grant execute ... to service_role;`.
- **Xavfsizlik sarlavhalari va CSP:** yagona manba `src/config/security-headers.ts` (`buildBaseSecurityHeaders`, `buildContentSecurityPolicy`, `buildSecurityHeaders`), `next.config.ts` → `headers()` orqali qo'llanadi (`public`, `private` = `/admin` va `/kabinet`, `/api/*` = faqat bazaviy sarlavhalar). `src/proxy.ts` CSP qo'shmaydi (faqat `X-Robots-Tag` va `Cache-Control`).
- **Xaridor tomonida izolyatsiya:** `/shop/*` va `/api/v1/*` server so'rovlarida `workspace_id` filtri majburiy.

## 2. Eng xavfli joylar (birinchi ko'rilsin)

### 2.1 Pul, narx va buyurtma holati
- `src/lib/money.ts` — barcha pul hisobi `bigint` tiyinda.
- `src/lib/orders/pricing.ts` — server tomonida chegirma, yetkazish va predoplata hisobi.
- `src/lib/orders/transitions.ts` — holat mashinasi (`stage`, `payment_status`, `fulfillment_status`).
- `src/lib/orders/by-token.ts` va `src/app/api/v1/orders/[token]/pay/route.ts` — M13 lid paytida qotirilgan narx (`lead_delivery_fee_tiyin`, `409 PRICE_CHANGED`).
- SQL RPC'lar (`supabase/migrations/`):
  - `create_lead_order` (`0003_m2_lead.sql`) — idempotency, narxni qotirish;
  - `place_cod_order` (`0004`, `0011_m13_price_freeze.sql`) — summa invarianti (`PRICE_MISMATCH`);
  - `start_payment` (`0006`, `0011_m13_price_freeze.sql`) — `PAYMENT_IN_PROGRESS`, summa invarianti;
  - `apply_payment_callback` (`0006`) — `provider_txn_id` unikalligi, `paid_tiyin` yangilash;
  - `apply_fulfillment_action` (`0014_m16_cod_fulfillment.sql`, `0025_m30b_pochta_shipments.sql` — faqat `'pochta:%'` actor sharti qo'shilgan) — `shipped → delivered / returned`, 30 soniya `arm` himoyasi, `cash` to'lov va `cod_tiyin = 0` invarianti;
  - `apply_pochta_status` (`0025_m30b_pochta_shipments.sql`) — `orders → payments` qulf tartibi, `is_test` izolyatsiyasi (`orders` hech qachon o'zgarmaydi), `state` = posilka holati, `delivered` faqat `auto_deliver = true` + `partial_at is null` + `cod_amount * 100 = pochta_shipments.cod_tiyin = orders.cod_tiyin` bo'lganda; `PRICE_MISMATCH` ichki subtransaction'da ushlanadi (`ship` va `ps.state = 'delivered'` saqlanadi, ops alert), `PAYMENT_IN_PROGRESS` butun tranzaksiyani rollback qilib retry qiladi;
  - `apply_telegram_action('confirm')` (`0020_m25_operator_cod.sql`) — operator tasdiqlaganda `lead_captured`/`checkout_opened`/`abandoned` → `placed + cod` (qotirilgan narx, chegirma `0`), `PAYMENT_IN_PROGRESS` (`55P03`), `ALREADY_PAID_PARTIAL` (`22023`) va `PRICE_MISMATCH` (`22023`) tekshiruvlari.

### 2.2 Atmos webhook imzosi
- `src/app/api/webhooks/atmos/[workspaceId]/route.ts` — avval `webhook_logs` ga xom yozuv (sir sarlavhalarisiz), keyin tekshiruv.
- `src/lib/payments/atmos.ts`:
  - `verifyAtmosSignature` (MD5/SHA256 + `timingSafeEqual`);
  - `isAtmosIpAllowed` (`ATMOS_ALLOWED_CIDR`, `test_mode` da o'tkazib yuboradi);
  - `buildAtmosOfdItems` (`sum(ofd_items.amount) === dueNow`).
- Eslatma: haqiqiy onlayn to'lov hali yoqilmagan (Atmos mock/test rejimida).

### 2.3 Autentifikatsiya, avtorizatsiya va tenant izolyatsiyasi
- `src/proxy.ts` — birinchi qatlam (`/admin/*`, `/kabinet/*`).
- `src/lib/admin/require-admin.ts` — `requireAdmin()`, `requireAdminRoute()` (`supabase.auth.getUser()` — `getSession` emas — va `ADMIN_EMAILS` tekshiruvi).
- `src/lib/seller/require-seller.ts` — `requireSeller()`, `loadSellerMembershipByUserId()`: `workspace_id` **faqat** `workspace_members` jadvalidan olinadi (URL, query, cookie'ga ishonilmaydi); boshqa do'kon buyurtmasi → 404.
- `src/lib/admin/handlers.ts` va `src/lib/seller/handlers.ts` — login rate limit (IP `5/daq` + email `10/15 daq`, SHA-256 xesh kalitlar) va `isSameOriginRequest` CSRF tekshiruvi (`src/lib/admin/csrf.ts`).
- `src/lib/funnel/fixtures.ts` — `isE2EFixturesEnabled()`: `NODE_ENV=production` yoki `VERCEL_ENV=production` da doim `false`; E2E cookie Server Action, upload va login route'larida hech qachon chetlab o'tish bermaydi (`src/lib/admin/require-admin.ts`, `src/proxy.ts`).

### 2.4 Telegram webhook
- `src/app/api/webhooks/telegram/route.ts` — `verifyTelegramSecret` (`TELEGRAM_WEBHOOK_SECRET`, SHA-256 + `timingSafeEqual`), `telegram_updates` `update_id` dedupe, `telegram_connect` / `ops_alert_connect` chat tekshiruvi, `apply_telegram_action` va `apply_fulfillment_action` (M17 `PRICE_MISMATCH` → HTTP 200 + `show_alert` + `enqueue_ops_alert`).

### 2.5 Cron va ops heartbeat
- `src/lib/ops/bearer.ts` — `verifyBearerSecret` (SHA-256 + `timingSafeEqual`).
- `src/app/api/cron/[job]/route.ts` — `CRON_SECRET`.
- `src/app/api/ops/heartbeat/route.ts` — alohida `OPS_HEARTBEAT_SECRET`, Zod `.strict()`, xato tafsilotlari tashqariga chiqmaydi.

### 2.6 Xaridor ma'lumotini o'chirish va PII himoyasi
- `erase_customer_data` (`0018_m22_data_hygiene.sql`) — `orders → customers` qulflash tartibi, `confirmed`/`shipped` bo'lsa `blocked`, `erased:<uuid>` unikalligi, `crm.*` pending → `dead`, `admin_audit_log` da faqat sonlar.
- `src/lib/admin/privacy.ts` va `src/lib/admin/actions.ts` (`previewCustomerEraseAction`, `executeCustomerEraseAction` — `requireAdmin()` + `typeof` tekshiruvi + `O'CHIRISH` tasdiq so'zi).
- `src/lib/phone.ts` (`isErasedPhone`), `src/lib/sentry/options.ts` (`SENTRY_DATA_COLLECTION` — PII yig'ish o'chirilgan), `src/lib/sentry/sanitize.ts`.

## 3. Sirlar qayerda (qiymatlar yozilmaydi)

| Joy | Nima saqlanadi |
| --- | --- |
| Supabase Vault (`public.integrations.secret_id`, `src/lib/secrets/vault.ts`) | Meta CAPI token, Atmos (`consumer_key`, `consumer_secret`, `api_key`), CRM webhook imzo siri (`webhook_secret`), Oson Pochta (`api_key`, `webhook_secret` JSON); pg_cron uchun `sellera_site_url`, `sellera_cron_secret` |
| Vercel Production env (**Secret**) | `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `OPS_HEARTBEAT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `ADMIN_EMAILS` |
| Vercel Public env (`NEXT_PUBLIC_*`) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_LEGAL_DRAFT` |
| GitHub Actions Secrets | `SUPABASE_DB_URL`, `BACKUP_GPG_PASSPHRASE`, `OPS_HEARTBEAT_SECRET` (repo public — logga sir yoki PII chiqarish taqiqlangan) |

## 4. Ma'lum cheklovlar

- **CSP'da `'unsafe-inline'` (`script-src`, `style-src`):** ongli qaror — Meta Pixel inline init (`src/components/shop/PixelScript.tsx`) va Next.js inline skriptlari. Nonce asosidagi CSP dinamik render talab qiladi va landing PPR + 60 s keshiga mos emas.
- **Supabase Free** (500 MB baza kvotasi, pilotdan oldin Pro'ga o'tish rejalashtirilgan).
- **Vercel Hobby** (pilotdan oldin Pro'ga o'tish rejalashtirilgan).
- **Atmos** hozircha mock/test rejimida — haqiqiy pul bilan ishlashdan oldin inson tekshiruvi majburiy.
- **CSP hisobot endpointi** (`report-uri`) hali yo'q.

## 5. Tekshiruvchiga savollar

1. `create_lead_order`, `place_cod_order`, `start_payment`, `apply_payment_callback`, `apply_fulfillment_action` va `apply_telegram_action('confirm')` (`0020`) RPC'larida parallel so'rov (race condition) yoki summa invarianti chetlab o'tish yo'li bormi?
2. `verifyAtmosSignature` va `src/app/api/webhooks/atmos/[workspaceId]/route.ts` da replay, noto'g'ri `store_id`/`amount` yoki IP tekshiruvini chetlab o'tish mumkinmi (masalan `x-forwarded-for` soxtalashtirish)?
3. `/kabinet` da (`requireSeller()` + `src/lib/seller/queries.ts`) bir sotuvchi boshqa do'kon buyurtmasi, qidiruv yoki statistikasini ko'ra oladigan yo'l bormi?
4. `isE2EFixturesEnabled()` va `allowE2EFixtureReadOnly` flaglari production'da yoki Server Action / API route'larda chetlab o'tish bermaydimi?
5. `src/app/api/webhooks/telegram/route.ts`, `src/app/api/cron/[job]/route.ts` va `src/app/api/ops/heartbeat/route.ts` da timing, replay yoki auth zaifligi bormi?
6. `PixelScript.tsx` (`serializeJsonForScript`), `FunnelContentForm.tsx` va `src/lib/telegram/render.ts` da `'unsafe-inline'` CSP ostida XSS/HTML inyeksiya xavfi bormi?
7. `erase_customer_data` va `/admin/privacy` orqali telefon, ism yoki boshqa shaxsiy ma'lumot log/audit/Sentry/javobga sizib chiqish ehtimoli bormi?
8. **CRM webhook (M29 PR-B):**
   - `src/lib/integrations/crm-webhook.ts` dagi SSRF himoyasi: faqat `https:` (port 443), `BlockList` (loopback, private, link-local, CGNAT, multicast, reserved, `64:ff9b::/96`, `2002::/16`, IPv4-mapped IPv6), pinned-IP `node:https` `lookup` (DNS rebinding'ga qarshi), `servername` + `Host` saqlanishi, redirect taqiqlangan, umumiy 5 s timeout, javobdan ko'pi bilan 4 KB o'qish.
   - CRM webhook imzo siri faqat Supabase Vault'da (`secret_id`), yaratish/yangilashda faqat bir marta ko'rsatiladi; log, audit va `last_error` da sir, telefon va URL query yo'q.
9. **Oson Pochta ulanishi (M30 PR-A):**
   - `POST /api/webhooks/osonpochta/[integrationId]`: `readWebhookBody` (imzodan oldin `webhook_logs` ga max 4 KB, imzoli tana max 16 KB, `> 16 KB` → `413`), `x-oson-signature`/`authorization`/`cookie` sarlavhalari logdan olib tashlanadi, noto'g'ri UUID/yo'q/`disabled`/sirsiz → `404`, `X-Oson-Signature` (`HMAC-SHA256`, xom tana, `|now - t| <= 300s`, `timingSafeEqual`), imzosi to'g'ri buzuq JSON → `400`, `webhook_logs` yozish xatosi → `500`.
   - `integrations.config` qisman yangilanishlari atomik `patch_integration_config` RPC orqali; `pochta.geo` natijalari `key_version` bo'yicha shartli `apply_pochta_geo_result` RPC orqali. API kalit va webhook siri faqat Vault JSON'da; `src/lib/sentry/sanitize.ts` `op_(live|test|intg)_*`, `webhook_secret`, `x-oson-signature` larni tozalaydi.
   - `pochta.geo` faqat o'zgarmas `https://osonpochta.uz/api/v1` manziliga `redirect: "manual"`, 6 s timeout va 1 MB javob chegarasi bilan murojaat qiladi. `public.pochta_districts` RLS bilan va `anon`/`authenticated` ga yopiq.
   - **PR-B (`0025_m30b_pochta_shipments.sql`):** `public.pochta_shipments` RLS + `anon`/`authenticated` yopiq, mijoz shaxsiy ma'lumotlari saqlanmaydi (outbox payload'ida ham yo'q), `tracking_url` faqat `https://%`, `orders_guard_active_pochta_shipment` triggeri ochiq jo'natma paytida bekor qilish va manzil/mijoz tahririni bloklaydi (`SHIPMENT_ACTIVE`). Webhook faqat signal (`pochta.sync` + shu `workspace_id` treki tekshiruvi); `pochta.create` 6 s byudjet va `Idempotency-Key: <id>:<attempt_no>` bilan ishlaydi; xato logida faqat `fields[].field` nomlari (Oson Pochtaning xom `error`/`text` matni chiqmaydi). `auto_deliver` faqat asoschi (`/admin/sellers/[slug]`), `detach_pochta_shipment` faqat `admin:%`.
10. **Ro'yxatdan o'tish (M32 PR-A):**
   - Ikki alohida token: Telegram havolasidagi va `httpOnly` cookie'dagi. Havolani ko'rgan odam holatni o'qiy olmaydi va akkauntni yakunlay olmaydi (`src/lib/signup/handlers.ts`). Bazada faqat sha256.
   - Mavjud akkaunt paroli o'zgarmaydi va o'chirilmaydi; `complete_seller_signup` yiqilsa faqat shu so'rov yaratgan foydalanuvchi o'chiriladi.
   - Email egaligi tekshirilmaydi (pochta xizmati yo'q): birovning emaili bilan do'kon ochish mumkin, lekin mavjud akkauntga kirib bo'lmaydi.
   - Muddat va tarif chegarasi bazadagi triggerlarda (`guard_orders_workspace_access`, `guard_funnels_plan_limit`), ilova kodini chetlab o'tib bo'lmaydi.
11. **Mini CRM (M33):** sotuvchi kabinetdan pul holatini o'zgartira oladi ("Yetkazildi" → `payments` + Purchase).
   - `src/lib/orders/operator-actions.ts`: `workspace_id` faqat `requireSeller()` sessiyasidan, RPC'lar har safar `workspace_id` bilan qulflaydi. Kabinetda 30 soniyalik ikki marta bosish yo'q, o'rniga savol va "Ha".
   - Operator izohi hodisa, audit va outbox'ga yozilmaydi; `erase_customer_data` da trigger o'chiradi.
12. **Forma lidlari (M34):** ommaviy manzil, kaliti URL ichida (ko'p xizmat sarlavha qo'sha olmaydi), shuning uchun u hosting jurnaliga tushishi mumkin.
   - Kalit faqat bitta do'konga lid yozish huquqini beradi, o'qish yo'q. Bazada sha256, solishtirish timing-safe, soatiga 1000 lid. Shubha bo'lsa "Yangi manzil".
13. **GAPI ovozli agenti (M36, `0030_m36_gapi_agent.sql`):**
    - Token va `function_secret` faqat Supabase Vault JSON'da (`integrations.secret_id`); token qayta ko'rsatilmaydi, `function_secret` hech qayerda ko'rsatilmaydi.
    - `public.agent_calls` RLS bilan va `anon`/`authenticated` ga yopiq; `orders_scrub_agent_calls_on_erase` triggeri mijoz o'chirilganda `heard_address`, `heard_note`, `callback_text` ni tozalaydi va `queued` qatorni `skipped` qiladi.
    - `POST /api/webhooks/gapi/[integrationId]`: `verifyBearerSecret` (`Authorization: Bearer <function_secret>`, SHA-256 + `timingSafeEqual`), 16 KB tana chegarasi, `webhook_logs` da `address`, `note`, `callback_time` **faqat uzunligi** bilan (401 da ham tozalangan), `Authorization` va notanish argumentlar yozilmaydi (`AGENTS.md` 8-qoidasidan ongli PII istisnosi).
    - Agent faqat `new → confirmed` qila oladi va bo'sh manzilni to'ldiradi (`agent_confirm_order`): bekor qilish, jo'natish va to'lov unga yopiq. Token yoki `function_secret` sizsa, begona odam shu do'konda ketayotgan qo'ng'iroq buyurtmasini tasdiqlashi mumkin, boshqasini emas. `enqueue_due_agent_calls` do'kon bo'yicha `pg_advisory_xact_lock` oladi. `agent.*` outbox slice'i 8 s byudjet bilan ajratilgan.
    - `src/lib/sentry/sanitize.ts`: `function_secret`, `heard_address`, `heard_note`, `callback_text`, `test_phone`, `address` kalitlari tozalanadi.
    - Suhbat matnida ism va manzil bo'lishi mumkin: faqat `agent_calls.transcript` da, log va Telegram'ga chiqmaydi, mijoz o'chirilganda trigger tozalaydi.
14. **Operator akkauntlari (M37):** operator mijoz ismi, telefoni va manzilini ko'radi, pul holatini o'zgartira oladi ("Yetkazildi"), boshqa bo'limlarga kira olmaydi.
    - `src/lib/seller/require-seller.ts`: operator standart holda rad etiladi (`allowOperator`). `src/lib/seller/upload.ts` alohida tekshiradi.
    - Egasi `src/lib/seller/operators.ts` orqali faqat o'z do'konidagi `operator` rolidagi a'zoga tegadi. Email boshqa do'konda bo'lsa, umumiy "band" xabari chiqadi. Soatiga 20 ta urinish.
