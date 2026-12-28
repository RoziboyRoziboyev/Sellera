import { cacheLife, cacheTag, revalidateTag } from "next/cache";
import { canSell, parseWorkspaceAccess } from "@/lib/access";
import { adminDb } from "@/lib/db/admin";
import {
  getE2EFixtureFunnel,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import { parseFunnelContent, type FunnelContent } from "@/lib/funnel/schema";
import { parseMetaPixelCurrency } from "@/lib/integrations/meta-capi";
import type { MetaPixelCurrency } from "@/lib/integrations/meta-currency";

export interface LandingOffer {
  id: string;
  title: string;
  quantity: number;
  /** BigInt tiyin string serialization (Next.js cache + RSC props uchun xavfsiz) */
  priceTiyin: string;
  badge: string | null;
  isDefault: boolean;
  sort: number;
}

export interface LandingFunnelData {
  id: string;
  workspaceId: string;
  productId: string;
  slug: string;
  locale: string;
  priceTiyin: string;
  oldPriceTiyin: string | null;
  deliveryFeeTiyin: string;
  workspace: {
    id: string;
    name: string;
    slug: string;
    metaPixelId: string | null;
    metaCurrency: MetaPixelCurrency;
  };
  product: {
    id: string;
    name: string;
    stockQty: number | null;
  };
  content: FunnelContent;
  offers: LandingOffer[];
  /** Do'kon muddati tugagan yoki bloklangan: forma o'rnida izoh chiqadi. */
  salesPaused?: boolean;
  /** Faqat E2E fixture testlari uchun (haqiqiy DB so'rovlarida hech qachon to'ldirilmaydi). */
  e2eTurnstileSiteKey?: string;
}

export const FUNNEL_REVALIDATE_SECONDS = 60;

export function funnelCacheTag(slug: string): string {
  return `funnel:${slug}`;
}

export function revalidateFunnel(slug: string): void {
  revalidateTag(funnelCacheTag(slug), "max");
}

function hasSupabaseEnv(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

async function fetchActiveFunnelCached(
  slug: string,
): Promise<LandingFunnelData | null> {
  "use cache";
  cacheLife({ revalidate: FUNNEL_REVALIDATE_SECONDS });
  cacheTag("funnels", funnelCacheTag(slug));

  if (isE2EFixturesEnabled()) {
    return getE2EFixtureFunnel(slug);
  }

  if (!hasSupabaseEnv()) {
    return null;
  }

  const db = adminDb();

  const { data: funnel, error: funnelError } = await db
    .from("funnels")
    .select(
      "id, workspace_id, product_id, slug, status, locale, content, price_tiyin, old_price_tiyin, delivery_fee_tiyin",
    )
    .eq("slug", slug)
    .eq("status", "active")
    .maybeSingle();

  // Baza xatosi "sahifa yo'q" emas: null keshlanadi va ishlab turgan reklama sahifasi 404 bo'lib qoladi.
  // Xato esa keshlanmaydi, oldingi yaxshi nusxa turaveradi.
  if (funnelError) {
    throw new Error(`Voronkani o'qishda xato: ${funnelError.message}`);
  }
  if (!funnel) {
    return null;
  }

  const workspaceId = String(funnel.workspace_id);

  const [workspaceRes, productRes, offersRes, capiIntRes] = await Promise.all([
    db
      .from("workspaces")
      .select(
        "id, name, slug, meta_pixel_id, plan, is_trial, access_until, blocked_at",
      )
      .eq("id", workspaceId)
      .maybeSingle(),
    db
      .from("products")
      .select("id, name, stock_qty")
      .eq("workspace_id", workspaceId)
      .eq("id", funnel.product_id)
      .maybeSingle(),
    db
      .from("funnel_offers")
      .select("id, title, quantity, price_tiyin, badge, is_default, sort")
      .eq("workspace_id", workspaceId)
      .eq("funnel_id", funnel.id)
      .order("sort", { ascending: true })
      .order("price_tiyin", { ascending: true }),
    db
      .from("integrations")
      .select("config")
      .eq("workspace_id", workspaceId)
      .eq("provider", "meta_capi")
      .eq("status", "connected")
      .maybeSingle(),
  ]);

  for (const res of [workspaceRes, productRes, offersRes, capiIntRes]) {
    if (res.error) {
      throw new Error(`Voronka ma'lumotini o'qishda xato: ${res.error.message}`);
    }
  }
  if (!workspaceRes.data || !productRes.data) {
    return null;
  }

  const workspace = workspaceRes.data;
  const product = productRes.data;
  const content = parseFunnelContent(
    funnel.content,
    String(product.name),
    String(workspace.name),
  );

  const rawOffers = offersRes.data ?? [];
  const offers: LandingOffer[] = rawOffers.map((row) => ({
    id: String(row.id),
    title: String(row.title),
    quantity: Number(row.quantity),
    priceTiyin: String(row.price_tiyin),
    badge: row.badge ? String(row.badge) : null,
    isDefault: Boolean(row.is_default),
    sort: Number(row.sort ?? 0),
  }));

  return {
    id: String(funnel.id),
    workspaceId,
    productId: String(funnel.product_id),
    slug: String(funnel.slug),
    locale: String(funnel.locale ?? "uz"),
    priceTiyin: String(funnel.price_tiyin),
    oldPriceTiyin:
      funnel.old_price_tiyin !== null && funnel.old_price_tiyin !== undefined
        ? String(funnel.old_price_tiyin)
        : null,
    deliveryFeeTiyin: String(funnel.delivery_fee_tiyin ?? 0),
    workspace: {
      id: String(workspace.id),
      name: String(workspace.name),
      slug: String(workspace.slug),
      metaPixelId: workspace.meta_pixel_id
        ? String(workspace.meta_pixel_id)
        : null,
      metaCurrency: parseMetaPixelCurrency(capiIntRes.data?.config),
    },
    product: {
      id: String(product.id),
      name: String(product.name),
      stockQty:
        typeof product.stock_qty === "number" ? product.stock_qty : null,
    },
    content,
    offers,
    salesPaused: !canSell(parseWorkspaceAccess(workspace), Date.now()),
  };
}

/**
 * Faol voronkani ISR (Next.js 16 'use cache' + cacheLife + cacheTag) orqali oladi.
 * status !== 'active' yoki topilmasa null qaytaradi (sahifa 404 beradi).
 */
export async function getActiveFunnelBySlug(
  slug: string,
): Promise<LandingFunnelData | null> {
  return fetchActiveFunnelCached(slug);
}
