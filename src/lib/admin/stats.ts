import type { AdminPeriod } from "./filters";

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Toshkent (UTC+5) vaqtida davr boshlanishini UTC ISO satr ko'rinishida qaytaradi:
 * - today: bugun 00:00 (+05:00)
 * - 7d: 6 kun oldingi 00:00 (+05:00) (bugunni qo'shganda 7 kun)
 * - 30d: 29 kun oldingi 00:00 (+05:00) (bugunni qo'shganda 30 kun)
 */
export function getTashkentPeriodStartIso(
  period: AdminPeriod,
  now = new Date(),
): string {
  const shifted = new Date(now.getTime() + TASHKENT_OFFSET_MS);
  const startOfTodayShifted = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
  );
  const daysBack = period === "today" ? 0 : period === "7d" ? 6 : 29;
  const startUtcMs =
    startOfTodayShifted - daysBack * DAY_MS - TASHKENT_OFFSET_MS;
  return new Date(startUtcMs).toISOString();
}

export function tashkentDateToUtcStartIso(ymd: string): string {
  return new Date(`${ymd}T00:00:00.000+05:00`).toISOString();
}

export function tashkentDateToUtcEndExclusiveIso(ymd: string): string {
  const startMs = new Date(`${ymd}T00:00:00.000+05:00`).getTime();
  return new Date(startMs + DAY_MS).toISOString();
}

export function formatTashkentDateTime(
  iso: string | null | undefined,
): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  const shifted = new Date(dt.getTime() + TASHKENT_OFFSET_MS);
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = shifted.getUTCFullYear();
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const min = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

/**
 * Konversiya foizini hisoblaydi (1 xona kasr). Maxraj 0 bo'lsa null qaytaradi.
 */
export function computeConversionPct(
  numerator: number,
  denominator: number,
): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return Math.round((numerator / denominator) * 1000) / 10;
}

export interface WorkspaceCountRow {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  visits: number;
  leads: number;
  /** Faqat saytdan kelgani: tashqi forma lidi sahifani ochmaydi, konversiyaga qo'shilmaydi */
  siteLeads: number;
  checkoutOpened: number;
  cod: number;
  paid: number;
  abandoned: number;
  cancelled: number;
}

export interface WorkspaceStatRow extends WorkspaceCountRow {
  leadToVisitPct: number | null;
  codToLeadPct: number | null;
}

export interface AdminOverviewTotals {
  visits: number;
  leads: number;
  checkoutOpened: number;
  cod: number;
  paid: number;
  abandoned: number;
  cancelled: number;
  leadToVisitPct: number | null;
  codToLeadPct: number | null;
}

export interface AdminOverviewSummary {
  rows: WorkspaceStatRow[];
  totals: AdminOverviewTotals;
}

export function buildOverviewSummary(
  countRows: WorkspaceCountRow[],
): AdminOverviewSummary {
  let visits = 0;
  let leads = 0;
  let siteLeads = 0;
  let checkoutOpened = 0;
  let cod = 0;
  let paid = 0;
  let abandoned = 0;
  let cancelled = 0;

  const rows: WorkspaceStatRow[] = countRows.map((row) => {
    visits += row.visits;
    leads += row.leads;
    siteLeads += row.siteLeads;
    checkoutOpened += row.checkoutOpened;
    cod += row.cod;
    paid += row.paid;
    abandoned += row.abandoned;
    cancelled += row.cancelled;

    return {
      ...row,
      leadToVisitPct: computeConversionPct(row.siteLeads, row.visits),
      codToLeadPct: computeConversionPct(row.cod, row.leads),
    };
  });

  return {
    rows,
    totals: {
      visits,
      leads,
      checkoutOpened,
      cod,
      paid,
      abandoned,
      cancelled,
      leadToVisitPct: computeConversionPct(siteLeads, visits),
      codToLeadPct: computeConversionPct(cod, leads),
    },
  };
}

/** ISO vaqt → `datetime-local` qiymati, Toshkent (UTC+5, yozgi vaqt yo'q). */
export function toTashkentLocal(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms)
    ? new Date(ms + 5 * 3_600_000).toISOString().slice(0, 16)
    : "";
}
