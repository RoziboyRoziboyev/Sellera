import type { SupabaseClient } from "@supabase/supabase-js";

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

export interface DailyOrderPoint {
  /** Toshkent kuni, YYYY-MM-DD */
  day: string;
  leads: number;
  placed: number;
}

/** Vaqtni Toshkent (UTC+5) kuniga o'giradi: YYYY-MM-DD. */
export function toTashkentDay(value: string | number | Date): string {
  return new Date(new Date(value).getTime() + TASHKENT_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

/** "2026-12-22" → "22.12" */
export function formatDayLabel(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}`;
}

export function buildDailyPoints(
  rows: Array<{ created_at: string; stage: string }>,
  days: number,
  now = new Date(),
): DailyOrderPoint[] {
  const points = Array.from({ length: days }, (_, i) => ({
    day: toTashkentDay(now.getTime() - (days - 1 - i) * DAY_MS),
    leads: 0,
    placed: 0,
  }));
  const byDay = new Map(points.map((p) => [p.day, p]));
  for (const row of rows) {
    const point = byDay.get(toTashkentDay(row.created_at));
    if (!point) continue;
    point.leads += 1;
    if (row.stage === "placed") point.placed += 1;
  }
  return points;
}

/**
 * Kunlik lidlar soni (lid kelgan kun bo'yicha). `workspaceId: null` — barcha do'konlar,
 * faqat asoschi paneli uchun.
 * PostgREST javobi 1000 qator bilan cheklangani uchun sahifalab o'qiladi. MAX_PAGES dan
 * oshsa null qaytadi: chala grafik ko'rsatgandan ko'ra ko'rsatmagan yaxshi.
 */
export async function getDailyOrderStats(
  db: SupabaseClient,
  params: { workspaceId: string | null; days: number; now?: Date },
): Promise<DailyOrderPoint[] | null> {
  const now = params.now ?? new Date();
  const firstDay = toTashkentDay(now.getTime() - (params.days - 1) * DAY_MS);
  const fromIso = new Date(`${firstDay}T00:00:00.000+05:00`).toISOString();
  const rows: Array<{ created_at: string; stage: string }> = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    let query = db
      .from("orders")
      .select("id, created_at, stage")
      .gte("created_at", fromIso)
      .lte("created_at", now.toISOString());
    if (params.workspaceId !== null) {
      query = query.eq("workspace_id", params.workspaceId);
    }
    const { data, error } = await query
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Kunlik statistika xatosi: ${error.message}`);
    }
    const batch = data ?? [];
    for (const row of batch) {
      rows.push({ created_at: String(row.created_at), stage: String(row.stage) });
    }
    if (batch.length < PAGE_SIZE) {
      return buildDailyPoints(rows, params.days, now);
    }
  }
  return null;
}
