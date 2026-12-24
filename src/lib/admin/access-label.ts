import "server-only";
import { getAccessState, type WorkspaceAccess } from "@/lib/access";
import { tAdmin } from "./i18n";

export type AccessFilter = "trial" | "paid" | "expired" | "blocked";
export const ACCESS_FILTERS: AccessFilter[] = ["trial", "paid", "expired", "blocked"];

/** Toshkent kuni, YYYY-MM-DD. */
export function toTashkentDay(ms: number = Date.now()): string {
  return new Date(ms + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function dayLabel(iso: string): string {
  // Muddat kun tugashida (keyingi kun 00:00) yopiladi, shuning uchun oxirgi ish kuni ko'rsatiladi
  const [y, m, d] = toTashkentDay(Date.parse(iso) - 1).split("-");
  return `${d}.${m}.${y}`;
}

export function describeAccess(
  access: WorkspaceAccess,
  nowMs: number = Date.now(),
): { text: string; filter: AccessFilter | null } {
  const state = getAccessState(access, nowMs);
  if (state.status === "blocked") {
    return { text: tAdmin("admin.plans.blocked"), filter: "blocked" };
  }
  if (state.status === "unlimited" || !access.accessUntil) {
    return { text: tAdmin("admin.plans.unlimited"), filter: null };
  }
  if (state.status === "expired") {
    return {
      text: tAdmin("admin.plans.expired", { date: dayLabel(access.accessUntil) }),
      filter: "expired",
    };
  }
  if (access.isTrial) {
    return { text: tAdmin("admin.plans.trialLeft", { days: state.daysLeft }), filter: "trial" };
  }
  return {
    text: tAdmin("admin.plans.paid", {
      plan: access.plan ? tAdmin(`admin.plans.names.${access.plan}`) : "—",
      date: dayLabel(access.accessUntil),
    }),
    filter: "paid",
  };
}
