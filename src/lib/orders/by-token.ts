import { adminDb } from "@/lib/db/admin";
import { AppError } from "@/lib/errors";
import {
  getE2EFixtureOrderByToken,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import { parseFunnelContent, type PaymentSettings } from "@/lib/funnel/schema";
import { t } from "@/lib/i18n";
import { parseMetaPixelCurrency } from "@/lib/integrations/meta-capi";
import type { MetaPixelCurrency } from "@/lib/integrations/meta-currency";
import { parseDbTiyin, type Tiyin } from "@/lib/money";
import { parsePaymentSettings, type PaymentMethod } from "@/lib/orders/pricing";
import { ERASED_CUSTOMER_NAME, isErasedPhone } from "@/lib/phone";
import type {
  FulfillmentStatus,
  OrderStage,
  PaymentStatus,
} from "@/lib/orders/transitions";

export interface OrderByTokenData {
  id: string;
  workspaceId: string;
  number: number;
  publicToken: string;
  stage: OrderStage;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  paymentMethod: PaymentMethod | null;
  quantity: number;
  subtotalTiyin: Tiyin;
  discountTiyin: Tiyin;
  deliveryFeeTiyin: Tiyin;
  totalTiyin: Tiyin;
  prepayTiyin: Tiyin;
  paidTiyin: Tiyin;
  paidAt: string | null;
  frozen: {
    subtotalTiyin: Tiyin;
    quantity: number;
    deliveryFeeTiyin: Tiyin;
  };
  customerName: string;
  customerPhone: string;
  region: string | null;
  district: string | null;
  address: string | null;
  workspace: {
    id: string;
    name: string;
    metaPixelId: string | null;
    metaCurrency: MetaPixelCurrency;
  };
  funnel: {
    id: string;
    slug: string;
    locale?: "uz" | "ru" | "en";
    shopName: string;
    privacyUrl: string;
    deliveryFeeTiyin: Tiyin;
    paymentSettings: PaymentSettings;
  };
  product: {
    id: string;
    name: string;
    mxikCode?: string | null;
  };
  offer: {
    id: string | null;
    title: string;
    quantity: number;
    priceTiyin: Tiyin;
  };
  isFixture?: boolean;
}

/**
 * public_token bo'yicha buyurtma + voronka + paket ma'lumotlarini oladi (server-side, adminDb).
 * Har bir bog'liq jadval so'rovida workspace_id filtri majburiy.
 * Topilmasa NOT_FOUND (404) qaytaradi — token bor-yo'qligini oshkor qilmaydi.
 */
export async function getOrderByToken(
  rawToken: string | undefined | null,
  expectedSlug?: string,
): Promise<OrderByTokenData> {
  const token = rawToken?.trim() ?? "";
  if (token.length < 16 || token.length > 128) {
    throw new AppError("NOT_FOUND", t("errors.notFound"));
  }

  if (isE2EFixturesEnabled()) {
    const fixtureOrder = getE2EFixtureOrderByToken(token, expectedSlug);
    if (fixtureOrder) {
      return fixtureOrder;
    }
  }

  const db = adminDb();
  const { data: order, error: orderError } = await db
    .from("orders")
    .select(
      "id, workspace_id, number, public_token, funnel_id, product_id, offer_id, stage, payment_status, fulfillment_status, payment_method, quantity, subtotal_tiyin, discount_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin, prepay_tiyin, paid_tiyin, paid_at, customer_name, customer_phone, region, district, address",
    )
    .eq("public_token", token)
    .maybeSingle();

  if (orderError) {
    throw new AppError("INTERNAL", t("errors.generic"), orderError.message);
  }
  if (!order) {
    throw new AppError("NOT_FOUND", t("errors.notFound"));
  }

  const workspaceId = String(order.workspace_id);

  const [workspaceRes, funnelRes, productRes, offerRes, capiIntRes] =
    await Promise.all([
      db
        .from("workspaces")
        .select("id, name, meta_pixel_id")
        .eq("id", workspaceId)
        .maybeSingle(),
      db
        .from("funnels")
        .select("id, slug, locale, content, delivery_fee_tiyin, payment_settings")
        .eq("workspace_id", workspaceId)
        .eq("id", order.funnel_id)
        .maybeSingle(),
      db
        .from("products")
        .select("id, name, mxik_code")
        .eq("workspace_id", workspaceId)
        .eq("id", order.product_id)
        .maybeSingle(),
      order.offer_id
        ? db
            .from("funnel_offers")
            .select("id, title, quantity, price_tiyin")
            .eq("workspace_id", workspaceId)
            .eq("id", order.offer_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      db
        .from("integrations")
        .select("config")
        .eq("workspace_id", workspaceId)
        .eq("provider", "meta_capi")
        .eq("status", "connected")
        .maybeSingle(),
    ]);

  for (const res of [workspaceRes, funnelRes, productRes, offerRes, capiIntRes]) {
    if (res.error) {
      throw new AppError("INTERNAL", t("errors.generic"), res.error.message);
    }
  }
  if (!workspaceRes.data || !funnelRes.data || !productRes.data) {
    throw new AppError("NOT_FOUND", t("errors.notFound"));
  }

  const funnel = funnelRes.data;
  if (expectedSlug && String(funnel.slug) !== expectedSlug) {
    throw new AppError("NOT_FOUND", t("errors.notFound"));
  }

  const workspace = workspaceRes.data;
  const product = productRes.data;
  const content = parseFunnelContent(
    funnel.content,
    String(product.name),
    String(workspace.name),
  );
  const paymentSettings = parsePaymentSettings(funnel.payment_settings);

  const offerRow = offerRes.data;
  const frozenQuantity = Number(order.quantity ?? 1);
  const frozenSubtotalTiyin = parseDbTiyin(order.subtotal_tiyin);
  const frozenDeliveryFeeTiyin = parseDbTiyin(
    order.lead_delivery_fee_tiyin ?? order.delivery_fee_tiyin,
  );

  return {
    id: String(order.id),
    workspaceId,
    number: Number(order.number),
    publicToken: String(order.public_token),
    stage: order.stage as OrderStage,
    paymentStatus: order.payment_status as PaymentStatus,
    fulfillmentStatus: order.fulfillment_status as FulfillmentStatus,
    paymentMethod: (order.payment_method as PaymentMethod | null) ?? null,
    quantity: frozenQuantity,
    subtotalTiyin: frozenSubtotalTiyin,
    discountTiyin: parseDbTiyin(order.discount_tiyin),
    deliveryFeeTiyin: parseDbTiyin(order.delivery_fee_tiyin),
    totalTiyin: parseDbTiyin(order.total_tiyin),
    prepayTiyin: parseDbTiyin(order.prepay_tiyin),
    paidTiyin: parseDbTiyin(order.paid_tiyin),
    paidAt: order.paid_at ? String(order.paid_at) : null,
    frozen: {
      subtotalTiyin: frozenSubtotalTiyin,
      quantity: frozenQuantity,
      deliveryFeeTiyin: frozenDeliveryFeeTiyin,
    },
    customerName: isErasedPhone(String(order.customer_phone))
      ? ERASED_CUSTOMER_NAME
      : String(order.customer_name),
    customerPhone: String(order.customer_phone),
    region: order.region ? String(order.region) : null,
    district: order.district ? String(order.district) : null,
    address: order.address ? String(order.address) : null,
    workspace: {
      id: String(workspace.id),
      name: String(workspace.name),
      metaPixelId: workspace.meta_pixel_id
        ? String(workspace.meta_pixel_id)
        : null,
      metaCurrency: parseMetaPixelCurrency(capiIntRes.data?.config),
    },
    funnel: {
      id: String(funnel.id),
      slug: String(funnel.slug),
      locale:
        funnel.locale === "ru" || funnel.locale === "en" ? funnel.locale : "uz",
      shopName: content.shopName,
      privacyUrl: content.privacyUrl || "/maxfiylik",
      deliveryFeeTiyin: parseDbTiyin(funnel.delivery_fee_tiyin),
      paymentSettings,
    },
    product: {
      id: String(product.id),
      name: String(product.name),
      mxikCode: product.mxik_code ? String(product.mxik_code) : null,
    },
    offer: {
      id: offerRow ? String(offerRow.id) : null,
      title: offerRow
        ? String(offerRow.title)
        : t("landing.quantityUnit", { count: frozenQuantity }),
      quantity: frozenQuantity,
      priceTiyin: frozenSubtotalTiyin,
    },
  };
}
