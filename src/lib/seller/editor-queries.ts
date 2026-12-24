import "server-only";
import type { Plan } from "@/lib/access";
import { adminDb } from "@/lib/db/admin";
import {
  getFunnelForEdit,
  getFunnelForPreview,
  type FunnelEditData,
  type FunnelPreviewData,
} from "@/lib/funnel/edit-queries";
import { getE2EFixtureFunnel, isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import { parseDbTiyin, toSoumNumber } from "@/lib/money";
import { E2E_SELLER_WORKSPACE_ID } from "./auth";
import { getSellerStartSteps, type SellerStartSteps } from "./funnel-editor";

const E2E_SLUG = "test-mahsulot";

function isFixture(workspaceId?: string): boolean {
  return (
    isE2EFixturesEnabled() &&
    (workspaceId === undefined || workspaceId === E2E_SELLER_WORKSPACE_ID) &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  );
}

/** null — tarifsiz (cheklanmagan) do'kon. */
export async function getMaxActiveFunnels(plan: Plan | null): Promise<number | null> {
  if (plan === null || isFixture()) return null;
  const { data, error } = await adminDb()
    .from("plan_limits")
    .select("max_active_funnels")
    .eq("plan", plan)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? Number(data.max_active_funnels) : null;
}

/** Faqat shu do'konning sahifasi: boshqasiniki yoki yo'q bo'lsa null (404). */
export async function getSellerFunnelForEdit(
  workspaceId: string,
  slug: string,
): Promise<FunnelEditData | null> {
  if (isFixture(workspaceId)) {
    const f = slug === E2E_SLUG ? getE2EFixtureFunnel("test") : null;
    if (!f) return null;
    const priceSoum = toSoumNumber(parseDbTiyin(f.priceTiyin));
    return {
      id: f.id,
      workspaceId,
      sellerName: f.workspace.name,
      sellerSlug: f.workspace.slug,
      slug,
      status: "draft",
      updatedAt: "2026-12-13T00:00:00.000Z",
      productId: f.product.id,
      productName: f.product.name,
      mxikCode: "",
      priceSoum,
      oldPriceSoum: null,
      deliveryFeeSoum: 0,
      abandonAfterSec: 180,
      atmosConnected: false,
      telegramConnected: false,
      codEnabled: true,
      atmosEnabled: false,
      prepayEnabled: false,
      prepayAmountSoum: 0,
      onlineIncentivePercent: 0,
      offers: f.offers.map((o) => ({
        id: o.id,
        title: o.title,
        quantity: o.quantity,
        priceSoum: toSoumNumber(parseDbTiyin(o.priceTiyin)),
        badge: o.badge ?? "",
        isDefault: o.isDefault,
      })),
      content: f.content,
      countdownEndsAtLocal: "",
      activationReadiness: { ok: true, errors: [], warnings: [] },
    };
  }
  return getFunnelForEdit(slug, { workspaceId });
}

export async function getSellerFunnelForPreview(
  workspaceId: string,
  slug: string,
): Promise<FunnelPreviewData | null> {
  if (isFixture(workspaceId)) {
    return slug === E2E_SLUG ? getFunnelForPreview("test") : null;
  }
  return getFunnelForPreview(slug, { workspaceId });
}

export async function getStartSteps(
  workspaceId: string,
  telegramConnected: boolean,
): Promise<SellerStartSteps | null> {
  if (isFixture(workspaceId)) return null;
  return getSellerStartSteps(adminDb(), workspaceId, telegramConnected);
}
