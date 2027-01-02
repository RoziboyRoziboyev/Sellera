import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import type { MutationFailure } from "@/lib/integrations/mutation-types";
import { CANCEL_REASON_CODES, type CancelReasonCode } from "./cancel-reasons";

/** Telegram guruhidagi tugmalar bilan bir xil amallar, o'sha RPC'lar orqali. */
export const OPERATOR_ACTIONS = [
  "call",
  "confirm",
  "cancel",
  "ship",
  "deliver",
  "return",
] as const;
export type OperatorAction = (typeof OPERATOR_ACTIONS)[number];

const actionInputSchema = z
  .object({
    orderId: z.uuid(),
    action: z.enum(OPERATOR_ACTIONS),
    cancelReason: z
      .enum(CANCEL_REASON_CODES as [CancelReasonCode, ...CancelReasonCode[]])
      .nullish(),
    expectedStatus: z.enum(["new", "confirmed", "shipped", "delivered", "returned", "cancelled"]),
  })
  .refine((v) => v.action !== "cancel" || Boolean(v.cancelReason));

type RpcErrorRule = [match: string, code: MutationFailure["code"], text: string];

const RPC_ERRORS: RpcErrorRule[] = [
  ["PAYMENT_IN_PROGRESS", "CONFLICT", "Mijoz hozir onlayn to'layapti. 15 daqiqadan keyin qayta urining."],
  ["ALREADY_PAID_PARTIAL", "CONFLICT", "Buyurtmada to'lov bor. Avval to'lov holatini tekshiring."],
  ["SHIPMENT_ACTIVE", "CONFLICT", "Avval pochtadagi jo'natmani bekor qiling"],
  ["PRICE_MISMATCH", "CONFLICT", "Buyurtma summasida nomuvofiqlik bor, holat o'zgarmadi. Sellera'ga xabar yuborildi."],
  ["INVALID_TRANSITION", "CONFLICT", "Bu holatda amalni bajarib bo'lmaydi. Sahifani yangilang."],
  ["ORDER_NOT_FOUND", "NOT_FOUND", "Buyurtma topilmadi"],
  ["CUSTOMER_ERASED", "CONFLICT", "Mijoz ma'lumoti o'chirilgan"],
  ["FOLLOWUP_CONFLICT", "CONFLICT", "Boshqa xodim izoh yoki vaqtni o'zgartirgan. Yangisini ko'rib, qayta saqlang."],
  ["CALLBACK_CLOSED", "CONFLICT", "Qayta aloqa vaqti faqat yangi buyurtmaga qo'yiladi"],
  ["INVALID_CALLBACK", "VALIDATION", "Kelajakdagi vaqtni tanlang (ko'pi bilan 60 kun)"],
  ["INVALID_NOTE", "VALIDATION", "Izoh 500 belgidan oshmasin"],
];

function mapRpcError(message: string): MutationFailure {
  const rule = RPC_ERRORS.find(([match]) => message.includes(match));
  if (rule) return { ok: false, code: rule[1], error: rule[2] };
  return {
    ok: false,
    code: "DB_ERROR",
    error: sanitizeAdminError(message) ?? "Noma'lum xato",
  };
}

export async function applyOperatorAction(
  db: SupabaseClient,
  input: {
    workspaceId: string;
    orderId: string;
    action: OperatorAction;
    cancelReason?: CancelReasonCode | null;
    /** Tugma bosilgan sahifadagi holat. Boshqa xodim uni o'zgartirgan bo'lsa baza amalni bajarmaydi. */
    expectedStatus: string;
    actor: string;
  },
): Promise<{ ok: true; changed: boolean } | MutationFailure> {
  const parsed = actionInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "VALIDATION", error: "Amal parametrlari noto'g'ri" };
  }
  const { orderId, action, cancelReason, expectedStatus } = parsed.data;
  const { data, error } = await db.rpc("apply_operator_action", {
    p_workspace_id: input.workspaceId,
    p_order_id: orderId,
    p_action: action,
    p_actor: input.actor,
    p_expected_status: expectedStatus,
    p_cancel_reason: action === "cancel" ? cancelReason : null,
  });

  if (error) {
    if (
      error.message.includes("PRICE_MISMATCH") &&
      (action === "confirm" || action === "deliver")
    ) {
      const { error: alertErr } = await db.rpc("enqueue_ops_alert", {
        p_workspace_id: input.workspaceId,
        p_order_id: orderId,
        p_alert: "price_mismatch",
        p_action: action,
      });
      if (alertErr) {
        console.error("[operator-action] ops alert xatosi:", sanitizeAdminError(alertErr.message));
      }
    }
    return mapRpcError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  const changed = Boolean(row?.changed);
  if (changed && action !== "call") {
    await writeAdminAuditLog(db, {
      actorEmail: input.actor,
      action: `order.operator.${action}`,
      entityType: "order",
      entityId: orderId,
      workspaceId: input.workspaceId,
      before: { fulfillment_status: row?.from_status ?? null },
      after: { fulfillment_status: row?.to_status ?? null },
    });
  }
  return { ok: true, changed };
}

const LOCAL_MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** `datetime-local` qiymati Toshkent vaqti deb o'qiladi. Bo'sh → null, noto'g'ri → undefined. */
export function parseTashkentLocal(value: string): string | null | undefined {
  const v = value.trim();
  if (!v) return null;
  if (!LOCAL_MINUTE.test(v)) return undefined;
  const ms = Date.parse(`${v}:00+05:00`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export async function saveOrderFollowup(
  db: SupabaseClient,
  input: {
    workspaceId: string;
    orderId: string;
    note: string;
    callbackLocal: string;
    /** Sahifa ochilgandagi qiymatlar: boshqa xodimning yangi yozuvi ustidan yozilmasin. */
    previous: { note: string; callbackLocal: string };
    actor: string;
  },
): Promise<{ ok: true; changed: boolean } | MutationFailure> {
  const parsed = z
    .object({
      orderId: z.uuid(),
      note: z.string().max(2000),
      callbackLocal: z.string().max(40),
      previous: z.object({ note: z.string().max(2000), callbackLocal: z.string().max(40) }),
    })
    .safeParse(input);
  const callbackAt = parsed.success
    ? parseTashkentLocal(parsed.data.callbackLocal)
    : undefined;
  const prevCallbackAt = parsed.success
    ? parseTashkentLocal(parsed.data.previous.callbackLocal)
    : undefined;
  if (!parsed.success || callbackAt === undefined || prevCallbackAt === undefined) {
    return { ok: false, code: "VALIDATION", error: "Izoh yoki vaqt noto'g'ri" };
  }
  const { data, error } = await db.rpc("save_order_followup", {
    p_workspace_id: input.workspaceId,
    p_order_id: parsed.data.orderId,
    p_note: parsed.data.note,
    p_callback_at: callbackAt,
    p_prev_note: parsed.data.previous.note,
    p_prev_callback_at: prevCallbackAt,
    p_actor: input.actor,
  });
  if (error) return mapRpcError(error.message);
  return { ok: true, changed: data === true };
}
