import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateTelegramConnectCode } from "@/lib/telegram/connect-code";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import {
  formatZodErrors,
  type MutationFailure,
  type MutationFailureCode,
} from "@/lib/integrations/mutation-types";
import {
  updateOrderAddress as updateOrderAddressShared,
  type OrderAddressField,
} from "@/lib/orders/address";
export {
  regenerateTelegramCode,
  disconnectTelegramGroup,
  enqueueTelegramTestMessage,
} from "@/lib/integrations/telegram-connect";
export {
  changeFunnelStatus,
  createFunnelWithProduct,
  updateFunnelContent,
  updateFunnelSettings,
} from "@/lib/funnel/mutations";
export { saveSellerMetaIntegration } from "@/lib/integrations/meta-connect-service";
export type { MutationFailure, MutationFailureCode };
import {
  writeAdminAuditLog,
} from "@/lib/admin/audit";
import {
  sellerCreateSchema,
  sellerUpdateSchema,
} from "@/lib/admin/validation";

const CONFLICT_MESSAGE = "Boshqa oynada o'zgartirilgan, sahifani yangilang";

function isUniqueViolation(error: { code?: string; message?: string } | null): boolean {
  return error?.code === "23505" || Boolean(error?.message?.includes("duplicate key"));
}

export async function createSeller(
  db: SupabaseClient,
  actorEmail: string,
  rawInput: { name: string; slug: string },
): Promise<
  | { ok: true; workspace: { id: string; name: string; slug: string } }
  | MutationFailure
> {
  const parsed = sellerCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const { name, slug } = parsed.data;
  const { data: existing, error: lookupErr } = await db
    .from("workspaces")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (lookupErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'kon tekshiruvida xato: ${lookupErr.message}`,
    };
  }
  if (existing) {
    return {
      ok: false,
      code: "CONFLICT",
      error: "Bu do'kon slugi allaqachon band",
      fieldErrors: { slug: "Bu do'kon slugi allaqachon band" },
    };
  }

  const connectCode = generateTelegramConnectCode();
  const { data: inserted, error: insertErr } = await db
    .from("workspaces")
    .insert({
      name,
      slug,
      telegram_connect_code: connectCode,
      meta_pixel_id: null,
    })
    .select("id, name, slug")
    .single();

  if (insertErr || !inserted) {
    if (isUniqueViolation(insertErr)) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu do'kon slugi allaqachon band",
        fieldErrors: { slug: "Bu do'kon slugi allaqachon band" },
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'kon yaratishda xato: ${insertErr?.message ?? "noma'lum"}`,
    };
  }

  const workspace = {
    id: String(inserted.id),
    name: String(inserted.name),
    slug: String(inserted.slug),
  };

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "seller.created",
    entityType: "workspace",
    entityId: workspace.id,
    workspaceId: workspace.id,
    before: null,
    after: { name: workspace.name, slug: workspace.slug },
  });

  return { ok: true, workspace };
}

export async function updateSellerName(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
  rawInput: { name: string; expectedUpdatedAt: string },
): Promise<
  | { ok: true; workspace: { id: string; name: string; slug: string; updatedAt: string } }
  | MutationFailure
> {
  const parsed = sellerUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const { data: currentWs, error: loadErr } = await db
    .from("workspaces")
    .select("id, name")
    .eq("id", workspaceId)
    .maybeSingle();
  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!currentWs) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }
  const oldName = String(currentWs.name);

  const nowIso = new Date().toISOString();
  const { data: updatedRows, error: updateErr } = await db
    .from("workspaces")
    .update({
      name: parsed.data.name,
      updated_at: nowIso,
    })
    .eq("id", workspaceId)
    .eq("updated_at", parsed.data.expectedUpdatedAt)
    .select("id, name, slug, updated_at");

  if (updateErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'kon nomini yangilashda xato: ${updateErr.message}`,
    };
  }

  if (!updatedRows || updatedRows.length === 0) {
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  const row = updatedRows[0];
  const workspace = {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    updatedAt: String(row.updated_at),
  };

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "seller.updated",
    entityType: "workspace",
    entityId: workspace.id,
    workspaceId: workspace.id,
    before: { name: oldName },
    after: { name: workspace.name, slug: workspace.slug },
  });

  return { ok: true, workspace };
}

export type AdminFulfillmentActionType = "ship" | "deliver" | "return";

const adminFulfillmentInputSchema = z.object({
  workspaceId: z.string().uuid(),
  orderId: z.string().uuid(),
  action: z.enum(["ship", "deliver", "return"]),
});

export async function applyAdminFulfillmentAction(
  db: SupabaseClient,
  input: {
    workspaceId: string;
    orderId: string;
    action: AdminFulfillmentActionType;
    adminEmail: string;
  },
): Promise<
  | {
      ok: true;
      changed: boolean;
      fromStatus: string | null;
      toStatus: string | null;
      paymentStatus: string | null;
    }
  | MutationFailure
> {
  const parsed = adminFulfillmentInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Buyurtma yoki amal parametrlari noto'g'ri",
    };
  }

  const { workspaceId, orderId, action } = parsed.data;
  const { data, error } = await db.rpc("apply_fulfillment_action", {
    p_workspace_id: workspaceId,
    p_order_id: orderId,
    p_action: action,
    p_actor: `admin:${input.adminEmail}`,
    p_actor_tg_id: null,
    p_update_id: null,
  });

  if (error) {
    if (error.message.includes("SHIPMENT_ACTIVE")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Avval pochtadagi jo'natmani bekor qiling",
      };
    }
    if (error.message.includes("PAYMENT_IN_PROGRESS")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Onlayn to'lov jarayonida — avval to'lov yakunlanishini kuting",
      };
    }
    if (error.message.includes("PRICE_MISMATCH")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Buyurtma summasi mos emas — bazani tekshiring (PRICE_MISMATCH)",
      };
    }
    if (error.message.includes("ORDER_NOT_FOUND")) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Buyurtma topilmadi",
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: sanitizeAdminError(error.message) ?? "Noma'lum xato",
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const changed = Boolean(row?.changed);
  const fromStatus = row?.from_status ? String(row.from_status) : null;
  const toStatus = row?.to_status ? String(row.to_status) : null;
  const paymentStatus = row?.payment_status ? String(row.payment_status) : null;

  if (changed) {
    await writeAdminAuditLog(db, {
      actorEmail: input.adminEmail,
      action: `order.fulfillment.${action}`,
      entityType: "order",
      entityId: orderId,
      workspaceId,
      before: { fulfillment_status: fromStatus },
      after: {
        fulfillment_status: toStatus,
        payment_status: paymentStatus,
      },
    });
  }

  return {
    ok: true,
    changed,
    fromStatus,
    toStatus,
    paymentStatus,
  };
}

export async function updateOrderAddress(
  db: SupabaseClient,
  input: {
    workspaceId: string;
    orderId: string;
    region: string;
    district: string;
    address?: string | null;
    comment?: string | null;
    expectedUpdatedAt: string;
    adminEmail: string;
  },
): Promise<
  | {
      ok: true;
      changed: boolean;
      fields: OrderAddressField[];
      updatedAt: string;
    }
  | MutationFailure
> {
  return updateOrderAddressShared(db, {
    workspaceId: input.workspaceId,
    orderId: input.orderId,
    region: input.region,
    district: input.district,
    address: input.address,
    comment: input.comment,
    expectedUpdatedAt: input.expectedUpdatedAt,
    actor: `admin:${input.adminEmail}`,
    auditActorEmail: input.adminEmail,
  });
}
