import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computeConversionPct } from "@/lib/admin/stats";
import { adminDb } from "@/lib/db/admin";
import { parseTashkentLocal } from "@/lib/orders/operator-actions";
import { CONFIRMED } from "./ad-report";
import { calculateCosts, readCost } from "./costs";

/** Pilot tahlil guruhi: boshlanishdan keyingi dastlabki 50 lid. Keyingi lidlar guruhni o'zgartirmaydi. */
export const COHORT_SIZE = 50;
const MAX_EXCLUDED = 200;

export interface CohortRow {
  number: number;
  created_at: string;
  source: string;
  fulfillment_status: string;
  total_tiyin: string | number;
  /** Birinchi tasdiq vaqti, keyin bekor qilinsa ham qoladi */
  confirmed_at: string | null;
}

export interface CohortParams {
  funnel: string;
  startLocal: string;
  startIso: string | null;
  excluded: number[];
  spendText: string;
  spend: bigint | null;
}

const text = (raw: unknown, max: number) =>
  String((Array.isArray(raw) ? raw[0] : raw) ?? "").trim().slice(0, max);

export function parseCohortParams(
  raw: Record<string, string | string[] | undefined>,
  now = new Date(),
): CohortParams {
  const funnel = text(raw.funnel, 64);
  const startLocal = text(raw.start, 16);
  const startIso = parseTashkentLocal(startLocal) ?? null;
  const spendText = text(raw.spend, 24);
  const excluded = [...new Set(text(raw.exclude, 2000).match(/\d{1,12}/g) ?? [])]
    .map(Number)
    .slice(0, MAX_EXCLUDED);
  return {
    funnel: /^[a-z0-9-]{1,64}$/.test(funnel) ? funnel : "",
    startLocal,
    startIso: startIso && Date.parse(startIso) <= now.getTime() ? startIso : null,
    excluded,
    spendText,
    spend: readCost(spendText),
  };
}

/** `rows` — lid kelgan tartibda, ko'pi bilan COHORT_SIZE ta. Bekor qilingan lid ham hisobda. */
export function summarizeCohort(rows: readonly CohortRow[], visits: number, spend: bigint | null) {
  const count = (test: (row: CohortRow) => boolean) => rows.filter(test).length;
  const status = (value: string) => count((row) => row.fulfillment_status === value);
  const leads = rows.length;
  const site = count((row) => row.source === "site");
  const confirmed = count((row) => CONFIRMED.has(row.fulfillment_status));
  const everConfirmed = count((row) => row.confirmed_at !== null || CONFIRMED.has(row.fulfillment_status));
  const cancelledAfterConfirm = count((row) => row.confirmed_at !== null && row.fulfillment_status === "cancelled");
  const delivered = status("delivered");
  const returned = status("returned");
  const cancelled = status("cancelled");
  const deliveredTiyin = rows
    .filter((row) => row.fulfillment_status === "delivered")
    .reduce((sum, row) => sum + BigInt(row.total_tiyin), 0n);
  const costs = calculateCosts({ leads, confirmed, delivered, deliveredTiyin }, spend, null, null);
  return {
    full: leads >= COHORT_SIZE,
    leads,
    site,
    form: leads - site,
    visits,
    everConfirmed,
    cancelledAfterConfirm,
    confirmed,
    shipped: status("shipped"),
    delivered,
    returned,
    cancelled,
    open: leads - delivered - returned - cancelled,
    deliveredTiyin,
    siteConversionPct: computeConversionPct(site, visits),
    confirmedPct: computeConversionPct(confirmed, leads),
    deliveredPct: computeConversionPct(delivered, leads),
    finishedPct: computeConversionPct(delivered, delivered + returned),
    costPerLead: costs.lead,
    costPerDelivery: costs.delivery,
    roasHundredths: costs.roasHundredths,
  };
}

export type CohortSummary = ReturnType<typeof summarizeCohort>;

export interface CohortFunnel {
  slug: string;
  name: string;
}

export interface CohortReport {
  rows: CohortRow[];
  summary: CohortSummary;
  computedAt: string;
}

/** Bitta do'kon va bitta voronka. null — voronka topilmadi yoki boshlanish vaqti yo'q. */
export async function getPilotCohort(
  workspaceId: string,
  params: CohortParams,
  db: SupabaseClient = adminDb(),
  now = new Date(),
): Promise<{ funnels: CohortFunnel[]; report: CohortReport | null }> {
  const { data: funnelRows, error: funnelErr } = await db
    .from("funnels")
    .select("id, slug, products(name)")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true });
  if (funnelErr) throw new Error(`Pilot guruhi, voronkalar: ${funnelErr.message}`);
  const funnels = (funnelRows ?? []).map((row) => {
    const product = Array.isArray(row.products) ? row.products[0] : row.products;
    return { slug: String(row.slug), name: product?.name ? String(product.name) : String(row.slug) };
  });
  const funnel = (funnelRows ?? []).find((row) => row.slug === params.funnel);
  if (!funnel || !params.startIso) return { funnels, report: null };

  const computedAt = now.toISOString();
  let orders = db
    .from("orders")
    .select("number, created_at, source, fulfillment_status, total_tiyin, confirmed_at")
    .eq("workspace_id", workspaceId)
    .eq("funnel_id", funnel.id)
    .gte("created_at", params.startIso)
    .lte("created_at", computedAt);
  if (params.excluded.length > 0) {
    orders = orders.not("number", "in", `(${params.excluded.join(",")})`);
  }
  const { data, error } = await orders
    .order("created_at", { ascending: true })
    .order("number", { ascending: true })
    .limit(COHORT_SIZE);
  if (error) throw new Error(`Pilot guruhi, buyurtmalar: ${error.message}`);
  const rows = (data ?? []) as CohortRow[];

  // Guruh to'lgan bo'lsa tashriflar ham oxirgi lidgacha: keyingi trafik konversiyani pasaytirmasin
  const until = rows.length >= COHORT_SIZE ? rows[rows.length - 1].created_at : computedAt;
  const { count, error: visitErr } = await db
    .from("visits")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("funnel_id", funnel.id)
    .gte("created_at", params.startIso)
    .lte("created_at", until);
  if (visitErr) throw new Error(`Pilot guruhi, tashriflar: ${visitErr.message}`);

  return {
    funnels,
    report: { rows, summary: summarizeCohort(rows, count ?? 0, params.spend), computedAt },
  };
}
