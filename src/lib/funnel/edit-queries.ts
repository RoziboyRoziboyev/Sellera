import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  checkFunnelActivationReadiness,
  utcIsoToTashkentLocalInput,
  type FunnelActivationReadiness,
  type FunnelStatus,
} from "@/lib/admin/validation";
import { adminDb } from "@/lib/db/admin";
import { getE2EFixtureFunnel, isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import type { LandingFunnelData } from "@/lib/funnel/queries";
import {
  funnelContentSchema,
  parseFunnelContent,
  type FunnelContent,
} from "@/lib/funnel/schema";
import { parseDbTiyin, toSoumNumber } from "@/lib/money";
import { parsePaymentSettings } from "@/lib/orders/pricing";

export interface FunnelEditData {
  id: string;
  workspaceId: string;
  sellerName: string;
  sellerSlug: string;
  slug: string;
  status: FunnelStatus;
  updatedAt: string;
  productId: string | null;
  productName: string;
  mxikCode: string;
  priceSoum: number;
  oldPriceSoum: number | null;
  deliveryFeeSoum: number;
  abandonAfterSec: number;
  atmosConnected: boolean;
  telegramConnected: boolean;
  codEnabled: boolean;
  atmosEnabled: boolean;
  prepayEnabled: boolean;
  prepayAmountSoum: number;
  onlineIncentivePercent: number;
  offers: {
    id: string;
    title: string;
    quantity: number;
    priceSoum: number;
    badge: string;
    isDefault: boolean;
  }[];
  content: FunnelContent;
  countdownEndsAtLocal: string;
  activationReadiness: FunnelActivationReadiness;
}

export interface FunnelQueryScope {
  /** Kabinetda majburiy (faqat sessiyadan); asoschi panelida berilmaydi. */
  workspaceId?: string;
  db?: SupabaseClient;
}

export async function getFunnelForEdit(
  slug: string,
  scope: FunnelQueryScope = {},
): Promise<FunnelEditData | null> {
  const db = scope.db ?? adminDb();

  const funnelQuery = db
    .from("funnels")
    .select(
      "id, workspace_id, product_id, slug, status, price_tiyin, old_price_tiyin, delivery_fee_tiyin, abandon_after_sec, payment_settings, content, updated_at",
    )
    .eq("slug", slug);
  const { data: funnel, error: fErr } = await (
    scope.workspaceId ? funnelQuery.eq("workspace_id", scope.workspaceId) : funnelQuery
  ).maybeSingle();

  if (fErr) throw new Error(fErr.message);
  if (!funnel) return null;

  const funnelId = String(funnel.id);
  const workspaceId = String(funnel.workspace_id);
  const productId = funnel.product_id ? String(funnel.product_id) : null;

  const [wsRes, prodRes, offersRes, atmosRes] = await Promise.all([
    db
      .from("workspaces")
      .select("id, name, slug, telegram_chat_id, meta_pixel_id")
      .eq("id", workspaceId)
      .single(),
    productId
      ? db
          .from("products")
          .select("id, name, mxik_code")
          .eq("id", productId)
          .eq("workspace_id", workspaceId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    db
      .from("funnel_offers")
      .select("id, title, quantity, price_tiyin, badge, is_default, sort")
      .eq("workspace_id", workspaceId)
      .eq("funnel_id", funnelId)
      .order("sort", { ascending: true }),
    db
      .from("integrations")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("provider", "atmos")
      .eq("status", "connected")
      .maybeSingle(),
  ]);

  if (wsRes.error || !wsRes.data) {
    throw new Error(wsRes.error?.message ?? "Workspace topilmadi");
  }
  if (prodRes.error) throw new Error(prodRes.error.message);
  if (offersRes.error) throw new Error(offersRes.error.message);
  if (atmosRes.error) throw new Error(atmosRes.error.message);

  const wsName = String(wsRes.data.name);
  const productName = prodRes.data ? String(prodRes.data.name) : "";
  const mxikCode = prodRes.data?.mxik_code ? String(prodRes.data.mxik_code) : "";

  const priceTiyin = parseDbTiyin(funnel.price_tiyin as string | number);
  const priceSoum = toSoumNumber(priceTiyin);
  const oldPriceSoum = funnel.old_price_tiyin
    ? toSoumNumber(parseDbTiyin(funnel.old_price_tiyin as string | number))
    : null;
  const deliveryFeeSoum = toSoumNumber(
    parseDbTiyin(funnel.delivery_fee_tiyin as string | number),
  );

  const paymentSettings = parsePaymentSettings(funnel.payment_settings);
  const codEnabled = paymentSettings.methods.includes("cod");
  const atmosEnabled = paymentSettings.methods.includes("atmos");
  const prepayEnabled =
    paymentSettings.prepay.enabled && paymentSettings.prepay.value > 0;
  const prepayAmountSoum =
    paymentSettings.prepay.type === "fixed"
      ? toSoumNumber(parseDbTiyin(paymentSettings.prepay.value))
      : Math.round((priceSoum * paymentSettings.prepay.value) / 100);
  const onlineIncentivePercent =
    paymentSettings.online_incentive.type === "percent"
      ? paymentSettings.online_incentive.value
      : 0;

  const rawContentObj =
    funnel.content && typeof funnel.content === "object"
      ? (funnel.content as Record<string, unknown>)
      : {};
  const strictParsedContent = funnelContentSchema.safeParse({
    shopName: wsName,
    ...rawContentObj,
  });
  const content = strictParsedContent.success
    ? strictParsedContent.data
    : parseFunnelContent(rawContentObj, productName || wsName, wsName);

  const offerRows = offersRes.data ?? [];
  const atmosConnected = Boolean(atmosRes.data);
  const telegramConnected = Boolean(wsRes.data.telegram_chat_id);

  const activationReadiness = checkFunnelActivationReadiness({
    content: strictParsedContent.success
      ? strictParsedContent.data
      : { headline: "", images: content.images },
    priceTiyin: priceTiyin.toString(),
    offers: offerRows.map((o) => ({ is_default: Boolean(o.is_default) })),
    paymentSettings,
    atmosConnected,
    telegramConnected,
    pixelConnected: Boolean(wsRes.data.meta_pixel_id),
  });

  return {
    id: funnelId,
    workspaceId,
    sellerName: wsName,
    sellerSlug: String(wsRes.data.slug),
    slug: String(funnel.slug),
    status: String(funnel.status) as FunnelStatus,
    updatedAt: String(funnel.updated_at),
    productId,
    productName,
    mxikCode,
    priceSoum,
    oldPriceSoum,
    deliveryFeeSoum,
    abandonAfterSec: Number(funnel.abandon_after_sec ?? 180),
    atmosConnected,
    telegramConnected,
    codEnabled,
    atmosEnabled,
    prepayEnabled,
    prepayAmountSoum,
    onlineIncentivePercent,
    offers: offerRows.map((o) => ({
      id: String(o.id),
      title: String(o.title),
      quantity: Number(o.quantity),
      priceSoum: toSoumNumber(parseDbTiyin(o.price_tiyin as string | number)),
      badge: o.badge ? String(o.badge) : "",
      isDefault: Boolean(o.is_default),
    })),
    content,
    countdownEndsAtLocal: utcIsoToTashkentLocalInput(content.countdown.endsAt),
    activationReadiness,
  };
}

export interface FunnelPreviewData {
  funnelData: LandingFunnelData;
  status: FunnelStatus;
  sellerSlug: string;
}

export async function getFunnelForPreview(
  slug: string,
  scope: FunnelQueryScope = {},
): Promise<FunnelPreviewData | null> {
  if (!scope.db && isE2EFixturesEnabled()) {
    const fixture = getE2EFixtureFunnel(slug);
    if (fixture) {
      return {
        funnelData: {
          ...fixture,
          workspace: { ...fixture.workspace, metaPixelId: null },
        },
        status: "draft",
        sellerSlug: fixture.workspace.slug,
      };
    }
  }

  const hasDbEnv =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());

  if (!scope.db && !hasDbEnv) {
    return null;
  }

  const db = scope.db ?? adminDb();
  const funnelQuery = db
    .from("funnels")
    .select(
      "id, workspace_id, product_id, slug, status, price_tiyin, old_price_tiyin, delivery_fee_tiyin, content",
    )
    .eq("slug", slug);
  const { data: funnel, error: fErr } = await (
    scope.workspaceId ? funnelQuery.eq("workspace_id", scope.workspaceId) : funnelQuery
  ).maybeSingle();

  if (fErr) throw new Error(fErr.message);

  if (!funnel) {
    return null;
  }

  const funnelId = String(funnel.id);
  const workspaceId = String(funnel.workspace_id);

  const [wsRes, prodRes, offersRes] = await Promise.all([
    db
      .from("workspaces")
      .select("id, name, slug, default_locale")
      .eq("id", workspaceId)
      .single(),
    funnel.product_id
      ? db
          .from("products")
          .select("id, name, stock_qty")
          .eq("id", String(funnel.product_id))
          .eq("workspace_id", workspaceId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    db
      .from("funnel_offers")
      .select("id, title, quantity, price_tiyin, badge, is_default, sort")
      .eq("workspace_id", workspaceId)
      .eq("funnel_id", funnelId)
      .order("sort", { ascending: true }),
  ]);

  if (wsRes.error || !wsRes.data) {
    throw new Error(wsRes.error?.message ?? "Workspace topilmadi");
  }
  if (prodRes.error) throw new Error(prodRes.error.message);
  if (offersRes.error) throw new Error(offersRes.error.message);

  const wsName = String(wsRes.data.name);
  const productName = prodRes.data ? String(prodRes.data.name) : wsName;
  const content = parseFunnelContent(funnel.content, productName, wsName);

  const offers =
    (offersRes.data ?? []).length > 0
      ? (offersRes.data ?? []).map((o) => ({
          id: String(o.id),
          title: String(o.title),
          quantity: Number(o.quantity),
          priceTiyin: String(o.price_tiyin),
          badge: o.badge ? String(o.badge) : null,
          isDefault: Boolean(o.is_default),
          sort: Number(o.sort ?? 0),
        }))
      : [
          {
            id: "preview-default-offer",
            title: "1 dona",
            quantity: 1,
            priceTiyin: String(funnel.price_tiyin),
            badge: null,
            isDefault: true,
            sort: 0,
          },
        ];

  return {
    funnelData: {
      id: funnelId,
      workspaceId,
      productId: prodRes.data ? String(prodRes.data.id) : funnelId,
      slug: String(funnel.slug),
      locale: wsRes.data.default_locale ? String(wsRes.data.default_locale) : "uz",
      priceTiyin: String(funnel.price_tiyin),
      oldPriceTiyin: funnel.old_price_tiyin ? String(funnel.old_price_tiyin) : null,
      deliveryFeeTiyin: String(funnel.delivery_fee_tiyin ?? "0"),
      workspace: {
        id: workspaceId,
        name: wsName,
        slug: String(wsRes.data.slug),
        // Oldindan ko'rishda Meta Pixel hech qachon yuklanmaydi
        metaPixelId: null,
        metaCurrency: { currency: "UZS" },
      },
      product: {
        id: prodRes.data ? String(prodRes.data.id) : funnelId,
        name: productName,
        stockQty:
          prodRes.data?.stock_qty !== null && prodRes.data?.stock_qty !== undefined
            ? Number(prodRes.data.stock_qty)
            : null,
      },
      content,
      offers,
    },
    status: String(funnel.status) as FunnelStatus,
    sellerSlug: String(wsRes.data.slug),
  };
}
