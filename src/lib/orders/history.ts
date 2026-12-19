import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isErasedPhone } from "@/lib/phone";

export interface CustomerOrderHistory {
  total: number;
  delivered: number;
  returned: number;
  cancelled: number;
  open: number;
}

export interface CustomerHistoryQueryParams {
  workspaceId: string;
  customerId: string;
  customerPhone?: string | null;
  before: string;
  excludeOrderId: string;
}

const HISTORY_LIMIT = 200;

/**
 * Buyurtma qatorlaridan mijoz tarixini hisoblaydi (bitta do'kon doirasida).
 * Ochiq buyurtma: confirmed/shipped (stage'dan qat'i nazar) YOKI (placed + new).
 */
export function summarizeCustomerHistory(
  rows: Array<{ fulfillment_status: string; stage: string }>,
): CustomerOrderHistory {
  let delivered = 0;
  let returned = 0;
  let cancelled = 0;
  let open = 0;

  for (const row of rows) {
    const status = row.fulfillment_status;
    if (status === "delivered") {
      delivered += 1;
    } else if (status === "returned") {
      returned += 1;
    } else if (status === "cancelled") {
      cancelled += 1;
    }

    if (
      status === "confirmed" ||
      status === "shipped" ||
      (row.stage === "placed" && status === "new")
    ) {
      open += 1;
    }
  }

  return {
    total: rows.length,
    delivered,
    returned,
    cancelled,
    open,
  };
}

/**
 * Shu workspace va shu mijozning joriy buyurtmadan OLDINGI buyurtmalari tarixi.
 * O'chirilgan mijoz (`isErasedPhone`) uchun `null` qaytaradi.
 */
export async function getCustomerHistory(
  db: SupabaseClient,
  params: CustomerHistoryQueryParams,
): Promise<CustomerOrderHistory | null> {
  if (isErasedPhone(params.customerPhone)) {
    return null;
  }

  const { data, error } = await db
    .from("orders")
    .select("fulfillment_status, stage")
    .eq("workspace_id", params.workspaceId)
    .eq("customer_id", params.customerId)
    .lt("created_at", params.before)
    .neq("id", params.excludeOrderId)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT);

  if (error) {
    const err = new Error("Mijoz tarixini o'qishda xato");
    (err as Error & { code?: string }).code = error.code ?? "db_error";
    throw err;
  }

  return summarizeCustomerHistory(
    (data ?? []) as Array<{ fulfillment_status: string; stage: string }>,
  );
}

/**
 * Xatoda xabar/sahifa yiqilmasligi uchun xavfsiz o'ram.
 * Logga faqat xato kodi tushadi (telefon, ism yoki customerId yozilmaydi).
 */
export async function getCustomerHistorySafe(
  db: SupabaseClient,
  params: CustomerHistoryQueryParams,
): Promise<CustomerOrderHistory | null> {
  try {
    return await getCustomerHistory(db, params);
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err && typeof err.code === "string"
        ? err.code
        : "unknown";
    console.error("[orders/history]", code);
    return null;
  }
}
