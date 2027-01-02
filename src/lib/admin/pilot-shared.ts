import { z } from "zod";
import { isValidYmdDate } from "./filters";

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;

export const pilotLostOrderSchema = z.object({
  number: z.number().int(),
  created_at: z.string(),
  status: z.string().nullable(),
  attempts: z.number().int().nullable(),
  last_error: z.string().nullable(),
});

export const pilotDelayStatsSchema = z.object({
  n: z.number().int().min(0),
  p50: z.number().int().nullable(),
  p95: z.number().int().nullable(),
  max: z.number().int().nullable(),
  unknown: z.number().int().min(0),
});

export const pilotAbandonGroupSchema = pilotDelayStatsSchema.extend({
  over_limit: z.number().int().min(0),
});

export const pilotMetricsSchema = z.object({
  leads: z.number().int().min(0),
  tg_delivered: z.number().int().min(0),
  tg_pending: z.number().int().min(0),
  tg_lost: z.number().int().min(0),
  lost_orders: z.array(pilotLostOrderSchema),
  lead_tg_sec: pilotDelayStatsSchema,
  abandon: z.object({
    lead: pilotAbandonGroupSchema,
    payment: pilotAbandonGroupSchema,
  }),
  placed: z.number().int().min(0),
  by_method: z.object({
    cod: z.number().int().min(0),
    atmos_full: z.number().int().min(0),
    atmos_prepay: z.number().int().min(0),
  }),
  online_share_pct: z.number().nullable(),
});

export type PilotMetrics = z.infer<typeof pilotMetricsSchema>;

const methodDeliveryCountsSchema = z.object({
  delivered: z.number().int().min(0),
  returned: z.number().int().min(0),
});

export const fulfillmentMetricsSchema = z.object({
  confirmed: z.number().int().min(0),
  shipped: z.number().int().min(0),
  delivered: z.number().int().min(0),
  returned: z.number().int().min(0),
  cancelled: z.number().int().min(0),
  vykup_rate: z.number().nullable(),
  delivered_tiyin: z.string(),
  shipped_over_14d: z.number().int().min(0),
  by_method: z.object({
    cod: methodDeliveryCountsSchema,
    atmos_prepay: methodDeliveryCountsSchema,
    atmos_full: methodDeliveryCountsSchema,
  }),
});

export type FulfillmentMetrics = z.infer<typeof fulfillmentMetricsSchema>;

export interface PilotFilter {
  seller: string;
  from: string;
  to: string;
  fromIso: string;
  toIso: string;
  /** So'ralgan davr yaroqsiz (teskari yoki 92 kundan uzun): standart 14 kun ko'rsatildi */
  reset: boolean;
}

function formatTashkentYmd(date: Date): string {
  const shifted = new Date(date.getTime() + TASHKENT_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function tashkentStartOfDayUtcIso(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - TASHKENT_OFFSET_MS).toISOString();
}

export function tashkentEndExclusiveUtcIso(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, 0, 0, 0, 0) - TASHKENT_OFFSET_MS).toISOString();
}

export function parsePilotFilter(
  raw: Record<string, string | string[] | undefined>,
  now = new Date(),
): PilotFilter {
  const first = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  const defaultTo = formatTashkentYmd(now);
  const defaultFrom = formatTashkentYmd(
    new Date(now.getTime() - 13 * 24 * 60 * 60 * 1000),
  );

  const rawSeller = (first(raw.seller) ?? "").trim();
  const seller = /^[a-z0-9-]{1,64}$/.test(rawSeller) ? rawSeller : "";

  const rawFrom = (first(raw.from) ?? "").trim();
  const rawTo = (first(raw.to) ?? "").trim();

  let from = isValidYmdDate(rawFrom) ? rawFrom : defaultFrom;
  let to = isValidYmdDate(rawTo) ? rawTo : defaultTo;

  const fromMs = Date.parse(tashkentStartOfDayUtcIso(from));
  const toMs = Date.parse(tashkentEndExclusiveUtcIso(to));
  const diffDays = (toMs - fromMs) / (24 * 60 * 60 * 1000);

  const reset = !Number.isFinite(diffDays) || diffDays <= 0 || diffDays > 92;
  if (reset) {
    from = defaultFrom;
    to = defaultTo;
  }

  return {
    seller,
    from,
    to,
    fromIso: tashkentStartOfDayUtcIso(from),
    toIso: tashkentEndExclusiveUtcIso(to),
    reset,
  };
}

export function formatDurationSec(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "—";
  const rounded = Math.max(0, Math.round(sec));
  if (rounded < 60) return `${rounded} s`;
  const mins = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem === 0 ? `${mins} daq` : `${mins} daq ${rem} s`;
}

export type CriterionStatus =
  | "pass"
  | "fail"
  | "insufficient"
  | "atmos_disconnected";

export interface PilotCriteriaEvaluation {
  lostLeads: CriterionStatus;
  abandonLead: CriterionStatus;
  onlineShare: CriterionStatus;
}

export function evaluatePilotCriteria(
  metrics: PilotMetrics,
  atmosActive: boolean,
): PilotCriteriaEvaluation {
  return {
    lostLeads: metrics.tg_lost === 0 ? "pass" : "fail",
    abandonLead:
      metrics.abandon.lead.n === 0
        ? "insufficient"
        : metrics.abandon.lead.over_limit === 0
          ? "pass"
          : "fail",
    onlineShare: !atmosActive
      ? "atmos_disconnected"
      : metrics.online_share_pct !== null && metrics.online_share_pct >= 15
        ? "pass"
        : "fail",
  };
}

export function getE2EFixturePilotMetrics(): PilotMetrics {
  return {
    leads: 10,
    tg_delivered: 9,
    tg_pending: 0,
    tg_lost: 1,
    lost_orders: [
      {
        number: 1042,
        created_at: "2026-12-14T08:00:00.000Z",
        status: "dead",
        attempts: 8,
        last_error: "chat not found",
      },
    ],
    lead_tg_sec: {
      n: 9,
      p50: 3,
      p95: 8,
      max: 12,
      unknown: 0,
    },
    abandon: {
      lead: {
        n: 2,
        p50: 195,
        p95: 220,
        max: 220,
        over_limit: 0,
        unknown: 0,
      },
      payment: {
        n: 0,
        p50: null,
        p95: null,
        max: null,
        over_limit: 0,
        unknown: 0,
      },
    },
    placed: 5,
    by_method: {
      cod: 5,
      atmos_full: 0,
      atmos_prepay: 0,
    },
    online_share_pct: 0,
  };
}

export function getE2EFixtureFulfillmentMetrics(): FulfillmentMetrics {
  return {
    confirmed: 1,
    shipped: 2,
    delivered: 3,
    returned: 1,
    cancelled: 0,
    vykup_rate: 0.75,
    delivered_tiyin: "69000000",
    shipped_over_14d: 1,
    by_method: {
      cod: { delivered: 3, returned: 1 },
      atmos_prepay: { delivered: 0, returned: 0 },
      atmos_full: { delivered: 0, returned: 0 },
    },
  };
}
