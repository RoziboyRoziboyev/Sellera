import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CANCEL_REASON_CODES, type CancelReasonCode } from "./cancel-reasons";

export type CancelReasonBucket = CancelReasonCode | "unspecified";

export interface CancelReasonStatItem {
  code: CancelReasonBucket;
  count: number;
  pct: number | null;
}

export interface CancelReasonStats {
  totalCancelled: number;
  items: CancelReasonStatItem[];
}

export function buildCancelReasonStats(
  counts: Record<CancelReasonBucket, number>,
): CancelReasonStats {
  const buckets: CancelReasonBucket[] = [...CANCEL_REASON_CODES, "unspecified"];
  const totalCancelled = buckets.reduce(
    (sum, bucket) => sum + Math.max(0, Number(counts[bucket] ?? 0)),
    0,
  );

  const items: CancelReasonStatItem[] = buckets.map((code) => {
    const count = Math.max(0, Number(counts[code] ?? 0));
    const pct =
      totalCancelled > 0
        ? Math.round((count / totalCancelled) * 1000) / 10
        : null;
    return { code, count, pct };
  });

  return { totalCancelled, items };
}

/**
 * Davr — buyurtmaning `created_at` ustuni bo'yicha.
 * PostgREST 1000 qator chegarasidan qochish uchun 6 ta alohida count(exact, head) so'rovi.
 */
export async function getCancelReasonStats(
  db: SupabaseClient,
  params: {
    workspaceId: string;
    fromIso: string;
    toIso?: string;
  },
): Promise<CancelReasonStats> {
  const buckets: CancelReasonBucket[] = [...CANCEL_REASON_CODES, "unspecified"];

  const results = await Promise.all(
    buckets.map(async (bucket) => {
      let query = db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", params.workspaceId)
        .eq("fulfillment_status", "cancelled")
        .gte("created_at", params.fromIso);

      if (params.toIso) {
        query = query.lt("created_at", params.toIso);
      }

      query =
        bucket === "unspecified"
          ? query.is("cancel_reason", null)
          : query.eq("cancel_reason", bucket);

      const { count, error } = await query;
      if (error) {
        throw new Error(`Bekor qilish sabablari xatosi: ${error.message}`);
      }
      return [bucket, count ?? 0] as const;
    }),
  );

  const counts = Object.fromEntries(results) as Record<
    CancelReasonBucket,
    number
  >;
  return buildCancelReasonStats(counts);
}
