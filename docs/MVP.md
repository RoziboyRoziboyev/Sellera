# Sellera.uz — MVP spetsifikatsiyasi (v1.0, 2026-12-05)

> Bu hujjat AI agent (Antigravity, Claude Code) va dasturchi uchun yagona manba. Avval `AGENTS.md` ni o'qing.
> To'liq arxitektura (v3.0, keyingi bosqichlar bilan): https://claude.ai/artifact/AcwaXroCtDFKyH2Q1VcHoD
> Ekran maketlari: https://claude.ai/artifact/FNSci3G94k9nE9KME9v9hR

---

## 1. MVP nima va nima uchun

**Maqsad:** 3–5 pilot sotuvchi bilan bitta narsani isbotlash — Meta reklamasidan kelgan xaridor 2 bosqichli voronkada onlayn to'laydimi yoki predoplata qiladimi, to'lamagan lid esa sotuv bo'limiga 3 daqiqada yetib boradimi.

**Muddat:** 10 ish kuni (M0–M9), har kuni 4–6 soat AI bilan.

**Muvaffaqiyat mezoni (pilot, 2 hafta):**
- reklamadan kelgan barcha lidlar bazada va Telegram guruhda (0 ta yo'qolgan lid);
- buyurtmalarning ≥15% onlayn yoki predoplata bilan to'langan;
- tashlab ketilgan lid Telegram'ga ≤4 daqiqada keladi;
- kamida 3 ta sotuvchi oyiga to'lashga rozi.

### 1.1. Kiradi

| # | Funksiya |
| --- | --- |
| 1 | Bitta tayyor voronka shabloni (mobil, `/shop/{slug}`), mazmun JSON'dan |
| 2 | Paketlar (1 dona / 2 dona / 2+1) |
| 3 | 1-bosqich: ism + telefon → lid saqlanadi |
| 4 | 2-bosqich: to'liq onlayn to'lov (chegirma bilan), predoplata, yetkazganda to'lash (COD) |
| 5 | Onlayn to'lov: Atmos (Uzcard, Humo, Visa, Mastercard) — tayyor to'lov sahifasi + callback |
| 6 | Telegram guruh: yangi lid, to'landi, predoplata, COD, tashlab ketilgan, kech to'lov; tugmalar |
| 7 | 3 daqiqalik abandoned qoidasi + kech to'lov ("qo'ng'iroq qilmang") |
| 8 | Meta Pixel + Conversions API: Lead, InitiateCheckout, Prepaid, Purchase |
| 9 | 5crm'ga lid yuborish (bir tomonlama) |
| 10 | UTM va reklama ID'larini saqlash (keyingi analitika uchun) |

### 1.2. Kirmaydi (keyingi bosqich)

Sotuvchi paneli va ro'yxatdan o'tish · voronka muharriri (sotuvchi uchun) · Click/Payme to'g'ridan-to'g'ri · Oson Pochta integrator/PVZ/yorliq (1-bosqich kalit bilan M30 da qo'shildi) · Exit-intent oynasi · A/B test · ROAS analitikasi · amoCRM/Bitrix24 · obuna to'lovi · ru/en tillar · o'z domeni · SMS.

*(Eslatma: 1.2-bo'limdagi "sotuvchi paneli va voronka muharriri" tashqarida qoladi; **Asoschi paneli (M11)** esa faqat platforma egasi uchun ichki boshqaruv/ko'rish paneli bo'lib, sotuvchilar uchun emas va bu ro'yxatga zid emas.)*

**Pilot qanday boshqariladi:** asoschi har bir sotuvchi uchun workspace, mahsulot va voronkani `scripts/seed-pilot.ts` (M0) yoki Supabase Studio orqali yaratadi. Sotuvchi ishni Telegram guruh va 5crm'da ko'radi.

---

## 2. Xaridor yo'li

```
Reklama (UTM + fbclid)
   │
   ▼
/shop/{slug}                         ← landing, ISR kesh
   │  ism + telefon
   ▼
POST /api/v1/orders                  → orders.stage = lead_captured
   │                                   outbox: telegram 🟡, capi Lead, crm.upsert
   ▼
/shop/{slug}/checkout?t={token}      → stage = checkout_opened, capi InitiateCheckout
   │
   ├── To'liq to'lash (−10%) ──┐
   ├── Oldindan to'lash ───────┤→ POST /pay → payments(created) → stage = payment_started
   │                           │   → Atmos to'lov sahifasi → callback → paid
   │                           │   → stage = placed, payment_status = paid | partially_paid
   │                           │   → telegram ✅/💳, capi Purchase | Prepaid
   │
   └── Yetkazganda to'lash ────→ viloyat va tuman formasi → stage = placed (COD), telegram 📦
   ▼
/shop/{slug}/result?t={token}        ← "Rahmat, #1042" yoki "Kutilmoqda" yoki "Qayta urinish"

Parallel: cron har daqiqada → 3 daq (yoki to'lov sahifasida 15 daq) → stage = abandoned → telegram 🔴
          abandoned buyurtmaga to'lov kelsa → placed + telegram 🚨 "qo'ng'iroq qilmang"
```

---

## 3. Ma'lumotlar bazasi

To'liq SQL: `supabase/migrations/0001_mvp_schema.sql`. Asosiy jadvallar:

| Jadval | Vazifasi |
| --- | --- |
| `workspaces` | Do'kon (sotuvchi). Telegram guruh ID, Pixel ID |
| `products`, `funnels`, `funnel_offers` | Mahsulot, voronka (mazmun JSON), paketlar |
| `customers` | Xaridor, workspace + telefon bo'yicha unikal |
| `orders` | Lid ham, buyurtma ham. 3 ta holat: `stage`, `payment_status`, `fulfillment_status` |
| `order_events` | Har bir o'zgarish tarixi (audit + analitika) |
| `payments` | Har bir to'lov urinishi (Atmos), `provider_txn_id` unique |
| `integrations` | Atmos, Meta CAPI, 5crm sozlamalari; sir — Vault'da |
| `outbox` | Tashqi so'rovlar navbati (retry bilan) |
| `capi_events` | Meta'ga yuborilgan hodisalar (dublikatsiz) |
| `webhook_logs` | Kiruvchi webhook'lar xom holda |
| `visits` | Landing tashriflari |

### 3.1. Voronka `content` JSON sxemasi (Zod: `src/lib/funnel/schema.ts`)

```json
{
  "shopName": "TechMarket",
  "headline": "Ultra Watch 9 — qo'ng'iroq, puls va 7 kunlik batareya",
  "subheadline": "Butun O'zbekiston bo'ylab yetkazish",
  "images": ["https://<supabase>/storage/v1/object/public/funnels/<id>/1.jpg"],
  "videoUrl": null,
  "countdown": { "enabled": true, "endsAt": "2026-12-31T23:59:00+05:00" },
  "stockBadge": { "enabled": true },
  "benefits": [{ "title": "Ko'rib to'lash", "text": "Kuryerdan olib, tekshirib to'laysiz" }],
  "reviews": [{ "name": "Dilshod", "text": "...", "image": null, "verified": false, "rating": 5 }],
  "faq": [{ "q": "Yetkazish qancha vaqt?", "a": "Toshkent 1 kun, viloyatlar 1–3 kun" }],
  "ctaText": "Buyurtma berish",
  "deliveryInfo": "Toshkent bo'ylab bepul, viloyatlarga 25 000 so'm",
  "privacyUrl": "/maxfiylik",
  "seller": { "legalName": "", "phone": "998901234567", "address": "", "email": "", "returnPolicy": "" }
}
```

Qoidalar: `countdown.endsAt` haqiqiy sana bo'lishi kerak (soxta qayta boshlanadigan taymer yo'q); `stockBadge` faqat `products.stock_qty` bo'lsa ko'rinadi.

### 3.2. `payment_settings` JSON

```json
{
  "methods": ["atmos", "cod"],
  "prepay": { "enabled": true, "type": "fixed", "value": 5000000 },
  "online_incentive": { "type": "percent", "value": 10 }
}
```
`prepay.type`: `fixed` (tiyin) | `percent`. `online_incentive.type`: `percent` | `fixed` | `free_delivery` | `none`. Rag'bat faqat to'liq onlayn to'lovga qo'llanadi.

---

## 4. Narx hisobi (`src/lib/orders/pricing.ts`)

Kirish: tanlangan paket (`price_tiyin`, `quantity`), `delivery_fee_tiyin`, `payment_settings`, tanlangan usul.

Narx lid paytida qotiriladi (`orders.subtotal_tiyin`, `orders.quantity`, `orders.lead_delivery_fee_tiyin`); rag'bat va predoplata — joriy sozlamadan (`funnels.payment_settings`).

```
subtotal   = offer.price_tiyin                     (paket narxi, dona narxi emas)
delivery   = funnel.delivery_fee_tiyin             (free_delivery rag'batida va to'liq onlayn to'lovda 0)
discount   = to'liq onlayn bo'lsa: percent → round(subtotal * value / 100, 100 tiyinga) | fixed → value
total      = subtotal + delivery − discount
prepay     = predoplata bo'lsa: fixed → min(value, total) | percent → round(total * value / 100, 100 tiyinga)
to'lanadi  = to'liq: total | predoplata: prepay | COD: 0
cod_tiyin  = total − paid_tiyin                     (bazada generated column)
```

Yaxlitlash: so'mga (100 tiyin) qadar, `Math.round`. Barcha hisob `bigint`.

**Majburiy unit testlar:** 1 dona COD · 2+1 paket to'liq onlayn −10% · qat'iy predoplata 50 000 · foizli predoplata 20% · bepul yetkazish rag'bati · predoplata jamidan katta bo'lsa jamiga tenglashadi.

---

## 5. Holat mashinasi (`src/lib/orders/transitions.ts`)

### 5.1. Ruxsat etilgan o'tishlar

| Maydon | Dan | Ga | Kim |
| --- | --- | --- | --- |
| stage | lead_captured | checkout_opened | xaridor |
| stage | lead_captured, checkout_opened | payment_started | xaridor (Atmos tanladi) |
| stage | lead_captured, checkout_opened, payment_started | placed | COD tanlandi, operator Telegram'da "✅ Tasdiqlash" bosdi (`lead_captured`/`checkout_opened`, `payment_method='cod'`, qotirilgan narx) yoki to'lov `paid` |
| stage | lead_captured, checkout_opened | abandoned | cron (abandon_after_sec) |
| stage | payment_started | abandoned | cron (payment_wait_sec) |
| stage | abandoned | placed | kech to'lov yoki operator COD'ni tasdiqladi (Telegram "✅ Tasdiqlash", qotirilgan narx, chegirmasiz; `payment_started` da rad) |
| stage | abandoned, payment_started | checkout_opened | xaridor qaytib keldi |
| payment_status | unpaid | paid | to'liq to'lov keldi |
| payment_status | unpaid | partially_paid | predoplata keldi |
| payment_status | unpaid, partially_paid | paid | COD `delivered` bilan birga (naqd pul olindi) |
| fulfillment_status | new | confirmed | Telegram "Tasdiqlash" |
| fulfillment_status | new, confirmed | cancelled | Telegram "Bekor" |
| fulfillment_status | cancelled | new | xaridor o'zi COD rasmiylashtirdi yoki to'lovi keldi (`0022` trigger; operator qila olmaydi) |
| fulfillment_status | confirmed | shipped | Telegram "🚚 Jo'natildi" yoki panel (`placed` buyurtmada) |
| fulfillment_status | shipped | delivered | Telegram "📬 Yetkazildi" (2 marta bosish) yoki panel |
| fulfillment_status | shipped | returned | Telegram "↩️ Qaytdi" (2 marta bosish) yoki panel |

Boshqa barcha o'tishlar `InvalidTransitionError` beradi.

### 5.2. Yon ta'sirlar (bitta DB tranzaksiyasida)

| Hodisa | Outbox yozuvlari (`dedupe_key`) |
| --- | --- |
| yangi lid | `telegram.send` (`tg:new:<id>`), `capi.send` Lead (`capi:Lead:<id>`), `crm.upsert` (`crm:up:<id>`) |
| checkout_opened (birinchi marta) | `capi.send` InitiateCheckout |
| abandoned | `telegram.edit` 🔴 (`tg:edit:abandoned:<id>:<epoch>`), `crm.update` (`crm:upd:abandoned:<id>:<epoch>`, teg "Tashlab ketilgan") |
| placed + paid | `telegram.edit` ✅, `capi.send` Purchase, `crm.update` |
| placed + partially_paid | `telegram.edit` 💳, `capi.send` Prepaid, `crm.update` |
| placed (COD) | `telegram.edit` 📦, `crm.update` |
| placed (operator COD) | `telegram.edit` 📦/✅ (`tg:edit:confirmed:<id>`), `crm.update` (`crm:upd:confirmed:<id>`) — 🚨 `telegram.reply` va CAPI yuborilmaydi |
| abandoned → placed (to'lov) | yuqoridagilar + `telegram.reply` 🚨 |
| confirmed / cancelled | `telegram.edit`, `crm.update` |
| shipped | `telegram.edit` 🚚, `crm.update` |
| delivered | `telegram.edit` 📬, `capi.send` Purchase (`capi:Purchase:<id>`, `payment_method: 'cod'` agar naqd to'lov yaratilsa), `crm.update` |
| returned | `telegram.edit` ↩️, `crm.update` (CAPI yo'q) |
| cancelled → new (xaridor qaytdi) | yuqoridagilar + `telegram.edit`, `telegram.reply` 🔄, `crm.update` |

Har bir o'tish `order_events` ga yoziladi.

---

## 6. API shartnomalari

Barcha javoblar: `{ "ok": true, "data": ... }` yoki `{ "ok": false, "error": { "code": "...", "message": "..." } }`. Xato kodlari `src/lib/errors.ts`.

### `POST /api/v1/visits`
Body: `{ funnelId, visitorId, utm?: {...}, fbAdId? }` → `204`. Rate limit: IP bo'yicha 60/daq. `navigator.sendBeacon` orqali.

### `POST /api/v1/orders`
```json
{
  "funnelId": "uuid", "idempotencyKey": "uuid", "offerId": "uuid",
  "name": "Alisher", "phone": "+998 90 123 45 67",
  "utm": { "source": "fb", "medium": "paid", "campaign": "...", "content": "...", "term": "..." },
  "fb": { "campaignId": "...", "adsetId": "...", "adId": "...", "fbclid": "...", "fbc": "...", "fbp": "..." },
  "landingUrl": "https://sellera.uz/shop/watch?...",
  "turnstileToken": "..."
}
```
→ `{ orderToken, orderNumber, eventId }` (`eventId = "<order_id>:Lead"`).

Server: Turnstile → rate limit (IP 30/daq, telefon 3/soat) → Zod → telefon normalizatsiya → **dublikat**: shu workspace'da shu telefondan oxirgi 30 daqiqada `stage != placed` buyurtma bo'lsa, o'shani qaytaradi → bitta tranzaksiyada `customers` upsert + `orders` insert + `order_events` + outbox. Bir xil `idempotencyKey` → avvalgi javob.

Turnstile ishlamasa (token yo'q yoki yaroqsiz) lid **yo'qotilmaydi**: qattiqroq chegara bilan qabul qilinadi (IP 5/daq, voronkada 30/soat), undan oshsa `403 TURNSTILE_FAILED`. Tekshiruvsiz qabul qilingan va rad etilgan har urinish `webhook_logs` ga yoziladi (`provider = 'lead_guard'`, ism/telefon/IP'siz), soni `/admin/health` → "Lid to'siqlari".

### `POST /api/v1/orders/{token}/checkout-opened` → `{ eventId }` (`<id>:InitiateCheckout`)

### `POST /api/v1/orders/{token}/pay`
```json
{ "method": "atmos_full" | "atmos_prepay" | "cod",
  "address": { "region": "...", "district": "...", "address": "...", "comment": "..." } }
```
- `cod` va `atmos_prepay` uchun `address.region` va `address.district` majburiy; `address.address` va `comment` ixtiyoriy (checkout formasida yo'q); `atmos_full` uchun ixtiyoriy.
- Narx serverda qayta hisoblanadi (brauzer summasiga ishonilmaydi).
- `cod` → `{ placed: true }`.
- `atmos_*` → `payments` (`created`) → Atmos `merchant/pay/create` → `{ redirectUrl }`.

### `GET /api/v1/orders/{token}/status` → `{ stage, paymentStatus, paidTiyin, totalTiyin, number }`

### `POST /api/webhooks/atmos/{workspaceId}` — 7-bo'lim
### `POST /api/webhooks/telegram` — 8-bo'lim
### `POST /api/cron/{outbox|abandon|payment-poll}` — `Authorization: Bearer ${CRON_SECRET}`

---

## 7. To'lov: Atmos

Rasmiy hujjat: https://docs.atmos.uz/uz/ — agent har bir maydon va imzo algoritmini shu hujjatdan tekshiradi. Quyidagi qisqacha tavsif.

**Provayder interfeysi** (`src/lib/payments/types.ts`) — keyin Click/Payme qo'shish uchun:
```ts
export interface PaymentProvider {
  createPayment(ctx: ProviderCtx, p: { paymentId: string; amountTiyin: bigint; locale: 'uz'|'ru'|'en';
    returnUrl: string; ofdItems: OfdItem[] }): Promise<{ providerTxnId: string; redirectUrl: string }>;
  handleCallback(ctx: ProviderCtx, req: Request): Promise<CallbackResult>;
  getStatus(ctx: ProviderCtx, providerTxnId: string): Promise<'pending'|'paid'|'cancelled'|'failed'>;
}
```

**Oqim:**
1. Token: `POST https://apigw.atmos.uz/token?grant_type=client_credentials`, `Authorization: Basic base64(consumer_key:consumer_secret)`. Tokenni `expires_in` dan 60 s oldin yangilab, xotirada keshlash.
2. `POST /merchant/pay/create`: `amount` (tiyin), `account` = `payments.id`, `store_id`, `lang`, `ofd_items` (`ofd_code` = `products.mxik_code`, `name`, `amount`, `details`: quantity, package_code). Javob → `transaction_id` → `payments.provider_txn_id`, `state = pending`, `orders.stage = payment_started`.
3. Xaridor tayyor to'lov sahifasiga: `https://checkout.pays.uz/invoice/get?storeId=...&transactionId=...&redirectLink=<result_url>` (sandbox: `https://test-checkout.pays.uz/invoice/get`).
4. **Callback**: Atmos to'lovni tasdiqlashdan oldin merchant URL'ga JSON yuboradi: `store_id`, `transaction_id`, `transaction_time`, `amount`, `invoice`, `sign`. `sign` = hujjatdagi algoritm bo'yicha `store_id + transaction_id + invoice + amount + api_key` (ajratuvchisiz) xeshi.
   - Avval `webhook_logs`.
   - Tekshiruv: IP `92.63.207.0/24` dan (env `ATMOS_ALLOWED_CIDR`, sandbox'da o'chiriladi), imzo, `invoice` = mavjud `payments.id`, `amount` = `payments.amount_tiyin`, to'lov `cancelled/failed` emas.
   - Hammasi to'g'ri → bitta tranzaksiyada: `payments.state = paid`, `orders.paid_tiyin += amount`, `payment_status` (`paid` yoki `partially_paid`), `stage = placed` (transitions orqali) → javob `HTTP 200 {"status": 1, "message": "Success"}`.
   - Takroriy callback (allaqachon `paid`) → yana `status: 1`, hech narsa o'zgarmaydi.
   - Xato → `{"status": 0, "message": "<sabab>"}`, holat o'zgarmaydi.
5. **Zaxira**: cron `payment-poll` har 5 daqiqada `pending` va 10 daqiqadan eski to'lovlar holatini Atmos'dan so'raydi; 24 soatdan keyin `failed`.

**Sozlama** (`integrations` provider=`atmos`): `config = { store_id, test_mode }`, Vault'da `{ consumer_key, consumer_secret, api_key }`.

**Test**: sandbox kartalari hujjatda (masalan `9860090101014364`, 02/28, OTP `111111`). Test to'lovlari `config.test_mode = true` bo'lgan workspace'da.

> Atmos bilan shartnoma hali yo'q. Shartnoma kechiksa, M5 sandbox'da yakunlanadi, pilot dastlab COD + predoplata (qo'lda karta havolasi) bilan boshlanadi — interfeys tufayli keyin Atmos yoki Click/Payme ulanadi.

---

## 8. Telegram

- Bitta platforma boti, token `TELEGRAM_BOT_TOKEN`. Webhook: `POST /api/webhooks/telegram`, sarlavha `X-Telegram-Bot-Api-Secret-Token` = `TELEGRAM_WEBHOOK_SECRET`.
- **Guruhni ulash**: asoschi workspace uchun `telegram_connect_code` yaratadi → sotuvchiga havola `https://t.me/<bot>?startgroup=<code>` → bot guruhga qo'shilganda `my_chat_member` yoki `/start <code>` dan `chat_id` → `workspaces.telegram_chat_id`. Guruh ulanmagan bo'lsa buyurtma xabarlari tashlab yuborilmaydi — 5 daqiqalik retry bilan 24 soat kutib turadi va guruh ulangach yetkaziladi.
- **Bitta buyurtma = bitta xabar**: yangi lid `sendMessage`, keyingi holatlar `editMessageText` (`orders.telegram_message_id`), kech to'lov — `reply_to_message_id` bilan alohida xabar.
- **Tugmalar** (`callback_data`): `call:<orderId>` 📞 Qo'ng'iroq qildim · `confirm:<orderId>` ✅ Tasdiqlash · `cancel:<orderId>` ❌ Bekor (2 bosqichli: sabab so'raydi → 5 ta sabab `cxr:<orderId>:<kod>` + `back:<orderId>` ↩️ Orqaga, 120 soniya) · `ship:<orderId>` 🚚 Jo'natildi · `deliver:<orderId>` 📬 Yetkazildi · `return:<orderId>` ↩️ Qaytdi. `deliver` va `return` Telegram'da bir odam tomonidan 30 soniya ichida 2 marta bosishni talab qiladi. Bekor qilish sabablari: `no_answer`, `refused`, `expensive`, `duplicate`, `other` (`src/lib/orders/cancel-reasons.ts`). Bosgan odamning ismi (va bekor qilish sababi) xabar oxiriga va `order_events` ga yoziladi; `cancel_ask` va `cancel_back` audit qatorida ko'rinmaydi.
- **Mijoz tarixi (M24):** shu do'konda joriy buyurtmadan oldingi (`created_at < joriy`) buyurtmalar bo'lsa `📞` qatoridan keyin `🔁 Avval: N ta (📬 ... · ↩️ ... · ❌ ...)` (`returned ≥ 1` bo'lsa boshida `⚠️`) va ochiq buyurtma bo'lsa `⏳ Ochiq buyurtmasi bor: N ta` ko'rinadi (`src/lib/orders/history.ts`). O'chirilgan mijozda (`isErasedPhone`) tarix chiqmaydi.
- 429 → `retry_after` qadar kutish, urinish soni oshmaydi.
- Matnda HTML escaping majburiy (mijoz ismi orqali inyeksiya bo'lmasin).

Xabar shabloni:
```
🟡 Yangi lid #1042
👤 Alisher Karimov
📞 +998 90 123 45 67
📦 Ultra Watch 9 · 2 + 1 sovg'a
💰 398 000 so'm
📊 fb / Watch_Dekabr / video_3
⏰ 14:35
```
Holat emojilari: 🟡 lid · 🧾 to'lov sahifasida · 🔴 tashlab ketilgan · ✅ to'langan · 💳 predoplata · 📦 COD · 🚨 kech to'lov.

**Kunlik xulosa (M18).** Har kuni 10:03 Toshkent `enqueue_daily_digests()` (`0016`) navbatga qo'yadi:
- sotuvchi guruhiga (faol voronka + ulangan guruh): kechagi lid / COD / onlayn, jo'natildi / yetkazildi / qaytdi, 30 kunlik vykup va "osilib qolgan" buyurtmalar — tasdiqlangan, lekin 24 soatdan beri jo'natilmagan; jo'natilgan, 7 kundan beri yakunlanmagan (har ro'yxatda ≤20 raqam, "va yana N ta"). Faqat buyurtma raqamlari, ism/telefon/manzil yo'q, tugmasiz. Kechagi faollik ham, osilgan buyurtma ham bo'lmasa — yuborilmaydi. Guruh ulanmagan bo'lsa — darhol `skipped`.
- "Sellera ops" ga (ulangan bo'lsa) bitta xabar: har faol sotuvchiga qator (lid, yo'qolgan, osilgan, qizil ogohlantirishlar — Telegram ulanmagan, USD kursi yo'q/eski/sanasi noma'lum).
- Dedupe: `digest:<workspace_id>:<sana>` va `ops_digest:<sana>` — bir kunda bitta xabar.

---

## 9. Meta Pixel + Conversions API

- Pixel: `workspaces.meta_pixel_id` bo'lsa landing va checkout'da yuklanadi.
- CAPI token: `integrations` provider=`meta_capi`, Vault'da. Graph API versiyasi `META_GRAPH_VERSION` env'dan.
- **Valyuta:** bazada narxlar `bigint` tiyin (UZS) da saqlanadi; Meta Pixel va CAPI eventlari esa `integrations.config` (`currency`, `usd_rate_uzs`) asosida yagona formula bilan hisoblab yuboriladi (asoschi qarori: USD; kurs bo'lmasa brauzerda `value`/`currency` yuborilmaydi, CAPI `skipped`).
- `event_id = "<order_id>:<EventName>"` — brauzer va server bir xil yuboradi.

| Event | Qachon | Brauzer | Server | value |
| --- | --- | --- | --- | --- |
| PageView, ViewContent | landing | ✅ | — | — |
| Lead | lid yaratildi | ✅ | ✅ | paket narxi |
| InitiateCheckout | checkout ochildi | ✅ | ✅ | paket narxi |
| Prepaid (custom) | predoplata to'landi | — | ✅ | predoplata |
| Purchase | to'liq onlayn to'lov yoki COD `delivered` | ✅ (onlayn result sahifasi) | ✅ | jami |

COD buyurtma uchun Purchase — operator Telegram'da `delivered` belgilaganda yoki Oson Pochta `pochta.sync` `delivered` signalida (`auto_deliver = true`, to'liq topshirish va `cod_amount` mos kelganda `apply_fulfillment_action` orqali) yuboriladi (`event_time = delivered_at`, `custom_data.payment_method = 'cod'`). Brauzer bu Purchase'ni takrorlamaydi: natija sahifasi uni faqat `atmos_full` da yuboradi. `event_id = "<order_id>:Purchase"` bo'lgani uchun onlayn Purchase bilan dublikat ketmaydi.

`user_data`: `ph` = sha256('998901234567'), `fn` = sha256(ism, kichik harf), `external_id` = sha256(customer_id), `country` = sha256('uz'), `client_ip_address`, `client_user_agent`, `fbc`, `fbp`. `fbc` bo'lmasa va `fbclid` bo'lsa: `fb.1.<ms>.<fbclid>`. `event_time` — hodisa haqiqiy vaqti; 7 kundan eski bo'lsa yuborilmaydi (`skipped`). `test_event_code` env orqali.

---

## 10. 5crm

- `src/lib/integrations/crm/types.ts` — `CrmAdapter` interfeysi (`upsertLead`, `updateLead`, `testConnection`).
- `five-crm.ts` — 5crm API hujjati asosida (asoschi 5crm'dan oladi; API kalit: 5crm Sozlamalar → Integratsiya → API).
- MVP: lid yaratilganda yuboriladi (ism, telefon, mahsulot, paket, summa, UTM izohda); holat o'zgarganda teg/izoh yangilanadi. 5crm'dan qaytish (webhook) — keyingi bosqich.
- `integrations.config.stage_map` — Sellera holati → 5crm bosqichi/tegi.

---

## 11. Outbox va cron

- Yozish: `enqueue(tx, { workspaceId, topic, orderId, payload, dedupeKey })` — biznes o'zgarishi bilan bitta tranzaksiyada. `dedupe_key` takrorlansa e'tiborsiz.
- Tez yo'l: so'rov tugagach `after()` ichida shu yozuvni bir marta sinash.
- Worker (`/api/cron/outbox`, har daqiqa, 50 soniya ishlaydi): `select ... where status='pending' and next_attempt_at<=now() order by id limit 50 for update skip locked` → `processing` → handler → `done` | xato: `attempts+1`, `next_attempt_at = now() + min(2^attempts, 60) daqiqa`; 8 urinishdan keyin `dead`.
- `pg_cron` (`supabase/cron.sql`): har daqiqa `outbox` va `abandon`, har 5 daqiqa `payment-poll` va `ops-alerts`, har kuni 10:03 Toshkent (`3 5 * * *` UTC) `daily-digest` — `net.http_post` bilan Vercel URL'ga.

**Abandon cron**: `stage in (lead_captured, checkout_opened)` va `created_at < now() - abandon_after_sec` yoki `stage = payment_started` va `payment_started_at < now() - payment_wait_sec` → `abandoned` (transitions orqali, `for update skip locked`).

---

## 12. Muhit o'zgaruvchilari (`.env.example`)

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_SITE_URL=https://sellera.uz
CRON_SECRET=
TELEGRAM_BOT_TOKEN=
TELEGRAM_BOT_USERNAME=
TELEGRAM_WEBHOOK_SECRET=
NEXT_PUBLIC_TURNSTILE_SITE_KEY=
TURNSTILE_SECRET_KEY=
META_GRAPH_VERSION=v27.0
META_TEST_EVENT_CODE=
ATMOS_API_BASE=https://apigw.atmos.uz
ATMOS_CHECKOUT_BASE=https://test-checkout.pays.uz
ATMOS_ALLOWED_CIDR=92.63.207.0/24
SENTRY_DSN=
NEXT_PUBLIC_SENTRY_DSN=
SENTRY_ENVIRONMENT=production
NEXT_PUBLIC_LEGAL_DRAFT=true
ADMIN_EMAILS=
```

---

## 12.1. Asoschi paneli (M11)

- **Maqsad:** platforma egasi (asoschi) `/admin` orqali platforma ishini — buyurtmalar, sotuvchilar, voronkalar, Telegram/Meta/webhook xatolarini — kuzatishi va keyingi bosqichlarda boshqarishi uchun ichki panel.
- **Sotuvchi panelidan farqi:** sotuvchilar bu panelga kirmaydi, ommaviy ro'yxatdan o'tish yo'q; sotuvchi paneli va sotuvchi uchun voronka muharriri hamon 1.2-bo'limga ko'ra MVP'dan tashqarida qoladi.
- **Xavfsizlik:** Supabase Auth (email + parol, foydalanuvchi Dashboard'da qo'lda yaratiladi) + `ADMIN_EMAILS` ruxsat ro'yxati (`ADMIN_EMAILS` bo'sh bo'lsa panel yopiq). Ikki qatlamli himoya: `src/proxy.ts` va har bir server sahifasi/route'ida `requireAdmin()` (`supabase.auth.getUser()`). Barcha sahifalar `noindex, nofollow`, keshsiz (`connection()`), Vault sirlariga murojaat yo'q.
- **Bosqichlar:**
  - **M11-A (faqat ko'rish / read-only):** `/admin` (umumiy ko'rinish), `/admin/orders` (ro'yxat va filtrlar), `/admin/orders/[number]` (buyurtma tafsiloti), `/admin/sellers` (sotuvchilar va voronkalar), `/admin/health` (outbox, CAPI, webhook, `/api/health`).
  - **M11-B:** sotuvchi (`workspaces`) va voronkalarni (`products`, `funnels`, `funnel_offers`, `funnels.content`, holat) panel orqali yaratish va tahrirlash (`onboard:seller` va `funnel:content` o'rnini bosadi), `POST /api/admin/upload` orqali rasm yuklash, `/admin/funnels/[slug]/preview` (Pixel va `/api/v1/visits` siz) va `admin_audit_log` (`0009_m11_admin_audit.sql`).
  - **M11-C:** Telegram va Meta integratsiyalarini `/admin/sellers/[slug]` ichidan ulash (Telegram kod yangilash, guruhni almashtirish, outbox test xabar; Meta Pixel/CAPI/USD kursi; Atmos faqat ko'rish).
  - **M14 (Pilot o'lchovlari):** `/admin/pilot` — pilot mezonlari (0 yo'qolgan lid, ≤4 daq tashlab ketish, ≥15% onlayn/predoplata), Telegram yetkazish tezligi (p50/p95/max), yo'qolgan lidlar ro'yxati (`0012_m14_pilot_metrics.sql`).
  - **M15 (Pilot nazorati):** ulanmagan guruhda lid xabarini kutish (`retryAfterSec: 300`), Telegram'siz voronkani faollashtirish taqiqi, "Sellera ops" ogohlantirish guruhi (`/admin/health`, `/start ops_<kod>`, `enqueue_ops_alerts` cron).
  - **M16 (COD yakuni):** `/admin/orders/[number]` da tasdiq oynali `Jo'natildi` / `Yetkazildi, pul olindi` / `Qaytdi` tugmalari (`admin_audit_log`), `/admin/pilot` da `fulfillment_metrics` ("COD yakuni" va vykup %).
  - **M17 (Xavfsiz chiqarish):** `GET /api/health` javobiga `schema: { expected, db, ok }` qo'shiladi (`db < expected` yoki `null` bo'lsa HTTP `503`), `/admin/health` da "Baza versiyasi" kartochkasi va qizil ogohlantirish; `_arm` hodisalari panel va kabinet tarixida yashiriladi.
  - **M18 (Pilotga tayyorlik):** `/admin/sellers/[slug]` tepasida 11 qatorli "Pilotga tayyorlik" kartasi (faqat ko'rish: voronka, sotuvchi rekvizitlari, Telegram ulanishi va 7 kunlik yetkazish, yo'qolgan lid, Pixel, CAPI, USD kursi ≤7 kun, kabinet a'zosi, test lid, osilgan buyurtmalar), `/admin/sellers` ro'yxatida "Tayyor / N muammo" belgisi. Meta config'da `usd_rate_set_at` — faqat kurs o'zgarganda yoziladi.

---

## 12.2. Sotuvchi kabineti (M12 — ko'rish, M29 — ulanishlar va manzil)

- **Maqsad:** pilot sotuvchi `sellera.uz/kabinet` orqali **faqat o'z do'konining** buyurtmalari, lidlari, voronka statistikasini ko'radi, **ulanishlarini** (`/kabinet/ulanishlar`: Telegram guruh, Meta Pixel/CAPI + 60 daqiqalik sinov kodi, reklama havolalari) o'zi sozlaydi va ochiq `placed` buyurtmalarning **manzilini** kiritadi/tahrirlaydi. Mahsulot, narx, voronka va buyurtma holati kabinetda faqat ko'rish bo'lib qoladi (buyurtma bilan ishlash Telegram guruhda).
- **A'zolik (`0010_m12_seller_members.sql`):** `workspace_members` jadvali (`user_id` unikal — MVP'da 1 foydalanuvchi = 1 do'kon; `role = 'viewer'`, `must_change_password`, `email`, `created_by_email`). 0001 dan qolgan `is_member()` va RLS `select` siyosatlari hamda `anon`/`authenticated` jadval grantlari olib tashlanadi — barcha o'qish server tomonda `adminDb()` orqali.
- **Izolyatsiya:** har bir sotuvchi so'rovi `workspaceId` ni faqat `requireSeller()` dan oladi; barcha query funksiyalari `.eq("workspace_id", workspaceId)` bilan cheklanadi; boshqa do'kon buyurtmasi → `404` (`notFound()`). Akkaunt yaratish, parolni tiklash va kirishni o'chirish faqat `/admin/sellers/[slug]` orqali.

---

## 13. Modullar va Antigravity promptlari

Har modul: alohida branch → PR → tekshiruv (pastda 14-bo'lim) → merge. Promptni Antigravity'ga to'g'ridan-to'g'ri nusxalang.

### M0 — Asos (1-kun)
**Prompt:**
```
AGENTS.md va docs/MVP.md (1, 3, 12-bo'limlar) ni o'qi.
Vazifa M0: 1) eski kodni legacy/ papkasiga ko'chir (git mv), ildizda toza Next.js 16 + TypeScript strict loyihasini yarat (Tailwind v4, shadcn/ui, Zod, Vitest, Playwright, ESLint);
2) supabase/migrations/0001_mvp_schema.sql ni ishlat (o'zgartirma);
3) src/lib/money.ts (bigint tiyin: parse, format "398 000 so'm"), src/lib/phone.ts (normalize → '998XXXXXXXXX', operator kodlari config/phone-prefixes.ts dan), src/lib/errors.ts, src/lib/db/admin.ts (service_role), src/lib/secrets/vault.ts;
4) messages/uz.json va oddiy t() helper;
5) scripts/seed-pilot.ts: workspace + product + funnel (content JSON) + 3 ta offer yaratadi, argumentlar CLI'dan;
6) .env.example, GitHub Actions (lint, typecheck, test).
Avval reja yoz, men tasdiqlagach kod yoz. Oxirida qabul mezonlarini jadval qilib tekshir.
```
**Qabul mezonlari:**
- [ ] `npm run dev`, `npm run build`, `npm test` xatosiz; CI yashil.
- [ ] Migratsiya toza bazada xatosiz ishlaydi.
- [ ] `money.format(39800000n) === "398 000 so'm"`; `phone.normalize('+998 (90) 123-45-67') === '998901234567'`; `phone.normalize('+998 12 345 67 89')` xato (noto'g'ri kod).
- [ ] `seed-pilot` bitta buyruq bilan ishlaydigan voronka yaratadi.

### M1 — Landing (2-kun)
**Prompt:**
```
AGENTS.md, docs/MVP.md (2, 3.1, 6 "visits", 9-bo'lim Pixel qismi) ni o'qi. Maket: https://claude.ai/artifact/FNSci3G94k9nE9KME9v9hR ("1. Landing").
Vazifa M1: /shop/[slug] sahifasi — funnels.content dan render (galereya, sarlavha, narx/eski narx/chegirma %, taymer, ombor qoldig'i, paketlar, lid formasi, afzalliklar, sharhlar, FAQ, yetkazish ma'lumoti, footer "Sellera bilan yaratilgan").
ISR (revalidate + revalidateTag). UTM, fbclid, fb_* parametrlarini o'qib sessionStorage'ga saqla; _fbp/_fbc cookie. visitor_id cookie (30 kun). POST /api/v1/visits (sendBeacon). Pixel PageView + ViewContent (pixel ID bo'lsa).
Mobil birinchi: 390px. Lighthouse mobil Performance ≥ 90.
```
**Qabul mezonlari:**
- [ ] Seed voronka `/shop/{slug}` da ochiladi; `status != active` bo'lsa 404.
- [ ] Lighthouse mobil: Performance ≥ 90, LCP < 1.5 s.
- [ ] UTM va `fb_ad_id` keyingi qadamga yetib boradi.
- [ ] `visits` ga yozuv tushadi.

### M2 — Lid (3-kun)
**Prompt:**
```
AGENTS.md, docs/MVP.md (5, 6 "POST /api/v1/orders", 11-bo'lim enqueue) ni o'qi.
Vazifa M2: lid formasi → POST /api/v1/orders. src/lib/orders/create.ts: Turnstile, rate limit (src/lib/rate-limit.ts, Postgres asosida), Zod, telefon normalizatsiya, 30 daqiqalik dublikat, idempotency, bitta tranzaksiyada customers upsert + orders insert (public_token 32 bayt) + order_events + outbox (telegram.send, capi.send Lead, crm.upsert) — handler'lar hali yo'q, faqat navbatga yoziladi.
src/lib/orders/transitions.ts ni 5.1-jadval bo'yicha to'liq yoz va unit testlar bilan qopla.
Javobdan keyin brauzer Pixel Lead (eventID bilan) va /shop/[slug]/checkout?t=token ga SPA o'tish.
```
**Qabul mezonlari:**
- [ ] Tugma 5 marta tez bosilsa — bazada 1 ta buyurtma.
- [ ] 30 daqiqa ichida shu raqamdan ikkinchi lid — yangi buyurtma yaratilmaydi.
- [ ] Bitta IP'dan 6-so'rov daqiqa ichida — 429.
- [ ] Ruxsat etilmagan o'tish testlari (`placed → lead_captured` va h.k.) yashil.
- [ ] Outbox'da 3 ta yozuv paydo bo'ladi.

### M3 — Checkout va COD (4-kun)
**Prompt:**
```
AGENTS.md, docs/MVP.md (3.2, 4, 6 "checkout-opened", "pay" (faqat cod), "status") ni o'qi. Maket: "2. To'lov tanlash".
Vazifa M3: src/lib/orders/pricing.ts (4-bo'lim, barcha unit testlar bilan). /shop/[slug]/checkout sahifasi: paket xulosasi, 3 kartochka (to'liq −X%, predoplata, COD), viloyat→tuman tanlovi (config/regions.ts), viloyat va tuman. checkout-opened endpoint (birinchi ochilishda outbox capi InitiateCheckout). POST /pay method=cod → stage=placed. /shop/[slug]/result sahifasi (status polling 3 s, 60 s gacha).
Atmos tugmalari hozircha "Tez orada" holatida — M5 da ulanadi.
```
**Qabul mezonlari:**
- [ ] `pricing.ts` testlari (4-bo'limdagi 6 holat) yashil.
- [ ] COD → `stage=placed`, `payment_status=unpaid`, `cod_tiyin=total_tiyin`.
- [ ] Brauzer yuborgan summa e'tiborsiz, server qayta hisoblaydi.
- [ ] Sotuvchi o'chirgan usul ko'rinmaydi.

### M4 — Outbox va Telegram (5-kun)
**Prompt:**
```
AGENTS.md, docs/MVP.md (5.2, 8, 11-bo'lim) ni o'qi. Maket: "4. Telegram guruh xabarlari".
Vazifa M4: src/lib/outbox/worker.ts + /api/cron/outbox (CRON_SECRET), handlers/telegram.ts (send/edit/reply, HTML escape, 429 retry_after). Guruhni ulash (/start <code> va my_chat_member). /api/webhooks/telegram: secret token tekshiruvi, callback tugmalari (call/confirm/cancel) → transitions + xabarni yangilash. supabase/cron.sql (pg_cron + pg_net).
```
**Qabul mezonlari:**
- [ ] Lid yaratilgandan ≤3 soniyada guruhga xabar.
- [ ] Telegram API 500 qaytarsa (mock) — lid saqlanadi, xabar keyinroq yetadi; 8 urinishdan keyin `dead`.
- [ ] Holat o'zgarganda yangi xabar emas, eski xabar tahrirlanadi.
- [ ] "Tasdiqlash" bosilganda `fulfillment_status=confirmed`, bosgan odam ismi xabarda.
- [ ] Mijoz ismida `<b>` bo'lsa ham xabar buzilmaydi.

### M5 — Atmos (6–7-kunlar)
**Prompt:**
```
AGENTS.md, docs/MVP.md (6 "pay", 7-bo'lim) va https://docs.atmos.uz/uz/ (token, merchant/pay/create, Hosted checkout, Callback API, Sandbox) ni o'qi. Imzo algoritmini rasmiy hujjatdan ol.
Vazifa M5: src/lib/payments/types.ts (PaymentProvider), atmos.ts (token kesh, createPayment ofd_items bilan, handleCallback, getStatus). POST /pay method=atmos_full|atmos_prepay → payments + redirectUrl. /api/webhooks/atmos/[workspaceId] — 7-bo'lim 4-qadam qoidalari. /api/cron/payment-poll. Vault'dan kalit o'qish. Unit testlar: to'g'ri imzo, noto'g'ri imzo, noto'g'ri summa, takroriy callback, bekor qilingan to'lov.
```
**Qabul mezonlari:**
- [ ] Sandbox kartasi bilan to'liq to'lov → `paid`, `stage=placed`, Telegram ✅, outbox capi Purchase.
- [ ] Predoplata → `partially_paid`, `paid_tiyin = prepay`, `cod_tiyin = total − prepay`, Telegram 💳.
- [ ] Noto'g'ri imzo yoki summa → `status: 0`, holat o'zgarmaydi, `webhook_logs` da yozuv.
- [ ] Bir xil callback ikki marta → to'lov bir marta hisoblanadi.

### M6 — Abandoned va kech to'lov (8-kun)
**Prompt:**
```
AGENTS.md, docs/MVP.md (5, 11 "Abandon cron") ni o'qi.
Vazifa M6: src/lib/orders/abandon.ts + /api/cron/abandon. 3 daqiqa (lead/checkout) va 15 daqiqa (payment_started) qoidalari, for update skip locked. abandoned → placed (kech to'lov) yon ta'sirlari: telegram.edit + telegram.reply 🚨 "qo'ng'iroq qilmang". Vaqtni testda boshqarish uchun clock injection.
```
**Qabul mezonlari:**
- [ ] 3 daqiqada to'lov sahifasini ochmagan lid → `abandoned`, xabar 🔴 ga tahrirlanadi.
- [ ] Atmos sahifasida turgan mijoz 15 daqiqagacha `abandoned` bo'lmaydi.
- [ ] Abandoned buyurtmaga to'lov kelsa → `placed`, 🚨 javob xabari.
- [ ] Cron ketma-ket 2 marta ishlasa dublikat xabar yo'q.

### M7 — Meta CAPI (9-kun)
**Prompt:**
```
AGENTS.md, docs/MVP.md (9-bo'lim) ni o'qi. legacy/src/utils/capi.ts dagi hash va fbc mantiqidan foydalan.
Vazifa M7: handlers/capi.ts — capi_events (unique order_id+event_name), 7 kunlik chegara, test_event_code, Graph API versiyasi env'dan. Brauzer Pixel eventlari bir xil eventID bilan (Lead, InitiateCheckout, Purchase result sahifasida).
```
**Qabul mezonlari:**
- [ ] Events Manager → Test events: Lead va Purchase brauzer + server, "Deduplicated".
- [ ] COD buyurtma uchun Purchase buyurtma berilganda emas, yetkazilganda bir marta yuboriladi (M16).
- [ ] Event Match Quality ≥ 6.0.

### M8 — 5crm (10-kun, 1-yarmi)
**Prompt:**
```
AGENTS.md, docs/MVP.md (10-bo'lim) va ilova qilingan 5crm API hujjatini o'qi.
Vazifa M8: src/lib/integrations/crm/types.ts (CrmAdapter), five-crm.ts, handlers/crm.ts (crm.upsert, crm.update), stage_map. testConnection skripti.
```
**Qabul mezonlari:**
- [ ] Lid ≤5 soniyada 5crm'da paydo bo'ladi, UTM izohda.
- [ ] To'langanda 5crm'dagi lid tegi/izohi yangilanadi.
- [ ] 5crm ishlamasa outbox qayta urinadi.

### M9 — Ishga tushirish (10-kun, 2-yarmi)
**Prompt:**
```
AGENTS.md, docs/MVP.md (12-bo'lim) ni o'qi.
Vazifa M9: Vercel production (fra1), Supabase production loyihasi (Frankfurt), env'lar, Telegram webhook o'rnatish skripti, pg_cron yoqish, Sentry, /maxfiylik va /oferta sahifalari (legacy'dan), docs/RUNBOOK.md (yangi sotuvchini ulash, xatoni tekshirish, outbox dead yozuvlarni qayta yuborish).
```
**Qabul mezonlari:**
- [ ] Production'da to'liq oqim: reklama havolasi → lid → Telegram → COD va sandbox to'lov.
- [ ] RUNBOOK bo'yicha yangi pilot sotuvchi 30 daqiqada ulanadi.
- [ ] Birinchi pilot reklamasi ishga tushdi.

### M11-A — Asoschi paneli (faqat ko'rish)
**Qabul mezonlari:**
- [ ] Supabase Auth (email + parol, sign-up yo'q) va `ADMIN_EMAILS` tekshiruvi (`proxy.ts` + har sahifa/route'da `requireAdmin()`).
- [ ] Login/logout route'lari same-origin tekshiruvi va dual rate limit (IP 5/daq, sha256(email) 10/15 daq) bilan himoyalangan.
- [ ] `/admin`, `/admin/orders`, `/admin/orders/[number]`, `/admin/sellers`, `/admin/health` faqat o'qish rejimida, `count: "exact", head: true` bilan sanash (1000-qator chegarasi yo'q).
- [ ] Barcha `/admin` sahifalari `noindex, nofollow`, `robots.ts` da disallow, `sitemap.ts` da yo'q, `/shop` landing JS hajmi o'zgarmagan.
- [ ] Vault sirlari o'qilmaydi, `provider_payload`/`payload`/`headers`/`body`/`public_token` chiqarilmaydi, xato matnlari `sanitizeSentryString` bilan tozalanadi.

### M11-B — Asoschi paneli (sotuvchi va voronka yaratish/tahrirlash)
**Qabul mezonlari:**
- [ ] Har server action va `POST /api/admin/upload` birinchi qatorda qat'iy `requireAdmin()` / `requireAdminRoute()` (`isSameOriginRequest`) bilan himoyalangan; E2E cookie (`sellera_e2e_admin=1`) hech qachon yozish amallarida va production'da ishlamaydi.
- [ ] `/admin/sellers/new` va `/admin/sellers/[slug]` do'kon yaratish/tahrirlash (`workspaces.updated_at` optimistic lock, zaxiralangan sluglar rad) hamda oxirgi 20 ta `admin_audit_log` (`before`/`after`) ni ko'rsatadi.
- [ ] `/admin/funnels/new` va `/admin/funnels/[slug]/settings` narxni faqat `fromSoum` orqali `bigint` tiyinga aylantiradi, `abandon_after_sec` (60–3600), paketlar sinxronizatsiyasi (`planFunnelOffersSync` / `applyFunnelOffersSync` + ochiq buyurtmalar ogohlantirishi), draft-only slug o'zgartirish va raw `updated_at` lock bilan ishlaydi.
- [ ] `/admin/funnels/[slug]/content` va `/api/admin/upload` faqat JPG/PNG/WebP (≤ 3 MB, magic bytes tekshiruvi), Toshkent vaqtidagi countdown (UTC ga o'tkazish), `verified` sharh ogohlantirishi va `updateTag(funnelCacheTag(...))` kesh tozalashi bilan ishlaydi.
- [ ] Faollashtirish (`draft/paused/archived → active`) sarlavha, kamida 1 rasm, kamida 1 paket (1 ta default) va narx > 0 bo'lmasa rad etiladi; Telegram ulanmagan bo'lsa ogohlantirish bilan ruxsat etiladi.
- [ ] `/admin/funnels/[slug]/preview` `noindex`, Pixel va `/api/v1/visits` siz hamda o'chirilgan forma bilan ochiladi; `/shop/[slug]` client bundle hajmi oshmagan.
- [ ] `0009_m11_admin_audit.sql` (`admin_audit_log` faqat `service_role`, RLS yoqilgan) va `smoke_m11.sql` CI da o'tadi.

### M11-C — Asoschi paneli (Telegram va Meta integratsiyalari)
**Qabul mezonlari:**
- [ ] `/admin/sellers/[slug]` da Telegram bloki: holat (`chat_id` oxirgi 4 raqami), ulash kodi (`generateTelegramConnectCode()`), nusxalash, `startgroup` havolasi (`TELEGRAM_BOT_USERNAME` bo'lsa), "Kodni yangilash" (tasdiq), "Guruhni almashtirish" (tasdiq va faol voronka ogohlantirishi), "Test xabar yuborish" (`outbox` `telegram.send` `payload.kind="test"`, dedupe 1/daq).
- [ ] Meta Pixel va CAPI bloki: Pixel ID (14–17 raqam), valyuta (`UZS`/`USD`), USD kursi, CAPI token (`type="password"`, `autoComplete="off"`, qiymati hech qachon HTML/log/audit/xatoda chiqmaydi); `runMetaConnect` / `syncMetaCapiIntegration` mantiqi qayta ishlatiladi; saqlangach sotuvchining barcha voronkalari `updateTag` bilan yangilanadi.
- [ ] Atmos bloki faqat ko'rish (`status`, `test_mode`, `store_id` oxirgi 4 belgisi, kalitlar yo'q).
- [ ] Faollashtirishda Pixel ulanmagan bo'lsa ogohlantirish chiqadi (to'smaydi), Telegram/Meta ogohlantirishlarida sotuvchi sahifasiga havola ko'rinadi.
- [ ] `onboard:seller` va `funnel:content` voronkani yangilaganda `funnels.updated_at` ni yangilaydi.

### M12 — Sotuvchi kabineti (faqat ko'rish)
**Qabul mezonlari:**
- [ ] `0010_m12_seller_members.sql` (`workspace_members` kengaytirilgan, 0001 RLS siyosatlari va `anon`/`authenticated` grantlari olib tashlangan, `is_member` o'chirilgan) va `smoke_m12.sql` CI da o'tadi.
- [ ] `/kabinet/login`, `/kabinet/parol` (birinchi kirishda majburiy parol almashtirish, joriy parol tekshiruvi rate-limit bilan), `/kabinet` (umumiy ko'rinish + oxirgi 20 buyurtma), `/kabinet/buyurtmalar`, `/kabinet/buyurtmalar/[number]` (boshqa do'kon → 404), `/kabinet/voronkalar`, `/kabinet/sozlamalar` (faqat ko'rish).
- [ ] `ADMIN_EMAILS` dagi foydalanuvchi `/kabinet` ga kirsa `signOut` qilinmaydi — `/kabinet/admin-eslatma` orqali `/admin` ga yo'naltiriladi; `addSellerMember` admin emailni rad etadi (`auth.admin` chaqirilmaydi).
- [ ] `/admin/sellers/[slug]` da sotuvchi a'zosi qo'shish, parolni tiklash (bir martalik vaqtinchalik parol), kirishni o'chirish (`ban_duration: "876000h"`).
- [ ] Sotuvchi matnlari alohida `messages/uz.seller.json` da (`server-only`), `/shop/[slug]` client bundle o'zgarmagan.

### M14 — Pilot o'lchovlari
**Qabul mezonlari:**
- [ ] `0012_m14_pilot_metrics.sql` (`outbox.done_at`, `outbox_complete`, `pilot_metrics`, B-qism `is distinct from` tuzatishlari) va `smoke_m14.sql` CI da o'tadi.
- [ ] `/admin/pilot`: 3 pilot mezoni (✅/❌/ma'lumot yetarli emas/Atmos ulanmagan), Telegram yetkazish, tashlab ketish kechikishi, to'lov usullari va yo'qolgan lidlar ro'yxati (shaxsiy ma'lumotsiz).
- [ ] `/admin` bosh sahifasida oxirgi 24 soatlik yo'qolgan lidlar kartochkasi.

### M15 — Pilot nazorati
**Qabul mezonlari:**
- [ ] `0013_m15_ops_alerts.sql` (`platform_settings`, `is_order_tg_lost`, `ops_alert_connect`, `enqueue_ops_alerts`, `telegram_connect` teskari tekshiruvi) va `smoke_m15.sql` CI da o'tadi.
- [ ] Ulanmagan guruhda lid xabari `skipped` bo'lmaydi (`retry`, `countAttempt: false`, 300 s); Telegram'siz voronkani faollashtirib bo'lmaydi.
- [ ] `/admin/health` da "Ogohlantirish guruhi" (`ops_chat_id` ko'rsatilmaydi), `/start ops_<kod>` webhook orqali ulash va `/admin` 24h kartochkasi xatoda yiqilmasligi.

### M16 — COD buyurtma yakuni
**Qabul mezonlari:**
- [ ] `0014_m16_cod_fulfillment.sql` (`shipped_at`, `delivered_at`, `returned_at`, `apply_fulfillment_action`, `fulfillment_metrics`) va `smoke_m16.sql` CI da o'tadi.
- [ ] Telegram'da `confirmed → shipped → delivered / returned`, `deliver`/`return` 30 soniyalik ikki marta bosish, `cash` to'lov va `cod_tiyin = 0` invarianti.
- [ ] COD `deliver` dan keyin CAPI `Purchase` (`event_time = delivered_at`, `payment_method: 'cod'`) bir marta ketadi; panel tugmalari (`admin_audit_log`) va `/admin/pilot` vykup %.

### M17 — Xavfsiz chiqarish (migratsiya himoyasi + M16 tuzatishlari)
**Qabul mezonlari:**
- [ ] `.github/workflows/migration-gate.yml`: migratsiyasiz PR yashil, migratsiyali PR `db:prod-applied` label'siz qizil, label bilan yashil.
- [ ] `0015_m17_schema_guard.sql` (`schema_migrations`, `schema_version()`, `enqueue_ops_alert`), `EXPECTED_SCHEMA_VERSION = 15`, `/api/health` baza orqada bo'lsa 503.
- [ ] Webhook `PRICE_MISMATCH` → HTTP 200 + `show_alert` + `enqueue_ops_alert`; `_arm` hodisalari panel va kabinet tarixida ko'rinmaydi.

### M18 — Pilotga tayyorlik (kunlik xulosa, osilgan buyurtmalar, tayyorlik kartasi)
**Qabul mezonlari:**
- [ ] `0016_m18_daily_digest.sql` (`enqueue_daily_digests`, `m18_stale_limits`, `enqueue_ops_alert` da `is distinct from`), `smoke_m18.sql`, `EXPECTED_SCHEMA_VERSION = 16`.
- [ ] `/api/cron/daily-digest` + `sellera-daily-digest` cron; sotuvchi va ops xulosalari, shaxsiy ma'lumotsiz, dedupe.
- [ ] `/admin/sellers/[slug]` da "Pilotga tayyorlik" kartasi, ro'yxatda belgi; `usd_rate_set_at` faqat kurs o'zgarganda.

### M21 — Zaxira nazorati
**Qabul mezonlari:**
- [ ] `0017_m21_ops_heartbeats.sql` (`ops_heartbeats`, `m21_heartbeat_limits()`, `record_ops_heartbeat`, `enqueue_ops_alerts` da `backup_stale` / `drill_stale`) va `smoke_m21.sql` CI da o'tadi; `EXPECTED_SCHEMA_VERSION = 17`.
- [ ] `ops_heartbeats` jadvali va yangi funksiyalarga `anon`/`authenticated` huquqi yo'q; `record_ops_heartbeat` idempotent, `failure` → bitta `job_failed` outbox (`ops_chat_id` va haqiqiy workspace bo'lsa).
- [ ] `backup_stale` (30 soat) va `drill_stale` (192 soat) kuniga ko'pi bilan bittadan (Asia/Tashkent sanasi); qator bo'lmasa boshlang'ich nuqta `schema_migrations.applied_at` (`version = 17`).
- [ ] `POST /api/ops/heartbeat` alohida `OPS_HEARTBEAT_SECRET` (sha256 + `timingSafeEqual`), Zod `.strict()`, xato matni tashqariga chiqmaydi; workflow'lar faqat `main` da heartbeat yuboradi (logda faqat `heartbeat: <http_code>`, xatoda `exit 0`).
- [ ] `/admin/health` da "Zaxira nazorati" kartasi 4 holat (`ok`, `stale`, `failed`, `missing`), sir yo'q ogohlantirishi va xatoda yiqilmaslik; Telegram ops matnlari `messages/uz.admin.json` da.

### M22 — Ma'lumot gigiyenasi
**Qabul mezonlari:**
- [ ] `0018_m22_data_hygiene.sql` (`m22_hygiene_limits()`, `run_data_retention`, `db_size_report`, `erase_customer_data`, `enqueue_ops_alerts` da `db_size_high`/`retention_stale`) va `smoke_m22.sql` CI da o'tadi; `EXPECTED_SCHEMA_VERSION = 18`; yangi funksiyalarga `anon`/`authenticated` huquqi yo'q.
- [ ] `run_data_retention`: `orders` texnik maydonlar 45 kun (`fulfillment_status not in ('confirmed','shipped')`, `new` himoyalanmaydi) / 180 kun, `utm_*` va `updated_at` saqlanadi; `webhook_logs` 30/365/90 kun; `visits` 400 kun; `batch_size = 5000`, dry-run, idempotent.
- [ ] `erase_customer_data`: barcha workspace'larda, `confirmed`/`shipped` bo'lsa `blocked`, `customers.phone = 'erased:' || id`, `orders.customer_phone = '000000000000'`, `crm.*` pending → `dead` (`erased`), `admin_audit_log` da telefon/ism yo'q.
- [ ] Panel, kabinet (`tel:` havolasiz), Telegram va CAPI (`ph`, `fn`, `ln` yo'q) o'chirilgan xaridorni ko'rsatmaydi/yubormaydi (`isErasedPhone`).
- [ ] `/admin/health` da "Baza va tozalash" kartasi (`db_size_high` ≥ 400 MB, `retention_stale` > 36 soat), `/admin/privacy` da 2 qadamli anonimlashtirish (`O'CHIRISH`), `supabase/cron.sql` da `sellera-data-retention`, RUNBOOK (8- va 19-bo'limlar) yangilangan.

### M23 — Xavfsizlik sarlavhalari
**Qabul mezonlari:**
- [ ] `src/config/security-headers.ts` yagona manba; `next.config.ts` `headers()` orqali qo'llanadi; `src/proxy.ts` CSP qo'shmaydi; migratsiya va yangi npm paket yo'q (`EXPECTED_SCHEMA_VERSION = 18`).
- [ ] Barcha sahifalarda HSTS (`isHttpsDeploy` = `Boolean(process.env.VERCEL_ENV)` bo'lganda, `preload`'siz), `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`.
- [ ] `public` CSP (Meta Pixel + Cloudflare Turnstile + ixtiyoriy Supabase/Sentry); `private` CSP (`/admin`, `/kabinet`: Facebook va Turnstile yo'q, `frame-src 'none'`); production'da `vercel.live` va `'unsafe-eval'` yo'q; `/api/*` da CSP yo'q.
- [ ] Landing, checkout, `/admin/login`, `/kabinet/login` da CSP buzilishi 0 (Playwright); Lighthouse mobil Performance ≥ 95, CLS = 0; 60 s kesh va PPR o'zgarmagan.
- [ ] `.github/dependabot.yml` (`npm` haftalik, `next`/`react`/`react-dom` major e'tiborsiz; `github-actions` oylik) va CI `check` job'ida `npm audit --omit=dev --audit-level=high`.
- [ ] `docs/SECURITY.md` (real fayl/funksiya nomlari, sir qiymatlarisiz), M22 `typeof` tuzatishlari + unit test, RUNBOOK (19.3 va 20-bo'limlar).

### M24 — Operator konteksti (mijoz tarixi va bekor qilish sababi)
**Qabul mezonlari:**
- [ ] `0019_m24_operator_context.sql` (`orders.cancel_reason`, `orders_cancel_reason_only_when_cancelled`, indekslar, 6-parametrli `apply_telegram_action`, `cancel_ask`/`cancel_back`/`cancel` + sabab, `schema_migrations = 19`) va `smoke_m24.sql` CI'da o'tadi; `EXPECTED_SCHEMA_VERSION = 19`.
- [ ] Mijoz tarixi (`src/lib/orders/history.ts`): faqat shu do'kon, `created_at < before`, `excludeOrderId`, `open = fulfillment_status in ('confirmed','shipped') OR (stage='placed' AND fulfillment_status='new')`, o'chirilgan mijozda `null`, xatoda xabar baribir ketadi.
- [ ] Telegram, `/admin/orders/[number]` va `/kabinet/buyurtmalar/[number]` da bir xil tarix; ro'yxat sahifalariga qo'shilmagan.
- [ ] `❌ Bekor` → 5 sabab (`no_answer`, `refused`, `expensive`, `duplicate`, `other`) + `↩️ Orqaga` (120 s; eng oxirgi hodisa `cancel_ask` bo'lganda); sababsiz `cancel` SQL'da `INVALID_CANCEL_REASON` (`22023`) bilan rad etiladi, webhook 200 `answerCallbackQuery` qaytaradi.
- [ ] `orders.cancel_reason` va `order_events.data.reason` yoziladi; audit qatorida `— <sabab>`; `cancel_ask`/`cancel_back` panel va kabinet tarixida yashiriladi.
- [ ] `/admin/pilot` va `/kabinet` da **"Bekor qilish sabablari"** kartasi (`created_at` bo'yicha, "Shu davrda kelgan lidlardan", eski buyurtmalar "Sabab ko'rsatilmagan").
- [ ] M23 tuzatishi: `src/config/security-headers.ts` da `sentryHost` `NEXT_PUBLIC_SENTRY_DSN` dan (`.de.`, `.us.`, noto'g'ri DSN).

### M25 — Operator tasdiqlagan lid COD buyurtmaga aylanadi
**Qabul mezonlari:**
- [ ] `0020_m25_operator_cod.sql` (`apply_telegram_action` 6-parametrli imzosi o'zgarmasdan faqat `confirm` bo'limi kengayadi; `enqueue_ops_alert` ga `p_action default 'deliver'`; `schema_migrations = 20`) va `smoke_m25.sql` CI'da o'tadi; `EXPECTED_SCHEMA_VERSION = 20`.
- [ ] `lead_captured`, `checkout_opened`, `abandoned` → Telegram `✅ Tasdiqlash` → `stage='placed'`, `payment_method='cod'`, `placed_at`, `fulfillment_status='confirmed'`, qotirilgan narxdan (`subtotal_tiyin + lead_delivery_fee_tiyin`, `discount_tiyin = 0`, `prepay_tiyin = 0`), keyin `ship` → `deliver` → `cash` to'lov va CAPI `Purchase` to'liq ishlaydi.
- [ ] `payment_started` da rad (`PAYMENT_IN_PROGRESS`, HTTP 200 + `show_alert`, 500 emas); `paid_tiyin > 0` da `ALREADY_PAID_PARTIAL` (HTTP 200, ops alert yo'q); `PRICE_MISMATCH` da mavjud `enqueue_ops_alert(..., p_action: 'confirm')` (HTTP 200 + `show_alert`).
- [ ] Operator yo'lida 🚨 "qo'ng'iroq qilmang" `telegram.reply` va CAPI event yuborilmaydi; `stage` hodisasida `data.via = 'operator'`; `/admin/pilot` da "Operator orqali COD" qatori ko'rinadi.
- [ ] `apply_telegram_action` ning `confirm` dan boshqa bo'limlari `0019` bilan aynan bir xil.

### M27 — Buyurtma manzilini panelda kiritish
**Qabul mezonlari:**
- [ ] `0021_m27_order_address.sql` (`update_order_address` RPC, `EXPECTED_SCHEMA_VERSION = 21`) va `smoke_m27.sql` CI'da o'tadi; `anon`/`authenticated` huquqsiz.
- [ ] Tahrir faqat `stage = 'placed'` va `fulfillment_status in ('new', 'confirmed')` da, o'chirilmagan mijozda (SQL'da ham, UI'da ham); kabinet faqat ko'rish.
- [ ] Viloyat/tuman faqat `UZ_REGIONS` dan va bir-biriga mos (`isValidRegionDistrict`); ko'cha/uy va izoh ≤ 500 belgi (`trim`, bo'sh → `null`).
- [ ] Optimistik qulf `timestamptz` bilan (xom PostgREST satri `new Date()` siz, SQL'da `::text` siz, `STALE_ORDER` `22023`); `p_actor = admin:<email>`.
- [ ] `order_events`, `admin_audit_log`, outbox va loglarda manzil/izoh matni yo'q — faqat maydon nomlari (`region`, `district`, `address`, `comment`).
- [ ] Telegram kartasi yangilanadi; manzilsiz ochiq `placed` buyurtmada `📍 Manzil kiritilmagan`; `/admin/orders` da `📍 yo'q`; `address` hodisasi panel va kabinetda `"Manzil yangilandi"`.

### M28 — Panel dizayni
**Qabul mezonlari:**
- [ ] Asoschi paneli va sotuvchi kabineti umumiy karkasda (`src/components/panel/*`): keng ekranda yon menyu, telefonda gorizontal menyu, sahifa yon tomonga siljimaydi.
- [ ] `/admin` va `/kabinet` da asosiy raqamlar, kunlik lidlar grafigi (Toshkent kuni bo'yicha) va voronka; holatlar rangli belgi bilan.
- [ ] Grafik `src/lib/orders/daily-stats.ts`: kabinetda `workspace_id` filtri majburiy; 10 000 qatordan oshsa yoki baza xatosida grafik o'rniga xabar chiqadi, qolgan raqamlar ishlaydi.
- [ ] Migratsiya va yangi npm paket yo'q; xaridor sahifalari o'zgarmagan (`.panel-theme` faqat panelda).

---

## 14. Ish jarayoni: Antigravity yozadi, Claude tekshiradi

1. Antigravity'ga modul promptini bering. U reja yozadi → siz tasdiqlaysiz → kod + testlar → `mvp/mN-nomi` branch → PR.
2. PR tavsifida qabul mezonlari jadvali bo'lsin.
3. Claude'ga yozing: "M2 PR tayyor: <havola>". Claude repo'ni o'qiydi, testlarni ishga tushiradi, kodni shu hujjat va AGENTS.md bilan solishtiradi va xulosa beradi: ✅ merge mumkin yoki ❌ tuzatish kerak (aniq fayl va qator bilan).
4. Xulosani Antigravity'ga bering → tuzatadi → qayta tekshiruv → siz merge qilasiz.
5. Pul bilan bog'liq modullar (M3, M5) uchun haqiqiy pul bilan ishlashdan oldin inson dasturchi tekshiruvi tavsiya etiladi.

**Javobgarlik:** kod va qarorlar egasi — asoschi. AI'lar xato qilishi mumkin; production'ga chiqarishdan oldin qabul mezonlarini o'zingiz bosib tekshiring.

---

## 15. Ochiq savollar (kim, qachongacha)

- [ ] Atmos: shartnoma, platforma modeli (bitta shartnoma + har sotuvchiga store_id?), komissiya — asoschi, M5 dan oldin.
- [ ] 5crm API hujjati va kaliti — asoschi, M8 dan oldin.
- [ ] Domen `sellera.uz` DNS va Vercel'ga ulash — M9 dan oldin.
- [ ] Telegram bot nomi (`@SelleraUzBot` band emasmi) — M4 dan oldin.
- [ ] 3 ta pilot sotuvchi va ularning mahsulot rasmlari/matnlari — M9 dan oldin.
- [ ] Sellera "elektron tijorat operatori" toifasiga kiradimi (885-son qaror, NAPP reyestri) — yurist, pilotdan oldin.

### M28.1 — Audit tuzatishlari

- [ ] Operator bekor qilgan buyurtmani xaridor COD bilan rasmiylashtirsa yoki to'lasa, `fulfillment_status` shu tranzaksiyada `cancelled → new` bo'ladi, `cancel_reason` tozalanadi, guruhga 🔄 javob boradi. Allaqachon `placed` bo'lib bekor qilingan buyurtmani takroriy COD so'rovi ochmaydi.
- [ ] Telegram va Atmos webhook'lari tanasi hajm bilan cheklanadi (`src/lib/webhooks/body.ts`): imzosiz Telegram so'rovi 4 KB, Atmos 16 KB, imzoli Telegram 256 KB. Oshsa `webhook_logs` ga faqat boshlanishi va hajmi yoziladi.
- [ ] `0022_m28_1_revive_cancelled.sql` va `smoke_m28_1.sql` CI'da o'tadi; `EXPECTED_SCHEMA_VERSION = 22`.

### M29 (PR-A) — Kabinetda "Ulanishlar" va manzil tahriri

- [ ] `/kabinet/ulanishlar`: sotuvchi Telegram guruhni (`/start <kod>`, sinov xabari, tasdiqli uzish), Meta Pixel + CAPI (valyuta/USD kursi, 60 daqiqalik Test event code, oxirgi 5 CAPI hodisa sanitizatsiyalangan xato bilan) va reklama UTM/FB havolalarini o'zi sozlaydi; CRM kartasi "Tez orada".
- [ ] `/kabinet/buyurtmalar/[number]` da `OrderAddressCard` orqali sotuvchi `placed` + `new/confirmed` buyurtma manzilini kiritadi/tahrirlaydi (`p_actor = 'seller:<email>'`, `STALE_ORDER` va `shipped` himoyasi).
- [ ] Sotuvchi `/admin` ga kirsa sessiyasiga tegmasdan `403` oladi (`/kabinet` va `/admin/login` havolalari bilan), `/kabinet` sessiyasi saqlanadi.
- [ ] Barcha seller action'lar `requireSeller()` orqali `workspace_id` ni faqat sessiyadan oladi; token HTML/prop/log/audit'ga tushmaydi; migratsiya va yangi paket yo'q.

### M29 (PR-B) — Istalgan CRM'ga webhook (`0023_m29_crm_webhook.sql`)

- [ ] Sotuvchi `/kabinet/ulanishlar` da HTTPS CRM webhook manzilini kiritadi, bir marta ko'rsatiladigan HMAC imzo sirini oladi (`Vault`), sinov xabari yuboradi (`crm.update` + `payload.kind='test'`) va uzadi (`status='disabled'`).
- [ ] `crm.upsert` (`order.created`), `crm.update` (`order.updated`) — tana yuborish paytidagi joriy holatdan, pul `money.ts` orqali satrda, sarlavhalar `X-Sellera-Event-Id`, `X-Sellera-Timestamp`, `X-Sellera-Signature: v1=...`.
- [ ] SSRF himoyasi (`node:net` `BlockList`, `0.0.0.0/8`, `192.0.0.0/24`, `198.18.0.0/15`, `240.0.0.0/4`, `64:ff9b::/96`, `2002::/16`, IPv4-mapped IPv6, `localhost`/nuqtali host rad, pinned-IP `node:https` `lookup` `all:true` hamda `servername` saqlanishi, redirect taqiqlangan, 5 s umumiy timeout, max 4 KB javob).
- [ ] Outbox worker CRM'ni Telegram/CAPI tugagach alohida claim qiladi (`min(15 s, 55 s - elapsed)`, `< 6 s` da skip, `countAttempt: false` keyinga qoldirishda, `crm.*` dead Sentry va `ops_alert` ga bormaydi).
- [ ] `0001`…`0023` + `smoke_m29.sql` o'tadi; `EXPECTED_SCHEMA_VERSION = 23`; yangi npm paket yo'q.

### M30 (PR-A) — Oson Pochta ulanishi (`0024_m30a_pochta_connect.sql`)

- [ ] Sotuvchi `/kabinet/ulanishlar` dagi 5-karta orqali `op_live_` API kalit va 1 dona mahsulot og'irligini (1–100 000 g) saqlaydi, webhook manzilini nusxalaydi va webhook sirini kiritadi (`auto_deliver` kabinetda ko'rinmaydi).
- [ ] `pochta.geo` outbox handler (`https://osonpochta.uz/api/v1` o'zgarmas, 6 s timeout, 1 MB javob chegarasi, `redirect: "manual"`) `/geo/regions` va `/geo/districts` ni yuklaydi, to'liqlik tekshiruvidan keyin `sync_pochta_districts` orqali sinxronlaydi (yo'qolgan tumanlar `active = false`) va `key_version` bo'yicha `apply_pochta_geo_result` bilan holatni yangilaydi.
- [ ] `POST /api/webhooks/osonpochta/[integrationId]`: 4 KB/16 KB `readWebhookBody`, `X-Oson-Signature` (`HMAC-SHA256`, 300 s replay, timing-safe, xom tana), `patch_integration_config` orqali atomik `last_webhook_at`; PR-A da buyurtmalarga tegmaydi.
- [ ] `src/lib/integrations/pochta-districts.ts`: apostrof/bo'shliq/registr farqsiz, faqat `active = true` va mos viloyat nomi bilan, `shahri` va `tumani` farqlanadi (`kind` dan yasalmaydi), noaniq/topilmagan → `null`; `/admin/health` da topilmagan tumanlar ro'yxati.
- [ ] `0001`…`0024` + `smoke_m30a.sql` o'tadi; `EXPECTED_SCHEMA_VERSION = 24`; `pochta_districts` va yangi RPC'lar `anon`/`authenticated` ga yopiq; yangi npm paket yo'q.

### M30 (PR-B) — Oson Pochta jo'natmalari va holat sinxroni (`0025_m30b_pochta_shipments.sql`)

- [ ] `public.pochta_shipments` jadvali (RLS, `anon`/`authenticated` yopiq, mijoz shaxsiy ma'lumotlarisiz, `unique (order_id) where state in ('creating','active')`, `unique (workspace_id, external_ref)`, `attempt_no`, `https://%` `tracking_url`) va `orders_guard_active_pochta_shipment` triggeri (`SHIPMENT_ACTIVE`).
- [ ] Telegram guruhda `📮 Pochtaga berish` / `📮 Qayta urinish` (`pochta:<uuid>`) va `↩️ Pochtadan bekor qilish` (`pcancel:<uuid>`) tugmalari (`SINOV` belgisi bilan sinov rejimida); Oson Pochta ulanmagan do'konda karta va klaviatura o'zgarmaydi.
- [ ] `pochta.create` (`GET ?external_ref` qidiruv → `POST /cabinet/shipments`, `Idempotency-Key: <id>:<attempt_no>`, 6 s byudjet / `< 3 s` da POST siz retry, `409 duplicate_external_ref` → 1 marta qidiruv → `ref_taken`), `pochta.cancel` (`reason: "Sotuvchi bekor qildi"`, `already_cancelled`/`not_cancellable`/`dead`), `pochta.sync` (webhook faqat signal + 6 soatlik zaxira `enqueue_stale_pochta_syncs(5)`, top-level `partial_at`, `404 remote_not_found`).
- [ ] `apply_fulfillment_action` ga faqat `'pochta:%'` actor sharti qo'shildi (`diff` 0014 bilan 1 qator); `apply_pochta_status` da `state` = posilka holati, `auto_deliver` default `false` (faqat `/admin/sellers/[slug]` da asoschi boshqaradi), `PRICE_MISMATCH` ichki blokda ushlanadi, `PAYMENT_IN_PROGRESS` rollback/retry.
- [ ] `/admin/orders/[number]` va `/kabinet/buyurtmalar/[number]` da `OrderPochtaCard`; asoschi uchun ikki bosqichli `"Pochtadan ajratish"` (`error_code = 'detached'`); `/admin/pilot` da `"Pochta orqali"` statistikasi.
- [ ] `0001`…`0025` + `smoke_m30b.sql` o'tadi; `EXPECTED_SCHEMA_VERSION = 25`; yangi npm paket yo'q.

### M32 (PR-A) — O'zi ro'yxatdan o'tish, 14 kunlik sinov, tariflar (`0026_m32a_signup_trial.sql`)

- [ ] `/royxatdan-otish`: forma → Telegram botda raqam (`request_contact`, faqat o'z kontakti) → parol → `/kabinet`. `platform_settings.signup_enabled` o'chiq bo'lsa yopiq.
- [ ] Bitta raqamga bitta sinov. Do'kon, egasi (`owner`) va 14 kunlik `pro` sinov bitta tranzaksiyada (`complete_seller_signup`).
- [ ] `workspace_can_sell`: muddat tugasa yoki bloklansa faqat yangi lid ochilmaydi (`SUBSCRIPTION_INACTIVE`), ochiq buyurtma oxirigacha ishlaydi. `access_until null` — muddatsiz.
- [ ] Faol sahifalar soni `plan_limits` bo'yicha bazada cheklanadi (`PLAN_LIMIT_FUNNELS`), parallel yoqishda ham.
- [ ] `webhook_logs` ga ro'yxatdan o'tishdagi telefon va kod yozilmaydi (8-qoidadan ongli istisno).

### M32 (PR-B) — Sotuvchi mahsulot sahifasini o'zi yaratadi

- [ ] `/kabinet/voronkalar/yangi` (nom, narx, yetkazish) → `/kabinet/voronkalar/[slug]` (paket, rasm, matn, rekvizit, yoqish) → `/korish`.
- [ ] Yozish mantiqi bitta: `src/lib/funnel/mutations.ts`, asoschi paneli ham shundan. `workspace_id` faqat sessiyadan, begona sahifa 404.
- [ ] Sahifa tepasidagi narx = eng kichik paket narxi. Sotuvchi `reviews[].verified` ni qo'ya olmaydi, rasm faqat o'z do'koni papkasidan.
- [ ] Yoqish sharti: rasm, sotuvchi rekvizitlari, Telegram guruh; tarif chegarasi va muddat bazada tekshiriladi.
- [ ] Yangi yoqilgan sahifa haqida ops guruhiga bitta xabar (`seller_page_live`).

### M33 — Mini CRM va ixtiyoriy Telegram (`0027_m33_mini_crm.sql`)

- [ ] `/kabinet/buyurtmalar`: bo'limlar (Yangi, Qayta aloqa, Tasdiqlangan, Yo'lda, Yakunlangan) soni bilan; ochiq sahifa 30 soniyada yangilanadi.
- [ ] `/kabinet/buyurtmalar/[number]`: Tasdiqlash, Bekor qilish (sabab bilan), Jo'natildi, Yetkazildi, Qaytdi, "Qo'ng'iroq qildim". Telegram tugmalari bilan bir xil RPC'lar; `workspace_id` faqat sessiyadan.
- [ ] Operator izohi (500 belgi) va qayta aloqa vaqti (`set_order_followup`). Izoh matni hodisa, audit va Telegram'ga yozilmaydi, mijoz o'chirilganda o'chadi.
- [ ] Telegram guruh ixtiyoriy: usiz ham sahifa yoqiladi, xabar `no_chat` bilan yopiladi va lid "yo'qolgan" sanalmaydi. Guruh keyin ulansa, oxirgi 24 soatdagi ochiq lidlar (ko'pi bilan 20 ta) guruhga boradi. M15 dagi "24 soat kutish" va M32 dagi "yoqish uchun guruh shart" o'rnini bosadi.
- [ ] `apply_fulfillment_action` ga faqat `seller:%` actor sharti qo'shildi (`diff` 0025 bilan 1 shart).

### M34 — Forma lidlari (`0028_m34_form_leads.sql`)

- [ ] `/kabinet/ulanishlar` → "Forma lidlari": sahifa tanlanadi, maxfiy manzil bir marta ko'rinadi (bazada faqat sha256).
- [ ] `POST /api/webhooks/leads/<id>/<kalit>`: Facebook `field_data`, tekis/ichma-ich JSON va form-urlencoded. Takror lid ikkinchi buyurtma ochmaydi.
- [ ] Buyurtma `create_lead_order` orqali, sahifaning asosiy paketi narxida, `orders.source = 'form'`. "Tashlab ketilgan" bo'lmaydi, CAPI Lead yuborilmaydi (Meta o'zi sanagan).
- [ ] Ochilmagan lid (raqam xato, sahifa yoqilmagan, muddat tugagan) `form_leads` da 30 kun turadi va kabinetda ko'rinadi.
- [ ] `webhook_logs` ga faqat maydon nomlari yoziladi, qiymatlar yo'q (8-qoidadan ongli istisno).
- [ ] "Facebook bilan ulash" (to'g'ridan-to'g'ri) keyingi modul: Meta ilovasi kerak. U ham `ingest_form_lead` dan foydalanadi.

### M36 — GAPI ovozli agenti (`0030_m36_gapi_agent.sql`, oldingi M31)

- [ ] `public.agent_calls` jadvali (RLS, `anon`/`authenticated` yopiq, `unique (order_id, kind, attempt)`, `unique (order_id) where state in ('queued','dialing')`, `gapi_call_id`/`room` unique, `orders_scrub_agent_calls_on_erase` triggeri) va `customers.agent_opt_out`.
- [ ] `integrations.provider` ga `'gapi'`, `outbox.topic` ga `'agent.setup'`, `'agent.call'`, `'agent.sync'` qo'shildi.
- [ ] Agent narxni o'zgartirmaydi. Holatni faqat `new → confirmed` qiladi, faqat xaridor rozi bo'lsa (asoschi qarori, 2026-12-24).
- [ ] Navbatga tushirish (`enqueue_due_agent_calls`): 09:00–20:00 Toshkent, `pg_advisory_xact_lock`, kunlik chegara va bir telefonga 24 soatda 1 marta har qator oldidan qayta tekshiriladi. `abandoned` (`lead_captured`/`payment_started`) va `placed + cod` kiradi; to'langan buyurtmalar kirmaydi.
- [ ] `agent.call` (`Idempotency-Key: <agent_calls.id>`, `dialing` retry'da shart/vaqt buzilsa `failed + unknown_dial`, `429` da `queued` ga qaytarish), `agent.sync` (`active` → `done` + 30 s keyingi sync, 30 daqiqa `sync_timeout`), `agent.setup` (aniq `model: "operator"`, `speech`, `hesitations`, `interruptions`, `patience`, `silence_seconds`; >1 raqamda `line_selection_required`, `registration` filtrsiz ko'rsatiladi).
- [ ] Outbox worker: `agent.*` alohida `runIsolatedOutboxSlice` (`maxSliceMs = 8 000`), pochtadan keyin, CRM dan oldin.
- [ ] `POST /api/webhooks/gapi/[integrationId]`: `verifyBearerSecret`, `webhook_logs` da `address`, `note`, `callback_time` faqat uzunligi bilan (401 da ham tozalangan), `Authorization` va notanish argumentlar yozilmaydi.
- [ ] Telegram kartasida tugmalar o'zgarmaydi, `decision` `state` dan ustun, yakuniy buyurtmalarda agent qatori chiqmaydi.
- [ ] `/admin/sellers/[slug]` da `SellerGapiCard` (390 px gorizontal scroll'siz), `/admin/orders/[number]` va `/kabinet/buyurtmalar/[number]` da `OrderAgentCard` (faqat ko'rish). Sinov qo'ng'irog'i istalgan vaqtda ketadi; avtomatik kalitlar faqat `last_test_ok_at` va mos `AGENT_VERSION` bilan yoqiladi.
- [ ] `0001`…`0030` + `smoke_m36.sql`, `smoke_m36b.sql` (`dblink` parallel testlar bilan) o'tadi; `EXPECTED_SCHEMA_VERSION = 30`; yangi npm paket yo'q.
- [ ] Kech kelgan javob navbatdagi 2-urinishni bekor qiladi. 2-urinish kutilayotganda karta vaqtini aytadi.
- [ ] `agent.setup` butun qatorga 6 s; ro'yxat o'qilmasa `POST` yo'q; `PUT` 404 da agent qayta yaratiladi.
- [ ] Sinov qo'ng'irog'i 15 daqiqada eskiradi va faqat o'z kaliti (`key_version`) uchun hisoblanadi.
- [ ] Forma lidiga ham qo'ng'iroq (`kind = 'form'`). Sotuvchi "Qo'ng'iroq qildim" bossa yoki qayta aloqa vaqtini qo'ysa, agent aralashmaydi.
- [ ] `/kabinet/ulanishlar`: "Mijozga kim qo'ng'iroq qiladi" (o'zim / AI agent). Mijoz rozi bo'lsa, qo'ng'iroq tugagach agent buyurtmani tasdiqlaydi (`agent_confirm_order` → `apply_telegram_action`), bo'sh manzilni to'ldiradi; jo'natishni sotuvchi bosadi. Agent Pro va Agency tarifida (`workspace_can_use_agent`).
- [ ] Suhbat matni buyurtma sahifasida (`agent.transcript`, `save_agent_transcript`), mijoz o'chirilsa o'chadi.

### M37 — Operator akkauntlari (`0031_m37_operators.sql`)

- [ ] `/kabinet/sozlamalar` → "Operatorlar": egasi email yozadi, vaqtinchalik parol bir marta ko'rinadi, operator birinchi kirishda almashtiradi.
- [ ] Operator faqat "Buyurtmalar" va parolga kiradi. `requireSeller()` standart holda operatorga yopiq, ochiq joylar `allowOperator: true` bilan belgilanadi va testda sanab qo'yilgan.
- [ ] Soni tarif bo'yicha (`plan_limits.max_operators`: 1/3/10), bazada trigger bilan. Egasi hisobga kirmaydi.
- [ ] Egasi faqat o'z do'konidagi operatorni o'chira oladi yoki parolini yangilay oladi; o'chirilgan operator keyingi so'rovda chiqib ketadi.
- [ ] Kim nima qilgani `order_events.actor` va auditda `seller:<email>` bilan ko'rinadi.

### M38 — Kabinet dizayni va matnlari (migratsiyasiz)

- [ ] Telefonda menyu ekran pastida (5 ta band), yon tomonga siljimaydi. "Ulanishlar" telefonda "Sozlamalar" ichidan ochiladi.
- [ ] Bitta buyurtmada bitta holat, u keyingi ishni aytadi (`src/lib/orders/next-step.ts`). Qatorning o'zi bosiladi.
- [ ] Buyurtma sahifasida bitta asosiy tugma. "Asosiy" bugun qilinadigan ishlar sonidan boshlanadi.
- [ ] Matn: qisqa gap, fe'l bilan, texnik so'zsiz ("slug", "fulfillment", "voronka" kabinetda yo'q).

### M39 — Tartib (migratsiyasiz)

- [ ] `/kabinet/ulanishlar`: har ulanish yig'ilgan qator (nomi, foydasi, holati), bosilsa ochiladi. Xato holatda o'zi ochiq turadi.
- [ ] Tugma, maydon va yashil rang hamma sahifada bir xil (`ui/button`, `ui/input`, `.panel-theme`, `--color-brand`).
- [ ] Reklama hisoboti telefonda ro'yxat, kompyuterda jadval.
- [ ] Buyurtma tarixi sahifa oxirida. Sahifa tahririda ixtiyoriy bo'limlar yig'ilgan; ichida to'ldirilmagan maydon qolsa o'zi ochiladi.
- [ ] Xaridor sahifasida chegirma va paket soni bir marta yoziladi.

### M41 — Yangi sotuvchiga yordam (migratsiyasiz)

- [ ] "Sotishni boshlash" ro'yxati sahifa yoqilib, birinchi buyurtma tushguncha turadi; sinov buyurtmasi havolasi bor.
- [ ] Yangi sahifada rekvizitlar oxirgi to'liq sahifadan olinadi, birinchi sahifada ro'yxatdan o'tgan telefon va email yoziladi.
- [ ] Narx yozilayotganda xaridor ko'radigan ko'rinishi chiqadi. Sahifa yoqilgach keyingi ikki ish ko'rsatiladi.

### M42 — Parolni o'zi tiklash (`0032_m42_password_reset.sql`)

- [ ] `/kabinet/parolni-tiklash`: email → bot → 6 xonali kod → yangi parol. Akkaunt bor-yo'qligi saytda aytilmaydi.
- [ ] Kod faqat ro'yxatdan o'tishda tasdiqlangan Telegram akkauntiga (`workspaces.owner_telegram_id`) boradi va faqat so'rov yuborilgan brauzerda ishlaydi; 15 daqiqa, 5 urinish, bir marta.
- [ ] Bazada kod va tokenlarning faqat xeshi; `webhook_logs` da kod yo'q. Tiklangach boshqa qurilmalar chiqib ketadi.
- [ ] Operator parolini egasi yangilaydi; Telegram'i bog'lanmagan eski do'konlarda asoschi (`/admin/sellers/[slug]`).

### M43 — Xaridor sahifasi va checkout (migratsiyasiz)

- [ ] Bitta to'lov usuli bo'lsa checkout "Qayerga yetkazamiz?" bilan boshlanadi: avval manzil. Bir nechta bo'lsa avval usul tanlanadi.
- [ ] Ulanmagan to'lov usuli xaridorga ko'rsatilmaydi ("Tez orada" yo'q).
- [ ] Natija sahifasi keyin nima bo'lishini 3 qadamda aytadi.
- [ ] Asosiy matn 14 px dan kichik emas.

### M44 — Bosh sahifa (migratsiyasiz)

- [ ] Faqat ishlaydigan imkoniyatlar aytiladi (AI agent, Oson Pochta va onlayn to'lov va'da qilinmaydi).
- [ ] Ro'yxatdan o'tish ochiq yoki yopiqligiga qarab matn va tugma mos o'zgaradi.
- [ ] Kabinet ko'rinishidagi namuna haqiqiy mijoz ma'lumotisiz.
