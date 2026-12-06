import { adminDb } from "@/lib/db/admin";
import {
  abandonE2EFixtureOrders,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import {
  assertTransition,
  InvalidTransitionError,
  type OrderStage,
} from "@/lib/orders/transitions";

export interface AbandonRow {
  order_id: string;
  workspace_id: string;
  from_stage: string;
}

export interface AbandonStore {
  abandonStale(limit: number, nowIso: string): Promise<AbandonRow[]>;
}

export interface AbandonResult {
  abandoned: number;
  orderIds: string[];
}

export function createSupabaseAbandonStore(): AbandonStore {
  const db = adminDb();
  return {
    async abandonStale(limit, nowIso) {
      const { data, error } = await db.rpc("abandon_stale_orders", {
        p_limit: limit,
        p_now: nowIso,
      });
      if (error) {
        throw new Error(`abandon_stale_orders xatosi: ${error.message}`);
      }
      return (data ?? []) as AbandonRow[];
    },
  };
}

/**
 * Eskirgan to'lanmagan buyurtmalarni `abandoned` holatiga o'tkazadi.
 * Production'da cron doim hozirgi vaqtni uzatadi; `now` faqat testlar uchun.
 */
export async function runAbandon(options?: {
  now?: () => Date;
  limit?: number;
  store?: AbandonStore;
}): Promise<AbandonResult> {
  const nowDate = (options?.now ?? (() => new Date()))();
  const limit = options?.limit ?? 100;

  let rows: AbandonRow[];
  if (!options?.store && isE2EFixturesEnabled()) {
    rows = abandonE2EFixtureOrders(nowDate.getTime(), limit);
  } else {
    const store = options?.store ?? createSupabaseAbandonStore();
    rows = await store.abandonStale(limit, nowDate.toISOString());
  }

  const orderIds: string[] = [];
  for (const row of rows) {
    try {
      assertTransition("stage", row.from_stage as OrderStage, "abandoned");
      orderIds.push(row.order_id);
    } catch (err) {
      if (err instanceof InvalidTransitionError) {
        console.warn(
          `[abandon] Ruxsat etilmagan o'tish o'tkazib yuborildi: ${row.order_id} (${row.from_stage} -> abandoned)`,
        );
        continue;
      }
      throw err;
    }
  }

  return {
    abandoned: orderIds.length,
    orderIds,
  };
}
