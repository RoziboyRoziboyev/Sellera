import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ERASE_CONFIRM_WORD } from "@/lib/ops/hygiene-limits";
import { normalize as normalizePhone } from "@/lib/phone";
import { tAdmin } from "./i18n";

export interface EraseCustomerSummary {
  ok: true;
  blocked: boolean;
  openOrders: number;
  orders: number;
  customers: number;
  workspaces: number;
  dryRun: boolean;
}

export interface EraseCustomerFailure {
  ok: false;
  error: string;
}

export type EraseCustomerResult = EraseCustomerSummary | EraseCustomerFailure;

function parseEraseRpcPayload(
  raw: unknown,
  dryRun: boolean,
): EraseCustomerSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  return {
    ok: true,
    blocked: Boolean(obj.blocked),
    openOrders: Number(obj.open_orders ?? 0),
    orders: Number(obj.orders ?? 0),
    customers: Number(obj.customers ?? 0),
    workspaces: Number(obj.workspaces ?? 0),
    dryRun,
  };
}

/**
 * Xaridor telefon bo'yicha barcha workspace'larda dry-run tekshiruvi.
 * Telefon hech qachon log, xato matni yoki javobga chiqarilmaydi.
 */
export async function previewCustomerErase(
  db: SupabaseClient,
  actorEmail: string,
  rawPhone: string,
): Promise<EraseCustomerResult> {
  const norm = normalizePhone(rawPhone);
  if (!norm.ok) {
    return { ok: false, error: tAdmin("admin.privacy.invalidPhone") };
  }

  try {
    const { data, error } = await db.rpc("erase_customer_data", {
      p_phone: norm.phone,
      p_actor_email: actorEmail,
      p_dry_run: true,
    });
    if (error) {
      return { ok: false, error: tAdmin("admin.privacy.internalError") };
    }
    const parsed = parseEraseRpcPayload(data, true);
    if (!parsed) {
      return { ok: false, error: tAdmin("admin.privacy.internalError") };
    }
    return parsed;
  } catch {
    return { ok: false, error: tAdmin("admin.privacy.internalError") };
  }
}

/**
 * Xaridor ma'lumotlarini anonimlashtirish (tasdiq so'zi = "O'CHIRISH").
 * Telefon hech qachon log, xato matni yoki javobga chiqarilmaydi.
 */
export async function executeCustomerErase(
  db: SupabaseClient,
  actorEmail: string,
  rawPhone: string,
  confirmationText: string,
): Promise<EraseCustomerResult> {
  const norm = normalizePhone(rawPhone);
  if (!norm.ok) {
    return { ok: false, error: tAdmin("admin.privacy.invalidPhone") };
  }

  if (confirmationText.trim() !== ERASE_CONFIRM_WORD) {
    return { ok: false, error: tAdmin("admin.privacy.confirmMismatch") };
  }

  try {
    const { data, error } = await db.rpc("erase_customer_data", {
      p_phone: norm.phone,
      p_actor_email: actorEmail,
      p_dry_run: false,
    });
    if (error) {
      return { ok: false, error: tAdmin("admin.privacy.internalError") };
    }
    const parsed = parseEraseRpcPayload(data, false);
    if (!parsed) {
      return { ok: false, error: tAdmin("admin.privacy.internalError") };
    }
    return parsed;
  } catch {
    return { ok: false, error: tAdmin("admin.privacy.internalError") };
  }
}
