import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "@/lib/db/admin";
import {
  E2E_FIXTURE_WORKSPACE_ID,
  getE2EFixtureFunnel,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import { isSellerInfoComplete, readSellerInfo } from "@/lib/funnel/schema";
import {
  computeSellerReadiness,
  STALE_CONFIRMED_HOURS,
  STALE_SHIPPED_DAYS,
  type ReadinessInput,
  type SellerReadiness,
} from "./readiness-shared";

export * from "./readiness-shared";

async function countOf(
  promise: PromiseLike<{ count: number | null; error: { message: string } | null }>,
): Promise<number> {
  const { count, error } = await promise;
  if (error) throw new Error(`Tayyorlik so'rovida xato: ${error.message}`);
  return count ?? 0;
}

/**
 * M18: sotuvchining "Pilotga tayyorlik" ma'lumotlarini yig'adi (faqat o'qish).
 * Vault o'qilmaydi — faqat secret_id bor/yo'qligi.
 */
export async function loadReadinessInput(
  workspaceId: string,
  db: SupabaseClient = adminDb(),
  now = new Date(),
): Promise<ReadinessInput | null> {
  const nowMs = now.getTime();
  const sevenDaysAgo = new Date(nowMs - 7 * 86_400_000).toISOString();
  const staleConfirmedBefore = new Date(nowMs - STALE_CONFIRMED_HOURS * 3_600_000).toISOString();
  const staleShippedBefore = new Date(nowMs - STALE_SHIPPED_DAYS * 86_400_000).toISOString();

  const [wsRes, metaRes, pilotRes] = await Promise.all([
    db
      .from("workspaces")
      .select("id, telegram_chat_id, meta_pixel_id")
      .eq("id", workspaceId)
      .maybeSingle(),
    db
      .from("integrations")
      .select("config, secret_id")
      .eq("workspace_id", workspaceId)
      .eq("provider", "meta_capi")
      .maybeSingle(),
    db.rpc("pilot_metrics", {
      p_workspace_id: workspaceId,
      p_from: sevenDaysAgo,
      p_to: now.toISOString(),
    }),
  ]);
  if (wsRes.error) throw new Error(wsRes.error.message);
  if (metaRes.error) throw new Error(metaRes.error.message);
  if (pilotRes.error) throw new Error(pilotRes.error.message);
  if (!wsRes.data) return null;

  const [
    activeFunnelsRes,
    telegramDelivered7d,
    members,
    deliveredLeads,
    staleConfirmed,
    staleShipped,
  ] = await Promise.all([
    db
      .from("funnels")
      .select("id, content")
      .eq("workspace_id", workspaceId)
      .eq("status", "active"),
    countOf(
      db
        .from("outbox")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .like("topic", "telegram.%")
        .eq("status", "done")
        // Guruhsiz yopilgan xabarda done_at yo'q (0027)
        .not("done_at", "is", null)
        .gte("created_at", sevenDaysAgo)
        // Buyurtma xabarlari yoki test xabar; kunlik xulosa/ops xabarlari hisobga olinmaydi
        .or("order_id.not.is.null,payload->>kind.eq.test"),
    ),
    countOf(
      db
        .from("workspace_members")
        .select("user_id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .neq("role", "operator"),
    ),
    countOf(
      db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .not("telegram_message_id", "is", null),
    ),
    countOf(
      db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("stage", "placed")
        .eq("fulfillment_status", "confirmed")
        .lt("confirmed_at", staleConfirmedBefore),
    ),
    countOf(
      db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("stage", "placed")
        .eq("fulfillment_status", "shipped")
        .lt("shipped_at", staleShippedBefore)
        .is("delivered_at", null)
        .is("returned_at", null),
    ),
  ]);

  if (activeFunnelsRes.error) {
    throw new Error(`Tayyorlik so'rovida xato: ${activeFunnelsRes.error.message}`);
  }
  const activeFunnelRows = activeFunnelsRes.data ?? [];

  const metaCfg =
    metaRes.data?.config && typeof metaRes.data.config === "object"
      ? (metaRes.data.config as Record<string, unknown>)
      : {};
  const rawRate = Number(metaCfg.usd_rate_uzs);
  const pilot = (pilotRes.data ?? {}) as Record<string, unknown>;

  return {
    activeFunnels: activeFunnelRows.length,
    sellerInfoMissing: activeFunnelRows.filter(
      (row) => !isSellerInfoComplete(readSellerInfo(row.content)),
    ).length,
    telegramConnected: wsRes.data.telegram_chat_id != null,
    telegramDelivered7d,
    lostLeads7d: Number(pilot.tg_lost ?? 0) || 0,
    hasPixel: Boolean(String(wsRes.data.meta_pixel_id ?? "").trim()),
    hasCapi: metaRes.data?.secret_id != null,
    currency: metaCfg.currency === "USD" ? "USD" : metaCfg.currency === "UZS" ? "UZS" : null,
    usdRateUzs: Number.isFinite(rawRate) && rawRate > 0 ? rawRate : null,
    usdRateSetAt: typeof metaCfg.usd_rate_set_at === "string" ? metaCfg.usd_rate_set_at : null,
    members,
    deliveredLeads,
    staleOrders: staleConfirmed + staleShipped,
  };
}

export async function getSellerReadiness(
  workspaceId: string,
  db: SupabaseClient = adminDb(),
  now = new Date(),
): Promise<SellerReadiness | null> {
  const input = await loadReadinessInput(workspaceId, db, now);
  return input ? computeSellerReadiness(input, now.getTime()) : null;
}

/** Panel uchun: DB yo'q (E2E fixture) yoki xato bo'lsa null — sahifa yiqilmaydi. */
export async function getSellerReadinessSafe(
  workspaceId: string,
): Promise<SellerReadiness | null> {
  const hasDbEnv =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  if (!hasDbEnv) {
    if (isE2EFixturesEnabled() && workspaceId === E2E_FIXTURE_WORKSPACE_ID) {
      const fixture = getE2EFixtureFunnel("test");
      const input: ReadinessInput = {
        activeFunnels: 1,
        sellerInfoMissing:
          fixture && isSellerInfoComplete(fixture.content.seller) ? 0 : 1,
        telegramConnected: false,
        telegramDelivered7d: 0,
        lostLeads7d: 0,
        hasPixel: Boolean(fixture?.workspace.metaPixelId),
        hasCapi: true,
        currency: "UZS",
        usdRateUzs: null,
        usdRateSetAt: null,
        members: 0,
        deliveredLeads: 0,
        staleOrders: 0,
      };
      return computeSellerReadiness(input, Date.now());
    }
    return null;
  }
  try {
    return await getSellerReadiness(workspaceId);
  } catch (err) {
    console.error("[admin] tayyorlik hisoblanmadi", err instanceof Error ? err.message : err);
    return null;
  }
}
