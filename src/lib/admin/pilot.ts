import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import {
  buildCancelReasonStats,
  getCancelReasonStats,
  type CancelReasonStats,
} from "@/lib/orders/cancel-reason-stats";
import {
  evaluatePilotCriteria,
  fulfillmentMetricsSchema,
  getE2EFixtureFulfillmentMetrics,
  getE2EFixturePilotMetrics,
  pilotMetricsSchema,
  type FulfillmentMetrics,
  type PilotCriteriaEvaluation,
  type PilotFilter,
  type PilotMetrics,
} from "./pilot-shared";

export interface PilotWorkspaceOption {
  id: string;
  name: string;
  slug: string;
  isSample: boolean;
}

export interface PilotPochtaStats {
  total: number;
  delivered: number;
  returned: number;
}

export interface AdminPilotReportData {
  filter: PilotFilter;
  workspaces: PilotWorkspaceOption[];
  selectedWorkspace: PilotWorkspaceOption | null;
  atmosActive: boolean;
  metrics: PilotMetrics | null;
  operatorCodCount: number;
  pochtaStats: PilotPochtaStats;
  fulfillment: FulfillmentMetrics | null;
  cancelReasons: CancelReasonStats | null;
  criteria: PilotCriteriaEvaluation | null;
}

function hasDbEnv(): boolean {
  return (
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  );
}

export async function getOperatorCodCount(
  db: SupabaseClient,
  params: {
    workspaceId: string;
    fromIso: string;
    toIso: string;
  },
): Promise<number> {
  const { count, error } = await db
    .from("order_events")
    .select("id, orders!inner(id)", { count: "exact", head: true })
    .eq("workspace_id", params.workspaceId)
    .eq("type", "stage")
    .eq("to_value", "placed")
    .contains("data", { via: "operator" })
    .gte("orders.created_at", params.fromIso)
    .lt("orders.created_at", params.toIso);

  if (error) {
    throw new Error(`Operator COD sonini o'qishda xato: ${error.message}`);
  }
  return count ?? 0;
}

export async function getAdminPilotReport(
  filter: PilotFilter,
  dbOverride?: SupabaseClient,
): Promise<AdminPilotReportData> {
  if (!dbOverride && !hasDbEnv() && isE2EFixturesEnabled()) {
    const sampleWs: PilotWorkspaceOption = {
      id: "22222222-2222-4222-8222-222222222222",
      name: "E2E Do'kon",
      slug: "test",
      isSample: false,
    };
    const selected =
      filter.seller === "test" || !filter.seller ? sampleWs : null;
    const metrics = selected ? getE2EFixturePilotMetrics() : null;
    const fulfillment = selected ? getE2EFixtureFulfillmentMetrics() : null;
    const cancelReasons = selected
      ? buildCancelReasonStats({
          no_answer: 2,
          refused: 0,
          expensive: 1,
          duplicate: 0,
          other: 0,
          unspecified: 1,
        })
      : null;
    return {
      filter: { ...filter, seller: selected?.slug ?? filter.seller },
      workspaces: [sampleWs],
      selectedWorkspace: selected,
      atmosActive: false,
      metrics,
      operatorCodCount: selected ? 2 : 0,
      pochtaStats: selected
        ? { total: 4, delivered: 2, returned: 1 }
        : { total: 0, delivered: 0, returned: 0 },
      fulfillment,
      cancelReasons,
      criteria: metrics ? evaluatePilotCriteria(metrics, false) : null,
    };
  }

  const db = dbOverride ?? adminDb();
  const { data: wsRows, error: wsErr } = await db
    .from("workspaces")
    .select("id, name, slug")
    .order("created_at", { ascending: true });

  if (wsErr) {
    throw new Error(`Workspaces yuklashda xato: ${wsErr.message}`);
  }

  const workspaces: PilotWorkspaceOption[] = (wsRows ?? []).map((w) => ({
    id: String(w.id),
    name: String(w.name),
    slug: String(w.slug),
    isSample: String(w.slug) === "namuna",
  }));

  const selectedWorkspace = filter.seller
    ? (workspaces.find((w) => w.slug === filter.seller) ?? null)
    : null;

  if (!selectedWorkspace) {
    return {
      filter,
      workspaces,
      selectedWorkspace: null,
      atmosActive: false,
      metrics: null,
      operatorCodCount: 0,
      pochtaStats: { total: 0, delivered: 0, returned: 0 },
      fulfillment: null,
      cancelReasons: null,
      criteria: null,
    };
  }

  const [
    { data: intRow, error: intErr },
    { data: rpcData, error: rpcErr },
    { data: fmData, error: fmErr },
    cancelReasons,
    operatorCodCount,
    pochtaTotalRes,
    pochtaDeliveredRes,
    pochtaReturnedRes,
  ] = await Promise.all([
    db
      .from("integrations")
      .select("status, config")
      .eq("workspace_id", selectedWorkspace.id)
      .eq("provider", "atmos")
      .maybeSingle(),
    db.rpc("pilot_metrics", {
      p_workspace_id: selectedWorkspace.id,
      p_from: filter.fromIso,
      p_to: filter.toIso,
    }),
    db.rpc("fulfillment_metrics", {
      p_workspace_id: selectedWorkspace.id,
      p_from: filter.fromIso,
      p_to: filter.toIso,
    }),
    getCancelReasonStats(db, {
      workspaceId: selectedWorkspace.id,
      fromIso: filter.fromIso,
      toIso: filter.toIso,
    }),
    getOperatorCodCount(db, {
      workspaceId: selectedWorkspace.id,
      fromIso: filter.fromIso,
      toIso: filter.toIso,
    }),
    db
      .from("pochta_shipments")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", selectedWorkspace.id)
      .eq("is_test", false)
      .gte("created_at", filter.fromIso)
      .lt("created_at", filter.toIso),
    db
      .from("pochta_shipments")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", selectedWorkspace.id)
      .eq("is_test", false)
      .eq("state", "delivered")
      .gte("created_at", filter.fromIso)
      .lt("created_at", filter.toIso),
    db
      .from("pochta_shipments")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", selectedWorkspace.id)
      .eq("is_test", false)
      .eq("state", "returned")
      .gte("created_at", filter.fromIso)
      .lt("created_at", filter.toIso),
  ]);

  if (intErr) {
    throw new Error(`Atmos holatini o'qishda xato: ${intErr.message}`);
  }
  if (rpcErr) {
    throw new Error(`pilot_metrics xatosi: ${rpcErr.message}`);
  }
  if (fmErr) {
    throw new Error(`fulfillment_metrics xatosi: ${fmErr.message}`);
  }
  if (pochtaTotalRes.error) {
    throw new Error(`Pochta jo'natmalar soni xatosi: ${pochtaTotalRes.error.message}`);
  }
  if (pochtaDeliveredRes.error) {
    throw new Error(
      `Pochta yetkazildi soni xatosi: ${pochtaDeliveredRes.error.message}`,
    );
  }
  if (pochtaReturnedRes.error) {
    throw new Error(
      `Pochta qaytdi soni xatosi: ${pochtaReturnedRes.error.message}`,
    );
  }

  const atmosCfg =
    intRow?.config && typeof intRow.config === "object"
      ? (intRow.config as Record<string, unknown>)
      : {};
  const atmosActive =
    intRow?.status === "connected" && atmosCfg.test_mode !== true;

  const metrics = pilotMetricsSchema.parse(rpcData);
  const fulfillment = fulfillmentMetricsSchema.parse(fmData);
  const criteria = evaluatePilotCriteria(metrics, atmosActive);

  return {
    filter,
    workspaces,
    selectedWorkspace,
    atmosActive,
    metrics,
    operatorCodCount,
    pochtaStats: {
      total: pochtaTotalRes.count ?? 0,
      delivered: pochtaDeliveredRes.count ?? 0,
      returned: pochtaReturnedRes.count ?? 0,
    },
    fulfillment,
    cancelReasons,
    criteria,
  };
}

export async function getAdminLostLeads24hCount(
  dbOverride?: SupabaseClient,
  now = new Date(),
): Promise<number> {
  if (!dbOverride && !hasDbEnv() && isE2EFixturesEnabled()) {
    return 1;
  }

  const db = dbOverride ?? adminDb();
  const toIso = now.toISOString();
  const fromIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db.rpc("pilot_metrics", {
    p_workspace_id: null,
    p_from: fromIso,
    p_to: toIso,
  });

  if (error) {
    throw new Error(`24 soatlik yo'qolgan lidlar xatosi: ${error.message}`);
  }

  const parsed = pilotMetricsSchema.parse(data);
  return parsed.tg_lost;
}
