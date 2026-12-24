"use server";

import { revalidatePath, updateTag } from "next/cache";
import { adminDb } from "@/lib/db/admin";
import { funnelCacheTag } from "@/lib/funnel/queries";
import { tAdmin } from "@/lib/admin/i18n";
import {
  disconnectSellerGapi,
  refreshSellerGapiAgent,
  saveSellerGapiToken,
  selectSellerGapiLine,
  startSellerGapiTestCall,
  updateSellerGapiSettings,
  type GapiServiceResult,
} from "@/lib/agent/service";
import {
  detachPochtaShipmentAdmin,
  setOsonPochtaAutoDeliver,
} from "@/lib/integrations/oson-pochta-service";
import {
  executeCustomerErase,
  previewCustomerErase,
  type EraseCustomerResult,
} from "@/lib/admin/privacy";
import {
  listFunnelSlugs,
  setSellerBlocked,
  setSellerPlan,
  setSignupEnabled,
} from "@/lib/admin/plans";
import { requireAdmin } from "@/lib/admin/require-admin";
import { SIGNUP_SETTINGS_TAG } from "@/lib/signup/settings";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";
import {
  applyAdminFulfillmentAction,
  changeFunnelStatus,
  createFunnelWithProduct,
  createSeller,
  disconnectTelegramGroup,
  enqueueTelegramTestMessage,
  regenerateTelegramCode,
  saveSellerMetaIntegration,
  updateFunnelContent,
  updateFunnelSettings,
  updateOrderAddress,
  updateSellerName,
  type AdminFulfillmentActionType,
  type MutationFailure,
} from "@/lib/admin/mutations";
import type { OrderAddressField } from "@/lib/admin/queries";
import {
  tashkentLocalInputToUtcIso,
  type FunnelSettingsInput,
  type FunnelStatus,
  type MetaConnectFormInput,
} from "@/lib/admin/validation";

export type ActionResult<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | MutationFailure;

export async function createSellerAction(input: {
  name: string;
  slug: string;
}): Promise<ActionResult<{ workspace: { id: string; name: string; slug: string } }>> {
  const admin = await requireAdmin();
  const result = await createSeller(adminDb(), admin.email, input);
  if (!result.ok) return result;

  revalidatePath("/admin/sellers");
  revalidatePath("/admin");
  return result;
}

export async function updateSellerNameAction(input: {
  workspaceId: string;
  slug: string;
  name: string;
  expectedUpdatedAt: string;
}): Promise<
  ActionResult<{
    workspace: { id: string; name: string; slug: string; updatedAt: string };
  }>
> {
  const admin = await requireAdmin();
  const result = await updateSellerName(
    adminDb(),
    admin.email,
    input.workspaceId,
    {
      name: input.name,
      expectedUpdatedAt: input.expectedUpdatedAt,
    },
  );
  if (!result.ok) return result;

  revalidatePath(`/admin/sellers/${input.slug}`);
  revalidatePath("/admin/sellers");
  return result;
}

export async function createFunnelAction(input: {
  workspaceId: string;
  sellerSlug: string;
  settings: FunnelSettingsInput;
}): Promise<ActionResult<{ funnelId: string; slug: string; productId: string }>> {
  const admin = await requireAdmin();
  const result = await createFunnelWithProduct(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    input: input.settings,
  });
  if (!result.ok) return result;

  updateTag(funnelCacheTag(result.slug));
  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  revalidatePath("/admin/sellers");
  return result;
}

export async function updateFunnelSettingsAction(input: {
  workspaceId: string;
  funnelId: string;
  sellerSlug?: string;
  expectedUpdatedAt: string;
  settings: FunnelSettingsInput;
  confirmOpenPriceChange?: boolean;
}): Promise<
  ActionResult<{
    funnelId: string;
    oldSlug: string;
    newSlug: string;
    updatedAt: string;
  }>
> {
  const admin = await requireAdmin();
  const result = await updateFunnelSettings(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    funnelId: input.funnelId,
    expectedUpdatedAt: input.expectedUpdatedAt,
    input: input.settings,
    confirmOpenPriceChange: input.confirmOpenPriceChange,
  });
  if (!result.ok) return result;

  updateTag(funnelCacheTag(result.oldSlug));
  if (result.newSlug !== result.oldSlug) {
    updateTag(funnelCacheTag(result.newSlug));
  }
  revalidatePath(`/admin/funnels/${result.newSlug}/settings`);
  revalidatePath(`/admin/funnels/${result.newSlug}/preview`);
  if (input.sellerSlug) {
    revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  }
  revalidatePath("/admin/sellers");
  return result;
}

export interface FunnelContentFormPayload {
  shopName: string;
  headline: string;
  subheadline: string;
  images: string[];
  videoUrl: string | null;
  countdownEnabled: boolean;
  countdownEndsAtLocal: string;
  stockBadgeEnabled: boolean;
  benefits: { title: string; text: string }[];
  reviews: {
    name: string;
    text: string;
    image: string | null;
    verified: boolean;
    rating: number | null;
  }[];
  faq: { q: string; a: string }[];
  ctaText: string;
  deliveryInfo: string;
  privacyUrl: string;
  seller: {
    legalName: string;
    phone: string;
    address: string;
    email: string;
    returnPolicy: string;
  };
}

export async function updateFunnelContentAction(input: {
  workspaceId: string;
  funnelId: string;
  slug: string;
  expectedUpdatedAt: string;
  content: FunnelContentFormPayload;
}): Promise<ActionResult<{ funnelId: string; slug: string; updatedAt: string }>> {
  const admin = await requireAdmin();

  let endsAtIso: string | null = null;
  if (input.content.countdownEnabled && input.content.countdownEndsAtLocal.trim()) {
    try {
      endsAtIso = tashkentLocalInputToUtcIso(input.content.countdownEndsAtLocal);
    } catch (err) {
      return {
        ok: false,
        code: "VALIDATION",
        error: err instanceof Error ? err.message : "Taymer vaqti noto'g'ri",
        fieldErrors: {
          "countdown.endsAt":
            err instanceof Error ? err.message : "Taymer vaqti noto'g'ri",
        },
      };
    }
  }

  const normalizedContent = {
    shopName: input.content.shopName,
    headline: input.content.headline,
    subheadline: input.content.subheadline,
    images: input.content.images,
    videoUrl: input.content.videoUrl?.trim() ? input.content.videoUrl.trim() : null,
    countdown: {
      enabled: input.content.countdownEnabled,
      endsAt: endsAtIso,
    },
    stockBadge: {
      enabled: input.content.stockBadgeEnabled,
    },
    benefits: input.content.benefits,
    reviews: input.content.reviews.map((r) => ({
      name: r.name,
      text: r.text,
      image: r.image?.trim() ? r.image.trim() : null,
      verified: Boolean(r.verified),
      rating: r.rating,
    })),
    faq: input.content.faq,
    ctaText: input.content.ctaText,
    deliveryInfo: input.content.deliveryInfo,
    privacyUrl: input.content.privacyUrl.trim() || "/maxfiylik",
    seller: {
      legalName: input.content.seller.legalName,
      phone: input.content.seller.phone,
      address: input.content.seller.address,
      email: input.content.seller.email.trim(),
      returnPolicy: input.content.seller.returnPolicy,
    },
  };

  const result = await updateFunnelContent(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    funnelId: input.funnelId,
    expectedUpdatedAt: input.expectedUpdatedAt,
    rawContent: normalizedContent,
  });
  if (!result.ok) return result;

  updateTag(funnelCacheTag(result.slug));
  revalidatePath(`/admin/funnels/${result.slug}/content`);
  revalidatePath(`/admin/funnels/${result.slug}/preview`);
  revalidatePath("/admin/sellers");
  return result;
}

export async function changeFunnelStatusAction(input: {
  workspaceId: string;
  funnelId: string;
  expectedUpdatedAt: string;
  nextStatus: FunnelStatus;
  sellerSlug?: string;
}): Promise<
  ActionResult<{
    funnelId: string;
    slug: string;
    status: FunnelStatus;
    updatedAt: string;
    warnings: string[];
  }>
> {
  const admin = await requireAdmin();
  const result = await changeFunnelStatus(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    funnelId: input.funnelId,
    expectedUpdatedAt: input.expectedUpdatedAt,
    nextStatus: input.nextStatus,
  });
  if (!result.ok) return result;

  updateTag(funnelCacheTag(result.slug));
  revalidatePath(`/admin/funnels/${result.slug}/settings`);
  revalidatePath(`/admin/funnels/${result.slug}/preview`);
  if (input.sellerSlug) {
    revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  }
  revalidatePath("/admin/sellers");
  return result;
}

export async function regenerateTelegramCodeAction(input: {
  workspaceId: string;
  sellerSlug: string;
}): Promise<
  ActionResult<{ slug: string; connectCode: string; updatedAt: string }>
> {
  const admin = await requireAdmin();
  const result = await regenerateTelegramCode(
    adminDb(),
    admin.email,
    input.workspaceId,
  );
  if (!result.ok) return result;

  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  revalidatePath("/admin/sellers");
  return result;
}

export async function disconnectTelegramGroupAction(input: {
  workspaceId: string;
  sellerSlug: string;
}): Promise<
  ActionResult<{ slug: string; connectCode: string; updatedAt: string }>
> {
  const admin = await requireAdmin();
  const result = await disconnectTelegramGroup(
    adminDb(),
    admin.email,
    input.workspaceId,
  );
  if (!result.ok) return result;

  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  revalidatePath("/admin/sellers");
  return result;
}

export async function sendTelegramTestAction(input: {
  workspaceId: string;
  sellerSlug: string;
}): Promise<ActionResult<{ dedupeKey: string }>> {
  const admin = await requireAdmin();
  const result = await enqueueTelegramTestMessage(
    adminDb(),
    admin.email,
    input.workspaceId,
  );
  if (!result.ok) return result;

  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  return result;
}

export async function saveSellerMetaAction(input: {
  workspaceId: string;
  sellerSlug: string;
  meta: MetaConnectFormInput;
}): Promise<
  ActionResult<{
    slug: string;
    pixelId: string | null;
    hasSecret: boolean;
    currency: "UZS" | "USD" | null;
    usdRateUzs: number | null;
  }>
> {
  const admin = await requireAdmin();
  const result = await saveSellerMetaIntegration(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    input: input.meta,
  });
  if (!result.ok) {
    // 4-tuzatish: xato holatida ham token yoki uzunligi hech qachon qaytarilmaydi
    return result;
  }

  for (const fSlug of result.funnelSlugs) {
    updateTag(funnelCacheTag(fSlug));
  }
  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  revalidatePath("/admin/sellers");

  return {
    ok: true,
    slug: result.slug,
    pixelId: result.pixelId,
    hasSecret: result.hasSecret,
    currency: result.currency,
    usdRateUzs: result.usdRateUzs,
  };
}

function mapMemberFailureCode(code: string): MutationFailure["code"] {
  if (code === "ADMIN_EMAIL_FORBIDDEN") return "VALIDATION";
  if (code === "ALREADY_MEMBER" || code === "OTHER_WORKSPACE") return "CONFLICT";
  if (code === "NOT_FOUND") return "NOT_FOUND";
  if (code === "VALIDATION") return "VALIDATION";
  return "DB_ERROR";
}

export async function addSellerMemberAction(input: {
  workspaceId: string;
  sellerSlug: string;
  email: string;
}): Promise<
  ActionResult<{ userId: string; email: string; temporaryPassword: string }>
> {
  const admin = await requireAdmin();
  const { addSellerMember } = await import("./members");
  const { createSupabaseSellerMemberStore } = await import("./members-store");
  const result = await addSellerMember(createSupabaseSellerMemberStore(), {
    workspaceId: input.workspaceId,
    email: input.email,
    actorEmail: admin.email,
  });
  if (!result.ok) {
    return {
      ok: false,
      code: mapMemberFailureCode(result.code),
      error: result.error,
    };
  }
  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  return {
    ok: true,
    userId: result.userId,
    email: result.email,
    temporaryPassword: result.temporaryPassword,
  };
}

export async function resetSellerMemberPasswordAction(input: {
  workspaceId: string;
  sellerSlug: string;
  userId: string;
}): Promise<
  ActionResult<{ userId: string; email: string; temporaryPassword: string }>
> {
  const admin = await requireAdmin();
  const { resetSellerMemberPassword } = await import("./members");
  const { createSupabaseSellerMemberStore } = await import("./members-store");
  const result = await resetSellerMemberPassword(
    createSupabaseSellerMemberStore(),
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      actorEmail: admin.email,
    },
  );
  if (!result.ok) {
    return {
      ok: false,
      code: mapMemberFailureCode(result.code),
      error: result.error,
    };
  }
  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  return {
    ok: true,
    userId: result.userId,
    email: result.email,
    temporaryPassword: result.temporaryPassword,
  };
}

export async function removeSellerMemberAction(input: {
  workspaceId: string;
  sellerSlug: string;
  userId: string;
}): Promise<ActionResult<{ email: string }>> {
  const admin = await requireAdmin();
  const { removeSellerMember } = await import("./members");
  const { createSupabaseSellerMemberStore } = await import("./members-store");
  const result = await removeSellerMember(createSupabaseSellerMemberStore(), {
    workspaceId: input.workspaceId,
    userId: input.userId,
    actorEmail: admin.email,
  });
  if (!result.ok) {
    return {
      ok: false,
      code: mapMemberFailureCode(result.code),
      error: result.error,
    };
  }
  revalidatePath(`/admin/sellers/${input.sellerSlug}`);
  return { ok: true, email: result.email };
}

export async function generateOpsConnectCodeAction(): Promise<
  ActionResult<{ code: string; startgroupUrl: string | null }>
> {
  const admin = await requireAdmin();
  const { randomBytes } = await import("node:crypto");
  const { writeAdminAuditLog } = await import("./audit");
  const code = randomBytes(12).toString("base64url");
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const db = adminDb();
  const { error } = await db
    .from("platform_settings")
    .upsert(
      {
        id: 1,
        ops_connect_code: code,
        ops_connect_code_expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );

  if (error) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Ops ulash kodini saqlashda xato: ${error.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail: admin.email,
    action: "opsConnectCodeGenerated",
    entityType: "workspace",
    entityId: "00000000-0000-0000-0000-000000000001",
    workspaceId: null,
    after: { expiresAt },
  });

  revalidatePath("/admin/health");
  const botUsername = process.env.TELEGRAM_BOT_USERNAME?.trim() || null;
  const startgroupUrl = botUsername
    ? `https://t.me/${encodeURIComponent(botUsername)}?startgroup=ops_${encodeURIComponent(code)}`
    : null;

  return { ok: true, code, startgroupUrl };
}

export async function applyOrderFulfillmentAction(input: {
  workspaceId: string;
  orderId: string;
  orderNumber: number;
  action: AdminFulfillmentActionType;
}): Promise<
  ActionResult<{
    changed: boolean;
    toStatus: string | null;
    paymentStatus: string | null;
  }>
> {
  const admin = await requireAdmin();
  const result = await applyAdminFulfillmentAction(adminDb(), {
    workspaceId: input.workspaceId,
    orderId: input.orderId,
    action: input.action,
    adminEmail: admin.email,
  });

  if (!result.ok) return result;

  if (result.changed) {
    scheduleAfter(() => runOrderOutboxFastPath(input.orderId));
    revalidatePath(`/admin/orders/${input.orderNumber}`);
    revalidatePath("/admin/orders");
    revalidatePath("/admin/pilot");
  }

  return {
    ok: true,
    changed: result.changed,
    toStatus: result.toStatus,
    paymentStatus: result.paymentStatus,
  };
}

export async function updateOrderAddressAction(input: {
  workspaceId: string;
  orderId: string;
  orderNumber: number;
  region: string;
  district: string;
  address?: string | null;
  comment?: string | null;
  expectedUpdatedAt: string;
}): Promise<
  ActionResult<{
    changed: boolean;
    fields: OrderAddressField[];
    updatedAt: string;
  }>
> {
  const admin = await requireAdmin();
  const result = await updateOrderAddress(adminDb(), {
    workspaceId: input.workspaceId,
    orderId: input.orderId,
    region: input.region,
    district: input.district,
    address: input.address,
    comment: input.comment,
    expectedUpdatedAt: input.expectedUpdatedAt,
    adminEmail: admin.email,
  });

  if (!result.ok) return result;

  if (result.changed) {
    scheduleAfter(() => runOrderOutboxFastPath(input.orderId));
    revalidatePath(`/admin/orders/${input.orderNumber}`);
    revalidatePath("/admin/orders");
    revalidatePath("/kabinet/buyurtmalar");
    revalidatePath(`/kabinet/buyurtmalar/${input.orderNumber}`);
  }

  return {
    ok: true,
    changed: result.changed,
    fields: result.fields,
    updatedAt: result.updatedAt,
  };
}

export async function previewCustomerEraseAction(input: {
  phone: string;
}): Promise<EraseCustomerResult> {
  const admin = await requireAdmin();
  if (!input || typeof input.phone !== "string") {
    return { ok: false, error: tAdmin("admin.privacy.invalidPhone") };
  }
  return previewCustomerErase(adminDb(), admin.email, input.phone);
}

export async function executeCustomerEraseAction(input: {
  phone: string;
  confirmationText: string;
}): Promise<EraseCustomerResult> {
  const admin = await requireAdmin();
  if (
    !input ||
    typeof input.phone !== "string" ||
    typeof input.confirmationText !== "string"
  ) {
    return { ok: false, error: tAdmin("admin.privacy.invalidPhone") };
  }
  const result = await executeCustomerErase(
    adminDb(),
    admin.email,
    input.phone,
    input.confirmationText,
  );
  if (
    result.ok &&
    !result.blocked &&
    (result.orders > 0 || result.customers > 0)
  ) {
    revalidatePath("/admin");
    revalidatePath("/admin/orders");
    revalidatePath("/admin/sellers");
    revalidatePath("/kabinet");
    revalidatePath("/kabinet/buyurtmalar");
  }
  return result;
}

export async function setAdminOsonPochtaAutoDeliverAction(input: {
  workspaceId: string;
  sellerSlug: string;
  autoDeliver: boolean;
}): Promise<ActionResult<{ autoDeliver: boolean }>> {
  const admin = await requireAdmin();
  const result = await setOsonPochtaAutoDeliver(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    autoDeliver: input.autoDeliver,
  });
  if (!result.ok) return result;
  revalidatePath(`/admin/sellers/${encodeURIComponent(input.sellerSlug)}`);
  return { ok: true, autoDeliver: result.autoDeliver };
}

export async function detachAdminPochtaShipmentAction(input: {
  workspaceId: string;
  orderId: string;
  orderNumber: number;
}): Promise<ActionResult<{ shipmentId: string }>> {
  const admin = await requireAdmin();
  const result = await detachPochtaShipmentAdmin(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    orderId: input.orderId,
  });
  if (!result.ok) return result;
  scheduleAfter(() => runOrderOutboxFastPath(input.orderId));
  revalidatePath(`/admin/orders/${input.orderNumber}`);
  revalidatePath("/admin/orders");
  revalidatePath(`/kabinet/buyurtmalar/${input.orderNumber}`);
  revalidatePath("/kabinet/buyurtmalar");
  return { ok: true, shipmentId: result.shipmentId };
}

async function refreshSellerLandings(workspaceId: string, sellerSlug: string): Promise<void> {
  for (const slug of await listFunnelSlugs(adminDb(), workspaceId)) {
    updateTag(funnelCacheTag(slug));
  }
  revalidatePath(`/admin/sellers/${encodeURIComponent(sellerSlug)}`);
  revalidatePath("/admin/sellers");
}

export async function setSellerPlanAction(input: {
  workspaceId: string;
  sellerSlug: string;
  plan: string | null;
  lastDay: string | null;
}): Promise<{ ok: true } | MutationFailure> {
  const admin = await requireAdmin();
  const result = await setSellerPlan(adminDb(), admin.email, input);
  if (result.ok) await refreshSellerLandings(input.workspaceId, input.sellerSlug);
  return result;
}

export async function setSellerBlockedAction(input: {
  workspaceId: string;
  sellerSlug: string;
  blocked: boolean;
}): Promise<{ ok: true } | MutationFailure> {
  const admin = await requireAdmin();
  const result = await setSellerBlocked(adminDb(), admin.email, input);
  if (result.ok) await refreshSellerLandings(input.workspaceId, input.sellerSlug);
  return result;
}

export async function setSignupEnabledAction(input: {
  enabled: boolean;
}): Promise<{ ok: true } | MutationFailure> {
  const admin = await requireAdmin();
  const result = await setSignupEnabled(adminDb(), admin.email, input.enabled);
  if (result.ok) {
    updateTag(SIGNUP_SETTINGS_TAG);
    revalidatePath("/admin/health");
  }
  return result;
}

export async function saveAdminGapiTokenAction(input: {
  workspaceId: string;
  sellerSlug: string;
  token: string;
}): Promise<GapiServiceResult<{ keyVersion: string }>> {
  const admin = await requireAdmin();
  const result = await saveSellerGapiToken(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    token: input.token,
  });
  if (!result.ok) return result;
  revalidatePath(`/admin/sellers/${encodeURIComponent(input.sellerSlug)}`);
  return result;
}

export async function selectAdminGapiLineAction(input: {
  workspaceId: string;
  sellerSlug: string;
  lineId: string;
}): Promise<GapiServiceResult<{ lineId: string; lineNumber: string }>> {
  const admin = await requireAdmin();
  const result = await selectSellerGapiLine(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    lineId: input.lineId,
  });
  if (!result.ok) return result;
  revalidatePath(`/admin/sellers/${encodeURIComponent(input.sellerSlug)}`);
  return result;
}

export async function refreshAdminGapiAgentAction(input: {
  workspaceId: string;
  sellerSlug: string;
}): Promise<GapiServiceResult<{ keyVersion: string }>> {
  const admin = await requireAdmin();
  const result = await refreshSellerGapiAgent(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
  });
  if (!result.ok) return result;
  revalidatePath(`/admin/sellers/${encodeURIComponent(input.sellerSlug)}`);
  return result;
}

export async function startAdminGapiTestCallAction(input: {
  workspaceId: string;
  sellerSlug: string;
  phone: string;
}): Promise<GapiServiceResult<{ callId: string }>> {
  const admin = await requireAdmin();
  const result = await startSellerGapiTestCall(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    phone: input.phone,
  });
  if (!result.ok) return result;
  revalidatePath(`/admin/sellers/${encodeURIComponent(input.sellerSlug)}`);
  return result;
}

export async function updateAdminGapiSettingsAction(input: {
  workspaceId: string;
  sellerSlug: string;
  autoAbandoned: boolean;
  autoCod: boolean;
  autoForm: boolean;
  dailyCallLimit: number;
}): Promise<
  GapiServiceResult<{
    autoAbandoned: boolean;
    autoCod: boolean;
    autoForm: boolean;
    dailyCallLimit: number;
  }>
> {
  const admin = await requireAdmin();
  const result = await updateSellerGapiSettings(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
    autoAbandoned: input.autoAbandoned,
    autoCod: input.autoCod,
    autoForm: input.autoForm,
    dailyCallLimit: input.dailyCallLimit,
  });
  if (!result.ok) return result;
  revalidatePath(`/admin/sellers/${encodeURIComponent(input.sellerSlug)}`);
  return result;
}

export async function disconnectAdminGapiAction(input: {
  workspaceId: string;
  sellerSlug: string;
}): Promise<GapiServiceResult<{ skippedQueued: number }>> {
  const admin = await requireAdmin();
  const result = await disconnectSellerGapi(adminDb(), admin.email, {
    workspaceId: input.workspaceId,
  });
  if (!result.ok) return result;
  revalidatePath(`/admin/sellers/${encodeURIComponent(input.sellerSlug)}`);
  return result;
}
