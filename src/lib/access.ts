/** Do'kon tarifi va muddati. Chegaralar bazada (`plan_limits`), bu yerda faqat holat hisoblanadi. */
export const PLANS = ["start", "pro", "agency"] as const;
export type Plan = (typeof PLANS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

export interface WorkspaceAccess {
  plan: Plan | null;
  isTrial: boolean;
  accessUntil: string | null;
  blocked: boolean;
}

export const UNLIMITED_ACCESS: WorkspaceAccess = {
  plan: null,
  isTrial: false,
  accessUntil: null,
  blocked: false,
};

export type AccessState =
  | { status: "unlimited" }
  | { status: "active"; daysLeft: number }
  | { status: "expired" }
  | { status: "blocked" };

export function isPlan(value: unknown): value is Plan {
  return PLANS.includes(value as Plan);
}

export function parseWorkspaceAccess(row: {
  plan?: unknown;
  is_trial?: unknown;
  access_until?: unknown;
  blocked_at?: unknown;
}): WorkspaceAccess {
  return {
    plan: isPlan(row.plan) ? row.plan : null,
    isTrial: row.is_trial === true,
    accessUntil: row.access_until ? String(row.access_until) : null,
    blocked: Boolean(row.blocked_at),
  };
}

/** SQL `workspace_can_sell` bilan bir xil chegara: `access_until > now`. */
export function getAccessState(
  access: WorkspaceAccess,
  nowMs: number = Date.now(),
): AccessState {
  if (access.blocked) return { status: "blocked" };
  if (!access.accessUntil) return { status: "unlimited" };
  const left = Date.parse(access.accessUntil) - nowMs;
  if (!(left > 0)) return { status: "expired" };
  return { status: "active", daysLeft: Math.ceil(left / DAY_MS) };
}

export function canSell(access: WorkspaceAccess, nowMs: number): boolean {
  const { status } = getAccessState(access, nowMs);
  return status === "unlimited" || status === "active";
}

/** Toshkentda reklama qachon to'xtatilishi kerakligini aniq ko'rsatish. */
export function expiryWarning(access: WorkspaceAccess, now: number) {
  if (!access.accessUntil || access.blocked) return null;
  const end = Date.parse(access.accessUntil);
  const remaining = end - now;
  if (!(remaining > 0 && remaining <= 3 * DAY_MS)) return null;
  const local = new Date(end + 5 * 3600000).toISOString();
  const [year, month, day] = local.slice(0, 10).split("-");
  return {
    time: day + "." + month + "." + year + " " + local.slice(11, 16),
    urgent: remaining <= 3600000,
    today: remaining <= DAY_MS,
  };
}

export function getAccessBannerState(access: WorkspaceAccess, now = Date.now()) {
  return { state: getAccessState(access, now), warning: expiryWarning(access, now) };
}
