import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";

export const AD_LEVELS = ["campaign", "adset", "ad"] as const;
export type AdLevel = (typeof AD_LEVELS)[number];

export function parseAdLevel(raw: unknown): AdLevel {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return AD_LEVELS.find((level) => level === value) ?? "campaign";
}

export interface AdOrderRow {
  created_at: string;
  fulfillment_status: string;
  total_tiyin: number | string;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  fb_campaign_id: string | null;
  fb_adset_id: string | null;
  fb_ad_id: string | null;
}

export interface AdReportCounts {
  leads: number;
  confirmed: number;
  delivered: number;
  returned: number;
  cancelled: number;
  deliveredTiyin: bigint;
}

export interface AdReportLine extends AdReportCounts {
  key: string;
  /** null — buyurtmada reklama belgisi yo'q */
  name: string | null;
}

export interface AdReport {
  lines: AdReportLine[];
  total: AdReportCounts;
}

/** HOZIRGI holat: tasdiqlangan yoki undan keyingi bosqichda. Tasdiqlanib, keyin bekor bo'lgani kirmaydi. */
export const CONFIRMED = new Set(["confirmed", "shipped", "delivered", "returned"]);
const UNMARKED_KEY = "unmarked";

function emptyCounts(): AdReportCounts {
  return {
    leads: 0,
    confirmed: 0,
    delivered: 0,
    returned: 0,
    cancelled: 0,
    deliveredTiyin: 0n,
  };
}

/** Facebook almashtirmagan makros ("{{ad.name}}") haqiqiy nom emas. */
function clean(value: string | null): string | null {
  const text = value?.trim();
  return !text || /^\{\{.*\}\}$/.test(text) ? null : text;
}

function identify(
  row: AdOrderRow,
  level: AdLevel,
): { key: string; name: string | null } {
  const [rawId, rawName] =
    level === "campaign"
      ? [row.fb_campaign_id, row.utm_campaign]
      : level === "adset"
        ? [row.fb_adset_id, row.utm_term]
        : [row.fb_ad_id, row.utm_content];
  const id = clean(rawId);
  const name = clean(rawName);
  if (id) return { key: `id:${id}`, name: name ?? id };
  if (name) return { key: `name:${name}`, name };
  return { key: UNMARKED_KEY, name: null };
}

function add(counts: AdReportCounts, row: AdOrderRow): void {
  counts.leads += 1;
  if (CONFIRMED.has(row.fulfillment_status)) counts.confirmed += 1;
  if (row.fulfillment_status === "returned") counts.returned += 1;
  if (row.fulfillment_status === "cancelled") counts.cancelled += 1;
  if (row.fulfillment_status === "delivered") {
    counts.delivered += 1;
    counts.deliveredTiyin += BigInt(row.total_tiyin);
  }
}

/** Qatorlar eskidan yangiga tartiblangan bo'lsin: kampaniya nomi o'zgarsa, oxirgisi ko'rinadi. */
export function buildAdReport(rows: AdOrderRow[], level: AdLevel): AdReport {
  const lines = new Map<string, AdReportLine>();
  const total = emptyCounts();
  for (const row of rows) {
    const { key, name } = identify(row, level);
    const line = lines.get(key) ?? { key, name, ...emptyCounts() };
    line.name = name;
    add(line, row);
    add(total, row);
    lines.set(key, line);
  }
  return {
    lines: [...lines.values()].sort((a, b) => {
      if ((a.key === UNMARKED_KEY) !== (b.key === UNMARKED_KEY)) {
        return a.key === UNMARKED_KEY ? 1 : -1;
      }
      return b.delivered - a.delivered || b.leads - a.leads;
    }),
    total,
  };
}

/** Yetkazilgan / (yetkazilgan + qaytgan). Natijasi hali noma'lum buyurtmalar sanalmaydi. */
export function deliveredPct(counts: AdReportCounts): number | null {
  const finished = counts.delivered + counts.returned;
  return finished === 0 ? null : Math.round((counts.delivered / finished) * 100);
}

export function confirmedPct(counts: AdReportCounts): number | null {
  return counts.leads === 0
    ? null
    : Math.round((counts.confirmed / counts.leads) * 100);
}

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

function fixtureRows(): AdOrderRow[] {
  const row = (
    campaign: string | null,
    ad: string | null,
    fulfillment_status: string,
  ): AdOrderRow => ({
    created_at: "2026-12-24T05:00:00.000Z",
    fulfillment_status,
    total_tiyin: "19900000",
    utm_campaign: campaign,
    utm_content: ad,
    utm_term: campaign ? "Toshkent 25-45" : null,
    fb_campaign_id: campaign ? `c-${campaign}` : null,
    fb_adset_id: campaign ? `s-${campaign}` : null,
    fb_ad_id: ad ? `a-${ad}` : null,
  });
  return [
    ...Array.from({ length: 6 }, () => row("Soat | Video", "Video 1", "delivered")),
    row("Soat | Video", "Video 2", "returned"),
    row("Soat | Video", "Video 2", "cancelled"),
    ...Array.from({ length: 9 }, () => row("Soat | Rasm", "Rasm 1", "cancelled")),
    row("Soat | Rasm", "Rasm 1", "delivered"),
    row(null, null, "new"),
  ];
}

/** null — buyurtmalar juda ko'p, chala hisobot ko'rsatilmaydi. */
export async function getAdReport(
  params: { workspaceId: string; sinceIso: string; untilIso?: string; level: AdLevel },
  dbOverride?: SupabaseClient,
): Promise<AdReport | null> {
  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return buildAdReport(fixtureRows(), params.level);
  }
  const db = dbOverride ?? adminDb();
  const untilIso = params.untilIso ?? new Date(Date.now() + 1).toISOString();
  const rows: AdOrderRow[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await db
      .from("orders")
      .select(
        "id, created_at, fulfillment_status, total_tiyin, utm_campaign, utm_content, utm_term, fb_campaign_id, fb_adset_id, fb_ad_id",
      )
      .eq("workspace_id", params.workspaceId)
      .gte("created_at", params.sinceIso)
      .lt("created_at", untilIso)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) throw new Error(`Reklama hisoboti xatosi: ${error.message}`);
    const batch = (data ?? []) as AdOrderRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return buildAdReport(rows, params.level);
  }
  return null;
}
