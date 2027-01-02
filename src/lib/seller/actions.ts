"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import { createAdminAuthServerClient } from "@/lib/admin/supabase-auth";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { disconnectFormSource, saveFormSource } from "@/lib/leads/form-source";
import type { MetaConnectFormInput } from "@/lib/admin/validation";
import { funnelCacheTag } from "@/lib/funnel/queries";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import {
  disconnectCrmWebhook,
  enqueueCrmWebhookTest,
  rotateCrmWebhookSecret,
  saveCrmWebhookUrl,
} from "@/lib/integrations/crm-webhook-service";
import {
  disconnectOsonPochta,
  saveOsonPochtaKeyAndWeight,
  saveOsonPochtaWebhookSecret,
  setOsonPochtaTestMode,
} from "@/lib/integrations/oson-pochta-service";
import {
  saveMetaTestEventCode,
  saveSellerMetaIntegration,
} from "@/lib/integrations/meta-connect-service";
import type { MutationFailure } from "@/lib/integrations/mutation-types";
import {
  disconnectTelegramGroup,
  enqueueTelegramTestMessage,
  regenerateTelegramCode,
} from "@/lib/integrations/telegram-connect";
import {
  updateOrderAddress,
  type OrderAddressField,
} from "@/lib/orders/address";
import type { CancelReasonCode } from "@/lib/orders/cancel-reasons";
import {
  applyOperatorAction,
  saveOrderFollowup,
  type OperatorAction,
} from "@/lib/orders/operator-actions";
import { cancelSellerShipment, requestSellerShipment } from "@/lib/orders/pochta-actions";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";
import { checkRateLimit, hitPostgresRateLimit } from "@/lib/rate-limit";
import { sellerPasswordRateLimitKey } from "./auth";
import { tSeller } from "./i18n";
import { setSellerAgentChoice } from "@/lib/agent/service";
import { createSupabaseSellerMemberStore } from "@/lib/admin/members-store";
import {
  addOperator,
  removeOperator,
  resetOperatorPassword,
  type OperatorIssued,
} from "./operators";
import { requireSeller } from "./require-seller";

export interface ChangePasswordState {
  error?: string;
}

export type SellerActionResult<T> =
  | ({ ok: true } & T)
  | MutationFailure;

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10).max(200),
  confirmPassword: z.string().min(1).max(200),
});

async function hitPasswordRateLimit(key: string): Promise<boolean> {
  if (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return checkRateLimit(key, 10, 900 * 1000).allowed;
  }
  return hitPostgresRateLimit(key, 900, 10);
}

function handleSellerMutationFailure(
  scope: string,
  failure: MutationFailure,
): MutationFailure {
  if (failure.code === "DB_ERROR") {
    console.error(`[seller:${scope}] DB_ERROR:`, sanitizeAdminError(failure.error));
    return {
      ok: false,
      code: "DB_ERROR",
      error: tSeller("seller.connections.dbError"),
    };
  }
  return failure;
}

export async function changeSellerPasswordAction(
  _prevState: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const session = await requireSeller({
    allowMustChangePassword: true,
    allowOperator: true,
  });

  const parsed = changePasswordSchema.safeParse({
    currentPassword: String(formData.get("currentPassword") ?? ""),
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
  });

  if (!parsed.success) {
    const newPw = String(formData.get("newPassword") ?? "");
    if (newPw.length > 0 && newPw.length < 10) {
      return { error: tSeller("seller.password.tooShort") };
    }
    return { error: tSeller("seller.password.error") };
  }

  const { currentPassword, newPassword, confirmPassword } = parsed.data;
  if (newPassword !== confirmPassword) {
    return { error: tSeller("seller.password.mismatch") };
  }
  if (newPassword === currentPassword) {
    return { error: tSeller("seller.password.sameAsCurrent") };
  }

  const allowed = await hitPasswordRateLimit(
    sellerPasswordRateLimitKey(session.email),
  );
  if (!allowed) {
    return { error: tSeller("seller.password.rateLimited") };
  }

  const supabase = await createAdminAuthServerClient();
  const { error: signInErr } = await supabase.auth.signInWithPassword({
    email: session.email,
    password: currentPassword,
  });
  if (signInErr) {
    return { error: tSeller("seller.password.invalidCurrent") };
  }

  const db = adminDb();
  const { error: authUpdErr } = await db.auth.admin.updateUserById(
    session.userId,
    { password: newPassword },
  );
  if (authUpdErr) {
    return { error: tSeller("seller.password.error") };
  }

  // Parol almashsa, boshqa qurilmalardagi sessiyalar yopiladi (parol birovga ma'lum bo'lgan bo'lishi mumkin)
  const { error: othersErr } = await supabase.auth.signOut({ scope: "others" });
  if (othersErr) console.error("[seller:password] boshqa sessiyalar yopilmadi:", othersErr.code);

  const { error: memErr } = await db
    .from("workspace_members")
    .update({ must_change_password: false })
    .eq("user_id", session.userId)
    .eq("workspace_id", session.workspaceId);

  if (memErr) {
    return { error: tSeller("seller.password.error") };
  }

  redirect("/kabinet");
}

export async function regenerateSellerTelegramCodeAction(): Promise<
  SellerActionResult<{ slug: string; connectCode: string; updatedAt: string }>
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:tg:regen:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await regenerateTelegramCode(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) {
    return handleSellerMutationFailure("tg.regen", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  revalidatePath("/kabinet/sozlamalar");
  revalidatePath("/kabinet");
  return result;
}

export async function disconnectSellerTelegramAction(): Promise<
  SellerActionResult<{ slug: string; connectCode: string; updatedAt: string }>
> {
  const session = await requireSeller();
  const result = await disconnectTelegramGroup(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) {
    return handleSellerMutationFailure("tg.disconnect", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  revalidatePath("/kabinet/sozlamalar");
  revalidatePath("/kabinet");
  return result;
}

export async function sendSellerTelegramTestAction(): Promise<
  SellerActionResult<{ dedupeKey: string }>
> {
  const session = await requireSeller();
  const result = await enqueueTelegramTestMessage(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) {
    return handleSellerMutationFailure("tg.test", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  return result;
}

export async function saveSellerMetaFromKabinetAction(input: {
  meta: MetaConnectFormInput;
}): Promise<
  SellerActionResult<{
    slug: string;
    pixelId: string | null;
    hasSecret: boolean;
    currency: "UZS" | "USD" | null;
    usdRateUzs: number | null;
  }>
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:meta:save:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await saveSellerMetaIntegration(
    adminDb(),
    `seller:${session.email}`,
    {
      workspaceId: session.workspaceId,
      input: input.meta,
      auditMode: "seller",
    },
  );
  if (!result.ok) {
    return handleSellerMutationFailure("meta.save", result);
  }

  for (const fSlug of result.funnelSlugs) {
    updateTag(funnelCacheTag(fSlug));
  }
  revalidatePath("/kabinet/ulanishlar");
  revalidatePath("/kabinet/sozlamalar");
  revalidatePath(`/admin/sellers/${result.slug}`);

  return {
    ok: true,
    slug: result.slug,
    pixelId: result.pixelId,
    hasSecret: result.hasSecret,
    currency: result.currency,
    usdRateUzs: result.usdRateUzs,
  };
}

export async function saveSellerMetaTestCodeAction(input: {
  testEventCode: string;
}): Promise<
  SellerActionResult<{
    testEventCode: string | null;
    testEventUntil: string | null;
  }>
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:meta:test:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await saveMetaTestEventCode(
    adminDb(),
    `seller:${session.email}`,
    {
      workspaceId: session.workspaceId,
      testEventCode: input.testEventCode,
    },
  );
  if (!result.ok) {
    return handleSellerMutationFailure("meta.test_code", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  return result;
}

export async function saveSellerCrmWebhookAction(input: {
  url: string;
}): Promise<
  SellerActionResult<{ url: string; secretOnce: string | null; connectedAt: string }>
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:crm:save:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await saveCrmWebhookUrl(
    adminDb(),
    `seller:${session.email}`,
    {
      workspaceId: session.workspaceId,
      url: input.url,
    },
  );
  if (!result.ok) {
    return handleSellerMutationFailure("crm.save", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  return result;
}

export async function rotateSellerCrmSecretAction(): Promise<
  SellerActionResult<{ secretOnce: string }>
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:crm:rotate:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await rotateCrmWebhookSecret(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) {
    return handleSellerMutationFailure("crm.rotate", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  return result;
}

export async function sendSellerCrmTestAction(): Promise<
  SellerActionResult<{ dedupeKey: string }>
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:crm:test:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await enqueueCrmWebhookTest(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) {
    return handleSellerMutationFailure("crm.test", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  return result;
}

export async function disconnectSellerCrmAction(): Promise<
  { ok: true } | MutationFailure
> {
  const session = await requireSeller();
  const result = await disconnectCrmWebhook(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) {
    return handleSellerMutationFailure("crm.disconnect", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  return { ok: true };
}

export async function saveSellerOsonPochtaKeyAction(input: {
  apiKey?: string;
  unitWeightG: number;
}): Promise<
  SellerActionResult<{
    integrationId: string;
    unitWeightG: number;
    keyChanged: boolean;
  }>
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:pochta:key:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await saveOsonPochtaKeyAndWeight(
    adminDb(),
    `seller:${session.email}`,
    {
      workspaceId: session.workspaceId,
      apiKey: input.apiKey,
      unitWeightG: input.unitWeightG,
    },
  );
  if (!result.ok) {
    return handleSellerMutationFailure("pochta.key", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  revalidatePath(`/admin/sellers/${session.workspaceSlug}`);
  return result;
}

export async function saveSellerOsonPochtaWebhookSecretAction(input: {
  webhookSecret: string;
}): Promise<{ ok: true } | MutationFailure> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:pochta:whsec:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await saveOsonPochtaWebhookSecret(
    adminDb(),
    `seller:${session.email}`,
    {
      workspaceId: session.workspaceId,
      webhookSecret: input.webhookSecret,
    },
  );
  if (!result.ok) {
    return handleSellerMutationFailure("pochta.webhook_secret", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  revalidatePath(`/admin/sellers/${session.workspaceSlug}`);
  return { ok: true };
}

export async function setSellerOsonPochtaTestModeAction(input: {
  testMode: boolean;
}): Promise<SellerActionResult<{ testMode: boolean }>> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:pochta:mode:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await setOsonPochtaTestMode(
    adminDb(),
    `seller:${session.email}`,
    {
      workspaceId: session.workspaceId,
      testMode: input.testMode,
    },
  );
  if (!result.ok) {
    return handleSellerMutationFailure("pochta.test_mode", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  revalidatePath(`/admin/sellers/${session.workspaceSlug}`);
  return result;
}

export async function disconnectSellerOsonPochtaAction(): Promise<
  { ok: true } | MutationFailure
> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:pochta:disc:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }

  const result = await disconnectOsonPochta(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) {
    return handleSellerMutationFailure("pochta.disconnect", result);
  }

  revalidatePath("/kabinet/ulanishlar");
  revalidatePath(`/admin/sellers/${session.workspaceSlug}`);
  return { ok: true };
}

export async function updateSellerOrderAddressAction(input: {
  orderId: string;
  orderNumber: number;
  region: string;
  district: string;
  address?: string | null;
  comment?: string | null;
  expectedUpdatedAt: string;
}): Promise<
  SellerActionResult<{
    changed: boolean;
    fields: OrderAddressField[];
    updatedAt: string;
  }>
> {
  const session = await requireSeller({ allowOperator: true });
  const result = await updateOrderAddress(adminDb(), {
    workspaceId: session.workspaceId,
    orderId: input.orderId,
    region: input.region,
    district: input.district,
    address: input.address,
    comment: input.comment,
    expectedUpdatedAt: input.expectedUpdatedAt,
    actor: `seller:${session.email}`,
    auditActorEmail: `seller:${session.email}`,
  });

  if (!result.ok) {
    return handleSellerMutationFailure("order.address", result);
  }

  if (result.changed) {
    scheduleAfter(() => runOrderOutboxFastPath(input.orderId));
    revalidatePath(`/admin/orders/${input.orderNumber}`);
    revalidatePath("/admin/orders");
    revalidatePath("/kabinet/buyurtmalar");
    revalidatePath(`/kabinet/buyurtmalar/${input.orderNumber}`);
  }

  return result;
}

function refreshOrderViews(orderNumber: number) {
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderNumber}`);
  revalidatePath("/kabinet");
  revalidatePath("/kabinet/buyurtmalar");
  revalidatePath(`/kabinet/buyurtmalar/${orderNumber}`);
}

export async function applySellerOrderAction(input: {
  orderId: string;
  orderNumber: number;
  action: OperatorAction;
  cancelReason?: CancelReasonCode | null;
  expectedVersion: number;
}): Promise<SellerActionResult<{ changed: boolean }>> {
  const session = await requireSeller({ allowOperator: true });
  const result = await applyOperatorAction(adminDb(), {
    workspaceId: session.workspaceId,
    orderId: input.orderId,
    action: input.action,
    cancelReason: input.cancelReason,
    expectedVersion: input.expectedVersion,
    actor: `seller:${session.email}`,
  });
  // Summa xatosida ham ops xabari navbatda turadi
  if (result.ok ? result.changed : result.code === "CONFLICT") {
    scheduleAfter(() => runOrderOutboxFastPath(input.orderId));
  }
  if (!result.ok) return handleSellerMutationFailure("order.action", result);
  refreshOrderViews(input.orderNumber);
  return result;
}

/** Pochtaga berish yoki bekor qilish: Telegram'dagi 📮 va ↩️ tugmalari bilan bir xil. */
export async function sellerPochtaAction(input: {
  orderId: string;
  orderNumber: number;
  action: "send" | "cancel";
}): Promise<SellerActionResult<{ changed: boolean }>> {
  const session = await requireSeller({ allowOperator: true });
  const target = {
    workspaceId: session.workspaceId,
    orderId: input.orderId,
    actor: `seller:${session.email}`,
  };
  const result =
    input.action === "cancel"
      ? await cancelSellerShipment(adminDb(), target)
      : await requestSellerShipment(adminDb(), target);
  if (!result.ok) return handleSellerMutationFailure("order.pochta", result);
  if (result.changed) scheduleAfter(() => runOrderOutboxFastPath(input.orderId));
  refreshOrderViews(input.orderNumber);
  return result;
}

export async function saveSellerOrderFollowupAction(input: {
  orderId: string;
  orderNumber: number;
  note: string;
  callbackLocal: string;
  previous: { note: string; callbackLocal: string };
}): Promise<SellerActionResult<{ changed: boolean }>> {
  const session = await requireSeller({ allowOperator: true });
  const result = await saveOrderFollowup(adminDb(), {
    workspaceId: session.workspaceId,
    orderId: input.orderId,
    note: input.note,
    callbackLocal: input.callbackLocal,
    previous: input.previous,
    actor: `seller:${session.email}`,
  });
  if (!result.ok) return handleSellerMutationFailure("order.followup", result);
  refreshOrderViews(input.orderNumber);
  return result;
}

export async function saveSellerFormSourceAction(input: {
  funnelId: string;
  rotate: boolean;
}): Promise<SellerActionResult<{ urlOnce: string | null }>> {
  const session = await requireSeller();
  const allowed = await hitPostgresRateLimit(
    `seller:lead_form:${session.workspaceId}`,
    3600,
    20,
  );
  if (!allowed) {
    return {
      ok: false,
      code: "VALIDATION",
      error: tSeller("seller.connections.rateLimited"),
    };
  }
  const result = await saveFormSource(adminDb(), `seller:${session.email}`, {
    workspaceId: session.workspaceId,
    funnelId: input.funnelId,
    rotate: input.rotate === true,
  });
  if (!result.ok) return handleSellerMutationFailure("lead_form.save", result);
  revalidatePath("/kabinet/ulanishlar");
  return result;
}

export async function setSellerAgentChoiceAction(input: {
  caller: "seller" | "agent";
}): Promise<{ ok: true } | MutationFailure> {
  const session = await requireSeller();
  if (input.caller !== "seller" && input.caller !== "agent") {
    return { ok: false, code: "VALIDATION", error: tSeller("seller.connections.dbError") };
  }
  const result = await setSellerAgentChoice(adminDb(), `seller:${session.email}`, {
    workspaceId: session.workspaceId,
    caller: input.caller,
  });
  if (!result.ok) return { ok: false, code: "VALIDATION", error: result.error };
  revalidatePath("/kabinet/ulanishlar");
  return { ok: true };
}

export async function addOperatorAction(input: { email: string }): Promise<OperatorIssued> {
  const session = await requireSeller();
  const result = await addOperator(adminDb(), createSupabaseSellerMemberStore(), session, input.email);
  if (result.ok) revalidatePath("/kabinet/sozlamalar");
  return result;
}

export async function resetOperatorPasswordAction(input: {
  userId: string;
}): Promise<OperatorIssued> {
  const session = await requireSeller();
  return resetOperatorPassword(createSupabaseSellerMemberStore(), session, input.userId);
}

export async function removeOperatorAction(input: {
  userId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireSeller();
  const result = await removeOperator(createSupabaseSellerMemberStore(), session, input.userId);
  if (result.ok) revalidatePath("/kabinet/sozlamalar");
  return result;
}

export async function disconnectSellerFormSourceAction(): Promise<
  { ok: true } | MutationFailure
> {
  const session = await requireSeller();
  const result = await disconnectFormSource(
    adminDb(),
    `seller:${session.email}`,
    session.workspaceId,
  );
  if (!result.ok) return handleSellerMutationFailure("lead_form.disconnect", result);
  revalidatePath("/kabinet/ulanishlar");
  return result;
}
