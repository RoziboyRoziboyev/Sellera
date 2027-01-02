import { isValidYmdDate, type AdminPeriod } from "@/lib/admin/filters";
import { getTashkentPeriodStartIso } from "@/lib/admin/stats";

const DAY = 86_400_000;
const ymd = (ms: number) => new Date(ms + 5 * 3600000).toISOString().slice(0, 10);

export function adRange(period: AdminPeriod, from: unknown, to: unknown, now = new Date()) {
  const today = ymd(now.getTime());
  const custom = from !== undefined || to !== undefined;
  const valid = typeof from === "string" && typeof to === "string" &&
    isValidYmdDate(from) && isValidYmdDate(to) && from >= "2000-01-01" &&
    from <= to && to <= today && Date.parse(to) - Date.parse(from) < 92 * DAY;
  const start = valid ? Date.parse(from + "T00:00:00+05:00") :
    Date.parse(getTashkentPeriodStartIso(period, now));
  const last = valid ? to : today;
  const end = Date.parse(last + "T00:00:00+05:00") + DAY;
  const prior = start - (end - start);
  return {
    today, computedAt: now.toISOString(), from: ymd(start), to: last, invalid: custom && !valid,
    suffix: valid ? "&from=" + from + "&to=" + to : "",
    current: { sinceIso: new Date(start).toISOString(), untilIso: new Date(Math.min(end, now.getTime()+1)).toISOString() },
    previous: valid ? { sinceIso: new Date(prior).toISOString(), untilIso: new Date(start).toISOString() } : null,
    previousLabel: ymd(prior) + " – " + ymd(start - DAY),
  };
}
