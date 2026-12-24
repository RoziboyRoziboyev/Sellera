# Sellera — AI agentlar uchun loyiha qoidalari

Bu fayl Antigravity, Claude Code yoki boshqa har qanday AI agent uchun. Har bir vazifadan oldin shu faylni va `docs/MVP.md` ni o'qi.

## Loyiha nima
Sellera.uz — Meta (Facebook/Instagram) reklamasidan kelgan xaridorni 2 bosqichli voronka orqali to'liq to'lov yoki predoplataga undaydigan, to'lamaganlarni esa 3 daqiqada sotuv bo'limiga (Telegram guruh + CRM) uzatadigan platforma. MVP — 3–5 pilot sotuvchi uchun, sotuvchi paneli yo'q (asoschi voronkalarni o'zi sozlaydi).

## Manba
- `docs/MVP.md` — MVP spetsifikatsiyasi, modullar, qabul mezonlari. Asosiy hujjat.
- `supabase/migrations/0001_mvp_schema.sql` — DB sxemasi. O'zgartirish faqat yangi migratsiya orqali.
- Spetsifikatsiyaga zid kod yozma. Zid bo'lsa yoki noaniq bo'lsa — TO'XTA va so'ra.

## Stack
Next.js 16 (App Router, TypeScript strict) · Tailwind v4 · shadcn/ui · Supabase (Postgres, Auth, Storage, Vault, pg_cron) · Zod · Vitest · Playwright · Vercel (fra1). Paket menejeri: npm.

## Qat'iy qoidalar
1. **Pul** faqat `bigint`, tiyinda (1 so'm = 100 tiyin). Float/numeric so'm ishlatma. Hammasi `src/lib/money.ts` orqali.
2. **Telefon** faqat `src/lib/phone.ts` orqali, bazada `998901234567` (12 raqam, plyussiz).
3. **Buyurtma holati** faqat `src/lib/orders/transitions.ts` orqali o'zgaradi. Boshqa joyda `orders.stage/payment_status/fulfillment_status` ga to'g'ridan-to'g'ri yozish TAQIQLANGAN.
4. **Tashqi HTTP** (Telegram, Meta, CRM, Atmos'dan tashqari to'lov holati so'rovlari) faqat outbox handler ichida: `src/lib/outbox/handlers/*`. Foydalanuvchi so'rovi ichida tashqi API chaqirma (Atmos create transaction bundan mustasno).
5. **Xaridor tomoni** (`/shop/*`, `/api/v1/*`) bazaga faqat server kodi orqali, `service_role` kalit bilan kiradi (`src/lib/db/admin.ts`). Brauzerga `service_role` hech qachon chiqmaydi. Har bir so'rovda `workspace_id` filtri majburiy.
6. **Sirlar** (Atmos kalitlari, Meta token, Telegram bot token, CRM kalit) faqat Supabase Vault'da. Jadvalda faqat `secret_id`. Loglarga sir yozma.
7. **Idempotency**: buyurtma yaratish `idempotency_key` bilan; to'lov callback'i `provider_txn_id` unique bilan; outbox `dedupe_key` bilan.
8. **Har bir kiruvchi webhook** avval `webhook_logs` ga xom yoziladi, keyin qayta ishlanadi. Imzo noto'g'ri bo'lsa holat o'zgarmaydi.
9. **UI matnlari** `messages/uz.json` da (MVP faqat o'zbek tili, lekin kalitlar orqali — keyin ru/en qo'shiladi). Asoschi paneli matnlari — `messages/uz.admin.json` (xaridor bundle'iga tushmasligi uchun).
10. **Testlar**: pul hisobi, holat o'tishlari, webhook imzosi — unit test majburiy. Har modulda kamida bitta Playwright e2e.
11. **Migratsiya**: `supabase/migrations/` da, bitta modul = ko'pi bilan bitta yangi migratsiya. Har yangi migratsiya fayli oxirida `insert into public.schema_migrations (version, name) values (N, '<fayl nomi>') on conflict (version) do nothing;` bo'lishi va `src/config/schema.ts` dagi `EXPECTED_SCHEMA_VERSION` oshirilishi shart. Yangi funksiya, jadval va sequence: `revoke all ... from public, anon, authenticated` (faqat `public` yetmaydi: Supabase qolgan ikkisiga alohida huquq beradi); `smoke_m35.sql` buni tekshiradi.
12. **Commit**: har modul alohida branch (`mvp/m2-lead` va h.k.) va alohida PR. PR tavsifida qabul mezonlari jadvali (✅/❌).
13. **Tashqi kod va kutubxonalar**: yangi npm paket qo'shish yoki GitHub'dan kod ko'chirishdan oldin litsenziyani tekshir.
    - Ruxsat: MIT, Apache-2.0, BSD-2/3-Clause, ISC (va shunga o'xshash ruxsat beruvchi litsenziyalar). Ko'chirilgan kod faylining boshida manba havolasi va litsenziya nomi izohda qoldiriladi.
    - TAQIQLANGAN: GPL, AGPL, SSPL, BUSL va litsenziyasi ko'rsatilmagan repo/paketlar. LGPL va MPL — to'g'ridan-to'g'ri qo'shilmaydi va kodi ko'chirilmaydi; faqat asosiy stack'ning o'zgartirilmagan ichki bog'liqligi sifatida ruxsat (hozir: Next.js orqali `sharp`/libvips — LGPL; dev'da `lightningcss`, `axe-core` — MPL). Shubha bo'lsa — TO'XTA va so'ra.
    - Tekshirish: `npx license-checker --production --summary` yoki `package-lock.json` dagi `license` maydoni.
    - Har yangi paket PR tavsifida asoslanadi: nima uchun kerak, litsenziyasi, oxirgi yangilanish sanasi, haftalik yuklab olinishi. Kichik vazifa uchun (bir necha qator kod) paket qo'shma — o'zing yoz.
    - To'lov, pul va imzo bilan bog'liq tashqi kod (Payme/Click/Atmos kutubxonalari va h.k.) o'zimizning unit testlarimizsiz va inson dasturchi tekshiruvisiz qabul qilinmaydi.
    - Begona kod baribir yuqoridagi 1–8-qoidalarga moslashtiriladi (pul `money.ts`, holat `transitions.ts`, tashqi HTTP outbox'da).

## Papka tuzilmasi
```
src/
  app/
    shop/[slug]/page.tsx            # landing
    shop/[slug]/checkout/page.tsx   # to'lov tanlash
    shop/[slug]/result/page.tsx     # natija
    api/v1/visits/route.ts
    api/v1/orders/route.ts
    api/v1/orders/[token]/checkout-opened/route.ts
    api/v1/orders/[token]/pay/route.ts
    api/v1/orders/[token]/status/route.ts
    api/webhooks/atmos/[workspaceId]/route.ts
    api/webhooks/telegram/route.ts
    api/cron/[job]/route.ts
  components/shop/                  # landing bloklari, checkout
  lib/
    db/admin.ts                     # service_role client
    money.ts  phone.ts  errors.ts  rate-limit.ts
    orders/create.ts  orders/transitions.ts  orders/pricing.ts  orders/abandon.ts
    payments/types.ts  payments/atmos.ts
    outbox/enqueue.ts  outbox/worker.ts  outbox/handlers/{telegram,capi,crm}.ts
    integrations/telegram.ts  integrations/meta-capi.ts  integrations/crm/five-crm.ts
    secrets/vault.ts
messages/uz.json
supabase/migrations/
tests/{unit,e2e}/
docs/MVP.md
```

## Eski kod
Repo'dagi birinchi commit (`safia-sales` asosi) MVP spetsifikatsiyasiga mos emas: DB sxemasi kod bilan to'qnashadi, to'lov havolalarida demo ID'lar, webhook yo'q. M0 modulida eski kod `legacy/` papkasiga ko'chiriladi. Qayta ishlatish mumkin bo'lganlar: `legacy/src/utils/security.ts` (telefon tekshiruvi g'oyasi), `legacy/src/utils/capi.ts` (hash, fbc formati), `legacy/src/utils/telegram.ts` (xabar matnlari), shadcn komponentlari.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
