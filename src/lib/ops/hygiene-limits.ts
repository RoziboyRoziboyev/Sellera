/**
 * Ma'lumot gigiyenasi chegaralari.
 * Yagona SQL manbasi: supabase/migrations/0018_m22_data_hygiene.sql -> m22_hygiene_limits().
 */
export const ORDER_TECH_DAYS = 45;
export const ORDER_TECH_MAX_DAYS = 180;
export const WEBHOOK_TELEGRAM_DAYS = 30;
export const WEBHOOK_ATMOS_DAYS = 365;
export const WEBHOOK_OTHER_DAYS = 90;
export const VISITS_DAYS = 400;
export const HYGIENE_BATCH_SIZE = 5000;
export const DB_WARN_MB = 400;
export const DB_QUOTA_MB = 500;
export const DB_OK_MAX_MB = 299;
export const RETENTION_STALE_HOURS = 36;
export const ERASE_CONFIRM_WORD = "O'CHIRISH";

export type DbSizeHealthState = "ok" | "warn" | "critical";

export function evaluateDbSizeStatus(sizeMb: number): DbSizeHealthState {
  if (sizeMb >= DB_WARN_MB) return "critical";
  if (sizeMb >= DB_OK_MAX_MB + 1) return "warn";
  return "ok";
}

export function isRetentionStale(
  lastRunAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!lastRunAt) return true;
  const ms = Date.parse(lastRunAt);
  if (Number.isNaN(ms)) return true;
  return nowMs - ms > RETENTION_STALE_HOURS * 3600 * 1000;
}
