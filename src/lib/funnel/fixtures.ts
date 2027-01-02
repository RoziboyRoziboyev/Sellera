import { randomBytes, randomUUID } from "node:crypto";
import { AppError } from "@/lib/errors";
import type { LandingFunnelData } from "@/lib/funnel/queries";
import { paymentSettingsSchema, type PaymentSettings } from "@/lib/funnel/schema";
import { parseDbTiyin } from "@/lib/money";
import type { OrderByTokenData } from "@/lib/orders/by-token";
import type {
  FulfillmentStatus,
  OrderStage,
  PaymentStatus,
} from "@/lib/orders/transitions";
import type { PaymentMethod } from "@/lib/orders/pricing";
import {
  renderOrderMessage,
  type TelegramInlineKeyboardMarkup,
} from "@/lib/telegram/render";

export const E2E_FIXTURE_FUNNEL_ID = "11111111-1111-4111-8111-111111111111";
export const E2E_FIXTURE_ATMOS_FUNNEL_ID = "11111111-1111-4111-8111-111111111112";
export const E2E_FIXTURE_USD_FUNNEL_ID = "11111111-1111-4111-8111-111111111113";
export const E2E_FIXTURE_TURNSTILE_FUNNEL_ID = "11111111-1111-4111-8111-111111111114";
export const E2E_FIXTURE_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
export const E2E_FIXTURE_PRODUCT_ID = "33333333-3333-4333-8333-333333333333";

/**
 * E2E fixture'lar faqat test/development muhitida faollashadi.
 * Production da (NODE_ENV=production yoki VERCEL_ENV=production) hech qachon ishlamaydi.
 */
export function isE2EFixturesEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    env.SELLERA_E2E_FIXTURES === "1" &&
    env.NODE_ENV !== "production" &&
    env.VERCEL_ENV !== "production"
  );
}

const TEST_PAYMENT_SETTINGS: PaymentSettings = paymentSettingsSchema.parse({
  methods: ["atmos", "cod"],
  prepay: { enabled: true, type: "fixed", value: 5000000 },
  online_incentive: { type: "percent", value: 10 },
});

const TEST_FUNNEL: LandingFunnelData = {
  id: E2E_FIXTURE_FUNNEL_ID,
  workspaceId: E2E_FIXTURE_WORKSPACE_ID,
  productId: E2E_FIXTURE_PRODUCT_ID,
  slug: "test",
  locale: "uz",
  priceTiyin: "19900000",
  oldPriceTiyin: "35000000",
  deliveryFeeTiyin: "0",
  workspace: {
    id: E2E_FIXTURE_WORKSPACE_ID,
    name: "Test do'kon",
    slug: "test",
    metaPixelId: "123456789012345",
    metaCurrency: { currency: "UZS" },
  },
  product: {
    id: E2E_FIXTURE_PRODUCT_ID,
    name: "Test mahsulot",
    stockQty: 14,
  },
  content: {
    shopName: "Test do'kon",
    headline: "Ultra Watch 9 — qo'ng'iroq, puls va 7 kunlik batareya",
    subheadline: "Butun O'zbekiston bo'ylab tezkor yetkazish",
    images: ["/demo-watch.svg"],
    videoUrl: null,
    countdown: {
      enabled: true,
      endsAt: "2027-12-31T23:59:00+05:00",
    },
    stockBadge: {
      enabled: true,
    },
    benefits: [
      {
        title: "Ko'rib to'lash",
        text: "Kuryerdan olib, tekshirib to'laysiz",
      },
      {
        title: "Tezkor yetkazish",
        text: "Toshkent 1 kun, viloyatlar 1–3 kun",
      },
    ],
    reviews: [
      {
        name: "Dilshod",
        text: "Juda sifatli mahsulot, ertasi kuniyoq yetkazib berishdi.",
        image: null,
        verified: false,
        rating: 5,
      },
    ],
    faq: [
      {
        q: "Yetkazish qancha vaqt?",
        a: "Toshkent 1 kun, viloyatlar 1–3 kun.",
      },
    ],
    ctaText: "Buyurtma berish",
    deliveryInfo: "Toshkent bo'ylab bepul, viloyatlarga 25 000 so'm",
    privacyUrl: "/maxfiylik",
    seller: {
      legalName: "YaTT Test Sotuvchi",
      phone: "998901112233",
      address: "Toshkent shahri, Test ko'chasi, 1-uy",
      email: "test@example.uz",
      returnPolicy: "Nuqsonli mahsulot almashtiriladi.\nYetkazish xarajatini sotuvchi to'laydi.",
    },
  },
  offers: [
    {
      id: "44444444-4444-4444-8444-444444444401",
      title: "1 dona",
      quantity: 1,
      priceTiyin: "19900000",
      badge: null,
      isDefault: false,
      sort: 1,
    },
    {
      id: "44444444-4444-4444-8444-444444444402",
      title: "2 dona",
      quantity: 2,
      priceTiyin: "34900000",
      badge: "Tejamkor",
      isDefault: false,
      sort: 2,
    },
    {
      id: "44444444-4444-4444-8444-444444444403",
      title: "2 + 1 sovg'a",
      quantity: 3,
      priceTiyin: "39800000",
      badge: "Eng mashhur",
      isDefault: true,
      sort: 3,
    },
  ],
};

export function getE2EFixtureFunnel(slug: string): LandingFunnelData | null {
  if (!isE2EFixturesEnabled()) {
    return null;
  }

  if (slug === "test") {
    return TEST_FUNNEL;
  }
  if (slug === "test-atmos") {
    return {
      ...TEST_FUNNEL,
      id: E2E_FIXTURE_ATMOS_FUNNEL_ID,
      slug: "test-atmos",
    };
  }
  if (slug === "test-usd") {
    return {
      ...TEST_FUNNEL,
      id: E2E_FIXTURE_USD_FUNNEL_ID,
      slug: "test-usd",
      workspace: {
        ...TEST_FUNNEL.workspace,
        metaCurrency: { currency: "USD", usdRateUzs: 12500 },
      },
    };
  }
  if (slug === "test-turnstile") {
    return {
      ...TEST_FUNNEL,
      id: E2E_FIXTURE_TURNSTILE_FUNNEL_ID,
      slug: "test-turnstile",
      e2eTurnstileSiteKey: "e2e-test-turnstile-sitekey",
    };
  }
  return null;
}

interface FixtureOrderRecord {
  orderId: string;
  orderToken: string;
  orderNumber: number;
  funnelId: string;
  funnelSlug: string;
  offerId: string;
  customerName: string;
  customerPhone: string;
  stage: OrderStage;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  paymentMethod: PaymentMethod | null;
  subtotalTiyin: bigint;
  discountTiyin: bigint;
  deliveryFeeTiyin: bigint;
  leadDeliveryFeeTiyin: bigint;
  quantity: number;
  totalTiyin: bigint;
  prepayTiyin: bigint;
  paidTiyin: bigint;
  region: string | null;
  district: string | null;
  address: string | null;
  customerComment: string | null;
  telegramMessageId: number | null;
  paymentStartedAtMs?: number | null;
  paidAt?: string | null;
  createdAtMs: number;
}

export interface FixtureTelegramCall {
  method: "sendMessage" | "editMessageText";
  orderId: string;
  orderToken: string;
  orderNumber: number;
  messageId: number;
  text: string;
  replyMarkup: TelegramInlineKeyboardMarkup;
}

export interface FixturePaymentRecord {
  paymentId: string;
  accountNo: number;
  orderId: string;
  orderToken: string;
  kind: "full" | "prepay";
  amountTiyin: bigint;
  state: "pending" | "paid" | "failed" | "cancelled";
  providerTxnId: string;
  redirectUrl: string;
}

interface FixtureStore {
  byIdempotency: Map<string, FixtureOrderRecord>;
  byPhone: Map<string, FixtureOrderRecord>;
  byToken: Map<string, FixtureOrderRecord>;
  byId: Map<string, FixtureOrderRecord>;
  paymentsByAccountNo: Map<number, FixturePaymentRecord>;
  atmosConnected: boolean;
  paymentSeq: number;
  telegramCalls: FixtureTelegramCall[];
  telegramMsgSeq: number;
  seq: number;
}

const globalForFixtures = globalThis as typeof globalThis & {
  __selleraE2EFixtures?: FixtureStore;
};

function getFixtureStore(): FixtureStore {
  if (!globalForFixtures.__selleraE2EFixtures) {
    globalForFixtures.__selleraE2EFixtures = {
      byIdempotency: new Map<string, FixtureOrderRecord>(),
      byPhone: new Map<string, FixtureOrderRecord>(),
      byToken: new Map<string, FixtureOrderRecord>(),
      byId: new Map<string, FixtureOrderRecord>(),
      paymentsByAccountNo: new Map<number, FixturePaymentRecord>(),
      atmosConnected: false,
      paymentSeq: 1,
      telegramCalls: [],
      telegramMsgSeq: 5001,
      seq: 1001,
    };
  }
  return globalForFixtures.__selleraE2EFixtures;
}

export function resetE2EFixtureOrders(): void {
  const store = getFixtureStore();
  store.byIdempotency.clear();
  store.byPhone.clear();
  store.byToken.clear();
  store.byId.clear();
  store.telegramCalls = [];
  store.telegramMsgSeq = 5001;
  store.seq = 1001;
}

export function createE2EFixtureLeadOrder(input: {
  funnelId: string;
  offerId: string;
  idempotencyKey: string;
  name?: string;
  phone: string;
}): { orderToken: string; orderNumber: number; eventId: string } {
  if (!isE2EFixturesEnabled()) {
    throw new AppError("INTERNAL", "E2E fixture rejimi o'chirilgan");
  }
  if (
    input.funnelId !== E2E_FIXTURE_FUNNEL_ID &&
    input.funnelId !== E2E_FIXTURE_ATMOS_FUNNEL_ID &&
    input.funnelId !== E2E_FIXTURE_USD_FUNNEL_ID &&
    input.funnelId !== E2E_FIXTURE_TURNSTILE_FUNNEL_ID
  ) {
    throw new AppError("FUNNEL_INACTIVE", "Voronka topilmadi");
  }
  const funnelSlug =
    input.funnelId === E2E_FIXTURE_ATMOS_FUNNEL_ID
      ? "test-atmos"
      : input.funnelId === E2E_FIXTURE_USD_FUNNEL_ID
        ? "test-usd"
        : input.funnelId === E2E_FIXTURE_TURNSTILE_FUNNEL_ID
          ? "test-turnstile"
          : "test";
  const offer = TEST_FUNNEL.offers.find((o) => o.id === input.offerId);
  if (!offer) {
    throw new AppError("INVALID_OFFER", "Tanlangan paket topilmadi");
  }

  const store = getFixtureStore();
  const idemExisting = store.byIdempotency.get(input.idempotencyKey);
  if (idemExisting) {
    return {
      orderToken: idemExisting.orderToken,
      orderNumber: idemExisting.orderNumber,
      eventId: `${idemExisting.orderId}:Lead`,
    };
  }

  const now = Date.now();
  const phoneExisting = store.byPhone.get(input.phone);
  if (
    phoneExisting &&
    phoneExisting.funnelId === input.funnelId &&
    phoneExisting.stage !== "placed" &&
    now - phoneExisting.createdAtMs < 30 * 60 * 1000
  ) {
    // 0033 bilan bir xil: orqaga qaytib boshqa paket tanlansa, buyurtma yangi paketga o'tadi
    if (phoneExisting.offerId !== offer.id && phoneExisting.stage !== "payment_started") {
      phoneExisting.offerId = offer.id;
      phoneExisting.quantity = offer.quantity;
      phoneExisting.subtotalTiyin = parseDbTiyin(offer.priceTiyin);
    }
    return {
      orderToken: phoneExisting.orderToken,
      orderNumber: phoneExisting.orderNumber,
      eventId: `${phoneExisting.orderId}:Lead`,
    };
  }

  const subtotal = parseDbTiyin(offer.priceTiyin);
  const delivery = parseDbTiyin(TEST_FUNNEL.deliveryFeeTiyin);

  const record: FixtureOrderRecord = {
    orderId: randomUUID(),
    orderToken: randomBytes(32).toString("base64url"),
    orderNumber: store.seq++,
    funnelId: input.funnelId,
    funnelSlug,
    offerId: offer.id,
    customerName: input.name ?? "Xaridor",
    customerPhone: input.phone,
    stage: "lead_captured",
    paymentStatus: "unpaid",
    fulfillmentStatus: "new",
    paymentMethod: null,
    subtotalTiyin: subtotal,
    discountTiyin: 0n,
    deliveryFeeTiyin: delivery,
    leadDeliveryFeeTiyin: delivery,
    quantity: offer.quantity,
    totalTiyin: subtotal + delivery,
    prepayTiyin: 0n,
    paidTiyin: 0n,
    region: null,
    district: null,
    address: null,
    customerComment: null,
    telegramMessageId: null,
    createdAtMs: now,
  };
  store.byIdempotency.set(input.idempotencyKey, record);
  store.byPhone.set(input.phone, record);
  store.byToken.set(record.orderToken, record);
  store.byId.set(record.orderId, record);

  return {
    orderToken: record.orderToken,
    orderNumber: record.orderNumber,
    eventId: `${record.orderId}:Lead`,
  };
}

export function getE2EFixtureOrderByToken(
  token: string,
  expectedSlug?: string,
): OrderByTokenData | null {
  if (!isE2EFixturesEnabled()) {
    return null;
  }
  const record = getFixtureStore().byToken.get(token);
  if (!record) return null;
  if (expectedSlug && expectedSlug !== record.funnelSlug) return null;

  const offer =
    TEST_FUNNEL.offers.find((o) => o.id === record.offerId) ??
    TEST_FUNNEL.offers[0]!;

  return {
    id: record.orderId,
    workspaceId: TEST_FUNNEL.workspaceId,
    number: record.orderNumber,
    publicToken: record.orderToken,
    stage: record.stage,
    paymentStatus: record.paymentStatus,
    fulfillmentStatus: record.fulfillmentStatus,
    paymentMethod: record.paymentMethod,
    quantity: offer.quantity,
    subtotalTiyin: record.subtotalTiyin,
    discountTiyin: record.discountTiyin,
    deliveryFeeTiyin: record.deliveryFeeTiyin,
    totalTiyin: record.totalTiyin,
    prepayTiyin: record.prepayTiyin,
    paidTiyin: record.paidTiyin,
    paidAt: record.paidAt ?? null,
    frozen: {
      subtotalTiyin: record.subtotalTiyin,
      quantity: record.quantity,
      deliveryFeeTiyin: record.leadDeliveryFeeTiyin,
    },
    customerName: record.customerName,
    customerPhone: record.customerPhone,
    region: record.region,
    district: record.district,
    address: record.address,
    workspace: {
      id: TEST_FUNNEL.workspace.id,
      name: TEST_FUNNEL.workspace.name,
      metaPixelId: TEST_FUNNEL.workspace.metaPixelId,
      metaCurrency:
        record.funnelSlug === "test-usd"
          ? { currency: "USD", usdRateUzs: 12500 }
          : TEST_FUNNEL.workspace.metaCurrency,
    },
    funnel: {
      id: record.funnelId,
      slug: record.funnelSlug,
      locale: "uz",
      shopName: TEST_FUNNEL.content.shopName,
      privacyUrl: TEST_FUNNEL.content.privacyUrl,
      deliveryFeeTiyin: parseDbTiyin(TEST_FUNNEL.deliveryFeeTiyin),
      paymentSettings: TEST_PAYMENT_SETTINGS,
    },
    product: {
      id: TEST_FUNNEL.product.id,
      name: TEST_FUNNEL.product.name,
      mxikCode: "12345678001000000",
    },
    offer: {
      id: offer.id,
      title: offer.title,
      quantity: offer.quantity,
      priceTiyin: parseDbTiyin(offer.priceTiyin),
    },
    isFixture: true,
  };
}

export function markE2EFixtureCheckoutOpened(token: string): void {
  if (!isE2EFixturesEnabled()) return;
  const record = getFixtureStore().byToken.get(token);
  if (!record) return;
  if (
    record.stage === "lead_captured" ||
    record.stage === "abandoned" ||
    record.stage === "payment_started"
  ) {
    record.stage = "checkout_opened";
  }
}

export function placeE2EFixtureCodOrder(
  token: string,
  input: {
    region: string;
    district: string;
    address: string | null;
    comment: string | null;
    discountTiyin: bigint;
    deliveryFeeTiyin: bigint;
    totalTiyin: bigint;
  },
): void {
  if (!isE2EFixturesEnabled()) return;
  const record = getFixtureStore().byToken.get(token);
  if (!record) throw new AppError("NOT_FOUND", "Buyurtma topilmadi");
  record.stage = "placed";
  record.paymentMethod = "cod";
  record.region = input.region;
  record.district = input.district;
  record.address = input.address;
  record.customerComment = input.comment;
  record.discountTiyin = input.discountTiyin;
  record.deliveryFeeTiyin = input.deliveryFeeTiyin;
  record.totalTiyin = input.totalTiyin;
  record.prepayTiyin = 0n;
}

export function processE2EFixtureTelegramFastPath(
  orderIdOrToken: string,
): boolean {
  if (!isE2EFixturesEnabled()) return false;
  const store = getFixtureStore();
  const record =
    store.byId.get(orderIdOrToken) ?? store.byToken.get(orderIdOrToken);
  if (!record) return false;

  const offer = TEST_FUNNEL.offers.find((o) => o.id === record.offerId);
  const rendered = renderOrderMessage({
    orderId: record.orderId,
    orderNumber: record.orderNumber,
    stage: record.stage,
    paymentStatus: record.paymentStatus,
    fulfillmentStatus: record.fulfillmentStatus,
    statusVersion: 0,
    paymentMethod: record.paymentMethod,
    customerName: record.customerName,
    customerPhone: record.customerPhone,
    productTitle: TEST_FUNNEL.product.name,
    offerTitle: offer?.title ?? null,
    totalTiyin: record.totalTiyin,
    paidTiyin: record.paidTiyin,
    prepayTiyin: record.prepayTiyin,
    discountTiyin: record.discountTiyin,
    region: record.region,
    district: record.district,
    address: record.address,
    customerComment: record.customerComment,
    createdAt: new Date(record.createdAtMs).toISOString(),
  });

  if (record.telegramMessageId == null) {
    const messageId = store.telegramMsgSeq++;
    record.telegramMessageId = messageId;
    store.telegramCalls.push({
      method: "sendMessage",
      orderId: record.orderId,
      orderToken: record.orderToken,
      orderNumber: record.orderNumber,
      messageId,
      text: rendered.text,
      replyMarkup: rendered.replyMarkup,
    });
  } else {
    store.telegramCalls.push({
      method: "editMessageText",
      orderId: record.orderId,
      orderToken: record.orderToken,
      orderNumber: record.orderNumber,
      messageId: record.telegramMessageId,
      text: rendered.text,
      replyMarkup: rendered.replyMarkup,
    });
  }
  return true;
}

export function getE2EFixtureTelegramCalls(
  orderToken?: string,
): FixtureTelegramCall[] {
  if (!isE2EFixturesEnabled()) return [];
  const calls = getFixtureStore().telegramCalls;
  return orderToken
    ? calls.filter((c) => c.orderToken === orderToken)
    : [...calls];
}

export function isE2EFixtureAtmosConnected(funnelSlug?: string): boolean {
  if (!isE2EFixturesEnabled()) return false;
  if (funnelSlug === "test-atmos") return true;
  return getFixtureStore().atmosConnected;
}

export function setE2EFixtureAtmosConnected(enabled: boolean): void {
  if (!isE2EFixturesEnabled()) return;
  getFixtureStore().atmosConnected = enabled;
}

export function startE2EFixtureAtmosPayment(
  token: string,
  input: {
    kind: "full" | "prepay";
    amountTiyin: bigint;
    discountTiyin: bigint;
    deliveryFeeTiyin: bigint;
    totalTiyin: bigint;
    prepayTiyin: bigint;
    region?: string | null;
    district?: string | null;
    address?: string | null;
    comment?: string | null;
    returnUrl: string;
  },
): FixturePaymentRecord {
  if (!isE2EFixturesEnabled()) {
    throw new AppError("INTERNAL", "E2E fixture rejimi o'chirilgan");
  }
  const store = getFixtureStore();
  const record = store.byToken.get(token);
  if (!record) throw new AppError("NOT_FOUND", "Buyurtma topilmadi");

  for (const pay of store.paymentsByAccountNo.values()) {
    if (
      pay.orderId === record.orderId &&
      pay.kind === input.kind &&
      pay.amountTiyin === input.amountTiyin &&
      pay.state === "pending"
    ) {
      return pay;
    }
  }

  record.paymentMethod = input.kind === "full" ? "atmos_full" : "atmos_prepay";
  record.discountTiyin = input.discountTiyin;
  record.deliveryFeeTiyin = input.deliveryFeeTiyin;
  record.totalTiyin = input.totalTiyin;
  record.prepayTiyin = input.prepayTiyin;
  if (input.region) record.region = input.region;
  if (input.district) record.district = input.district;
  if (input.address) record.address = input.address;
  if (input.comment) record.customerComment = input.comment;
  record.stage = "payment_started";
  record.paymentStartedAtMs = Date.now();

  const accountNo = store.paymentSeq++;
  const providerTxnId = String(700000 + accountNo);
  const redirectUrl = `${input.returnUrl}${input.returnUrl.includes("?") ? "&" : "?"}mock_atmos=1&invoice=${accountNo}&txn=${providerTxnId}`;
  const payment: FixturePaymentRecord = {
    paymentId: randomUUID(),
    accountNo,
    orderId: record.orderId,
    orderToken: record.orderToken,
    kind: input.kind,
    amountTiyin: input.amountTiyin,
    state: "pending",
    providerTxnId,
    redirectUrl,
  };
  store.paymentsByAccountNo.set(accountNo, payment);
  return payment;
}

export function applyE2EFixtureAtmosCallback(input: {
  invoice: number;
  transactionId: string;
  amountTiyin: bigint;
}): { ok: boolean; message: string; orderToken?: string } {
  if (!isE2EFixturesEnabled()) {
    return { ok: false, message: "E2E fixture rejimi o'chirilgan" };
  }
  const store = getFixtureStore();
  const pay = store.paymentsByAccountNo.get(input.invoice);
  if (!pay) return { ok: false, message: "To'lov topilmadi" };
  if (pay.providerTxnId !== input.transactionId) {
    return { ok: false, message: "Tranzaksiya ID mos emas" };
  }
  if (pay.state === "paid") {
    return { ok: true, message: "muvaffaqiyatli", orderToken: pay.orderToken };
  }
  if (pay.amountTiyin !== input.amountTiyin) {
    return { ok: false, message: "To'lov summasi mos emas" };
  }
  const order = store.byToken.get(pay.orderToken);
  if (!order) return { ok: false, message: "Buyurtma topilmadi" };

  pay.state = "paid";
  order.paidTiyin += input.amountTiyin;
  order.paymentStatus =
    order.paidTiyin >= order.totalTiyin ? "paid" : "partially_paid";
  order.paidAt = new Date().toISOString();
  order.stage = "placed";
  return { ok: true, message: "muvaffaqiyatli", orderToken: order.orderToken };
}

export function shiftE2EFixtureOrderTime(
  token: string,
  shiftSeconds: number,
): boolean {
  if (!isE2EFixturesEnabled()) return false;
  const record = getFixtureStore().byToken.get(token);
  if (!record) return false;
  const delta = shiftSeconds * 1000;
  record.createdAtMs -= delta;
  if (record.paymentStartedAtMs != null) {
    record.paymentStartedAtMs -= delta;
  }
  return true;
}

export function abandonE2EFixtureOrders(
  nowMs: number,
  limit = 100,
): Array<{ order_id: string; workspace_id: string; from_stage: string }> {
  if (!isE2EFixturesEnabled()) return [];
  const store = getFixtureStore();
  const abandoned: Array<{
    order_id: string;
    workspace_id: string;
    from_stage: string;
  }> = [];

  for (const record of store.byId.values()) {
    if (abandoned.length >= limit) break;
    if (record.paymentStatus !== "unpaid") continue;
    const isLeadStale =
      (record.stage === "lead_captured" ||
        record.stage === "checkout_opened") &&
      nowMs - record.createdAtMs > 180_000;
    const isPayStale =
      record.stage === "payment_started" &&
      record.paymentStartedAtMs != null &&
      nowMs - record.paymentStartedAtMs > 900_000;

    if (isLeadStale || isPayStale) {
      const fromStage = record.stage;
      record.stage = "abandoned";
      abandoned.push({
        order_id: record.orderId,
        workspace_id: TEST_FUNNEL.workspaceId,
        from_stage: fromStage,
      });
    }
  }
  return abandoned;
}
