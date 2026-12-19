export const OPS_HEARTBEAT_JOBS = ["db_backup", "db_restore_drill"] as const;

export type OpsHeartbeatJob = (typeof OPS_HEARTBEAT_JOBS)[number];
export type OpsHeartbeatStatus = "success" | "failure";
export type OpsHeartbeatHealthState = "ok" | "stale" | "failed" | "missing";

/**
 * Zaxira nazorati chegaralari (soatda).
 * Yagona SQL manbasi: supabase/migrations/0017_m21_ops_heartbeats.sql -> m21_heartbeat_limits().
 */
export const BACKUP_MAX_HOURS = 30;
export const DRILL_MAX_HOURS = 192;

export const HEARTBEAT_MAX_HOURS: Record<OpsHeartbeatJob, number> = {
  db_backup: BACKUP_MAX_HOURS,
  db_restore_drill: DRILL_MAX_HOURS,
};

export function evaluateHeartbeatStatus(
  row: {
    lastStatus: OpsHeartbeatStatus;
    lastSuccessAt: string | null;
  } | null,
  maxHours: number,
  nowMs = Date.now(),
): OpsHeartbeatHealthState {
  if (!row) return "missing";
  if (row.lastStatus === "failure") return "failed";
  if (!row.lastSuccessAt) return "missing";

  const lastSuccessMs = Date.parse(row.lastSuccessAt);
  if (Number.isNaN(lastSuccessMs)) return "missing";

  if (nowMs - lastSuccessMs > maxHours * 3600 * 1000) {
    return "stale";
  }

  return "ok";
}
