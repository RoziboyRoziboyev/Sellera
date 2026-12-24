import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import type { MutationFailure } from "@/lib/integrations/mutation-types";
import {
  POCHTA_REQUEST_ERRORS,
  type SellerPochtaContext,
} from "@/lib/integrations/oson-pochta-shipments";
import {
  matchPochtaDistrict,
  type PochtaDistrictRow,
} from "@/lib/integrations/pochta-districts";

/** Kabinetdagi pochta tugmasi uchun ulanish holati. Telegram kartasi bilan bir xil shartlar. */
export async function getSellerPochtaContext(
  db: SupabaseClient,
  workspaceId: string,
  orderId: string,
): Promise<SellerPochtaContext> {
  const [intRes, cancelRes] = await Promise.all([
    db
      .from("integrations")
      .select("status, config")
      .eq("workspace_id", workspaceId)
      .eq("provider", "oson_pochta")
      .maybeSingle(),
    db
      .from("outbox")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("order_id", orderId)
      .eq("topic", "pochta.cancel")
      .in("status", ["pending", "processing"]),
  ]);
  if (intRes.error) throw new Error(intRes.error.message);
  if (cancelRes.error) throw new Error(cancelRes.error.message);
  const cfg =
    intRes.data?.config && typeof intRes.data.config === "object"
      ? (intRes.data.config as Record<string, unknown>)
      : {};
  return {
    connected:
      intRes.data?.status === "connected" &&
      typeof cfg.key_verified_at === "string" &&
      cfg.key_verified_at.trim().length > 0 &&
      cfg.has_webhook_secret === true,
    testMode: cfg.test_mode !== false,
    cancelPending: (cancelRes.count ?? 0) > 0,
  };
}

function mapError(message: string): MutationFailure {
  const hit = POCHTA_REQUEST_ERRORS.find(([code]) => message.includes(code));
  return hit
    ? { ok: false, code: "CONFLICT", error: hit[1] }
    : { ok: false, code: "DB_ERROR", error: sanitizeAdminError(message) ?? "Noma'lum xato" };
}

export async function requestSellerShipment(
  db: SupabaseClient,
  input: { workspaceId: string; orderId: string; actor: string },
): Promise<{ ok: true; changed: boolean } | MutationFailure> {
  if (!z.uuid().safeParse(input.orderId).success) return mapError("ORDER_NOT_FOUND");
  const { data: order, error: orderErr } = await db
    .from("orders")
    .select("region, district")
    .eq("id", input.orderId)
    .eq("workspace_id", input.workspaceId)
    .maybeSingle();
  if (orderErr) return mapError(orderErr.message);
  if (!order) return mapError("ORDER_NOT_FOUND");
  if (!order.region?.trim() || !order.district?.trim()) return mapError("REGION_DISTRICT_MISSING");

  const { data: districts, error: districtErr } = await db
    .from("pochta_districts")
    .select("id, region_id, region_name, name_uz, active")
    .eq("active", true);
  if (districtErr) return mapError(districtErr.message);
  const matched = matchPochtaDistrict(
    order.region.trim(),
    order.district.trim(),
    (districts ?? []) as PochtaDistrictRow[],
  );
  if (!matched) return mapError("DISTRICT_NOT_MAPPED");

  const { data, error } = await db.rpc("request_pochta_shipment", {
    p_workspace_id: input.workspaceId,
    p_order_id: input.orderId,
    p_district_id: matched.id,
    p_expected_region: order.region,
    p_expected_district: order.district,
    p_actor: input.actor,
    p_update_id: null,
  });
  if (error) return mapError(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return { ok: true, changed: Boolean(row?.changed) };
}

export async function cancelSellerShipment(
  db: SupabaseClient,
  input: { workspaceId: string; orderId: string; actor: string },
): Promise<{ ok: true; changed: boolean } | MutationFailure> {
  if (!z.uuid().safeParse(input.orderId).success) return mapError("ORDER_NOT_FOUND");
  const { data, error } = await db.rpc("request_pochta_cancel", {
    p_workspace_id: input.workspaceId,
    p_order_id: input.orderId,
    p_actor: input.actor,
    p_update_id: null,
  });
  if (error) return mapError(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return { ok: true, changed: Boolean(row?.changed) };
}
