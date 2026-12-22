import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidRegionDistrict } from "@/config/regions";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import {
  formatZodErrors,
  type MutationFailure,
} from "@/lib/integrations/mutation-types";

export type OrderAddressField = "region" | "district" | "address" | "comment";

const ALLOWED_ADDRESS_FIELDS = new Set<OrderAddressField>([
  "region",
  "district",
  "address",
  "comment",
]);

export function extractAllowedAddressFields(
  data: unknown,
): OrderAddressField[] | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return undefined;
  }
  const raw = (data as Record<string, unknown>).fields;
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const fields = raw.filter(
    (item): item is OrderAddressField =>
      typeof item === "string" &&
      ALLOWED_ADDRESS_FIELDS.has(item as OrderAddressField),
  );
  return fields.length > 0 ? fields : undefined;
}

const orderAddressInputSchema = z.object({
  workspaceId: z.string().uuid(),
  orderId: z.string().uuid(),
  region: z.string().trim().min(1, "Viloyatni tanlang").max(120),
  district: z.string().trim().min(1, "Tumanni tanlang").max(120),
  address: z
    .string()
    .trim()
    .max(500, "Ko'cha/uy 500 belgidan oshmasin")
    .optional()
    .nullable(),
  comment: z
    .string()
    .trim()
    .max(500, "Izoh 500 belgidan oshmasin")
    .optional()
    .nullable(),
});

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
    actor: string;
    auditActorEmail?: string;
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
  if (
    typeof input.expectedUpdatedAt !== "string" ||
    !input.expectedUpdatedAt.trim()
  ) {
    return {
      ok: false,
      code: "CONFLICT",
      error: "Buyurtma o'zgargan, sahifani yangilang",
    };
  }
  const rawExpectedUpdatedAt = input.expectedUpdatedAt;

  const parsed = orderAddressInputSchema.safeParse({
    workspaceId: input.workspaceId,
    orderId: input.orderId,
    region: input.region,
    district: input.district,
    address: input.address,
    comment: input.comment,
  });
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  if (!isValidRegionDistrict(parsed.data.region, parsed.data.district)) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Viloyat yoki tuman ro'yxatga mos emas",
      fieldErrors: { district: "Viloyat yoki tuman ro'yxatga mos emas" },
    };
  }

  const normalizedAddress = parsed.data.address ? parsed.data.address : null;
  const normalizedComment = parsed.data.comment ? parsed.data.comment : null;

  const { data, error } = await db.rpc("update_order_address", {
    p_workspace_id: parsed.data.workspaceId,
    p_order_id: parsed.data.orderId,
    p_region: parsed.data.region,
    p_district: parsed.data.district,
    p_address: normalizedAddress,
    p_comment: normalizedComment,
    p_expected_updated_at: rawExpectedUpdatedAt,
    p_actor: input.actor,
  });

  if (error) {
    if (error.message.includes("STALE_ORDER")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Buyurtma o'zgargan, sahifani yangilang",
      };
    }
    if (error.message.includes("ORDER_NOT_FOUND")) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Buyurtma topilmadi",
      };
    }
    if (error.message.includes("CUSTOMER_ERASED")) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "O'chirilgan mijoz buyurtmasini tahrirlab bo'lmaydi",
      };
    }
    if (error.message.includes("SHIPMENT_ACTIVE")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Avval pochtadagi jo'natmani bekor qiling",
      };
    }
    if (error.message.includes("INVALID_TRANSITION")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu holatdagi buyurtma manzilini tahrirlab bo'lmaydi",
      };
    }
    if (error.message.includes("INVALID_ADDRESS")) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "Manzil ma'lumotlari noto'g'ri",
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
  const fields =
    extractAllowedAddressFields({ fields: row?.changed_fields }) ?? [];
  const updatedAt = row?.updated_at
    ? String(row.updated_at)
    : rawExpectedUpdatedAt;

  if (changed) {
    await writeAdminAuditLog(db, {
      actorEmail: input.auditActorEmail ?? input.actor,
      action: "order.address.update",
      entityType: "order",
      entityId: parsed.data.orderId,
      workspaceId: parsed.data.workspaceId,
      before: null,
      after: { fields },
    });
  }

  return {
    ok: true,
    changed,
    fields,
    updatedAt,
  };
}
