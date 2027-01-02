import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tAdmin } from "@/lib/admin/i18n";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import {
  COHORT_SIZE,
  type CohortFunnel,
  type CohortParams,
  type CohortReport,
} from "@/lib/analytics/cohort";
import { format as formatMoney } from "@/lib/money";
import type adminMessages from "../../../messages/uz.admin.json";

type MetricKey = keyof typeof adminMessages.admin.pilot.cohort.metrics;
const pct = (value: number | null) => (value === null ? "—" : `${value}%`);
const FIELD = "h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-base sm:text-sm";

/** Pilotning dastlabki 50 lidi: bitta voronka, belgilangan vaqtdan. Faqat o'qish, hech narsa saqlanmaydi. */
export function PilotCohortCard({
  hidden,
  params,
  funnels,
  report,
}: {
  /** Sahifaning boshqa filtrlari yo'qolmasin */
  hidden: Record<string, string>;
  params: CohortParams;
  funnels: CohortFunnel[];
  report: CohortReport | null;
}) {
  const s = report?.summary;
  const money = (value: bigint | null) => (value === null ? "—" : formatMoney(value));
  const counts: [MetricKey, number][] = s
    ? [
        ["visits", s.visits],
        ["site", s.site],
        ["form", s.form],
        ["everConfirmed", s.everConfirmed],
        ["cancelledAfterConfirm", s.cancelledAfterConfirm],
        ["confirmed", s.confirmed],
        ["shipped", s.shipped],
        ["delivered", s.delivered],
        ["returned", s.returned],
        ["cancelled", s.cancelled],
        ["open", s.open],
      ]
    : [];
  const ratios: [MetricKey, string][] = s
    ? [
        ["siteConversion", pct(s.siteConversionPct)],
        ["confirmedPct", pct(s.confirmedPct)],
        ["deliveredPct", pct(s.deliveredPct)],
        ["finishedPct", pct(s.finishedPct)],
        ["costPerLead", money(s.costPerLead)],
        ["costPerDelivery", money(s.costPerDelivery)],
        ["deliveredAmount", formatMoney(s.deliveredTiyin)],
        [
          "roas",
          s.roasHundredths === null
            ? "—"
            : `${s.roasHundredths / 100n},${String(s.roasHundredths % 100n).padStart(2, "0")}×`,
        ],
      ]
    : [];

  return (
    <Card className="bg-white" data-testid="pilot-cohort">
      <CardHeader>
        <CardTitle className="text-base">{tAdmin("admin.pilot.cohort.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-slate-600">{tAdmin("admin.pilot.cohort.subtitle")}</p>
        <form method="GET" action="/admin/pilot" className="grid gap-3 sm:grid-cols-2">
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label className="space-y-1">
            <span>{tAdmin("admin.pilot.cohort.funnel")}</span>
            <select name="funnel" required defaultValue={params.funnel} className={FIELD}>
              <option value="">—</option>
              {funnels.map((funnel) => (
                <option key={funnel.slug} value={funnel.slug}>
                  {funnel.name} ({funnel.slug})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span>{tAdmin("admin.pilot.cohort.start")}</span>
            <input type="datetime-local" name="start" required defaultValue={params.startLocal} className={FIELD} />
          </label>
          <label className="space-y-1">
            <span>{tAdmin("admin.pilot.cohort.exclude")}</span>
            <input name="exclude" inputMode="numeric" placeholder="1001, 1002" defaultValue={params.excluded.join(", ")} className={FIELD} />
          </label>
          <label className="space-y-1">
            <span>{tAdmin("admin.pilot.cohort.spend")}</span>
            <input name="spend" inputMode="numeric" defaultValue={params.spendText} className={FIELD} />
          </label>
          <button type="submit" className="h-11 rounded-md bg-emerald-700 px-4 font-medium text-white hover:bg-emerald-800 sm:col-span-2">
            {tAdmin("admin.pilot.cohort.submit")}
          </button>
        </form>

        {report && s ? (
          <>
            <p className="font-semibold text-slate-900">
              {tAdmin(s.full ? "admin.pilot.cohort.full" : "admin.pilot.cohort.partial", { n: s.leads, size: COHORT_SIZE })}{" "}
              <span className="font-normal text-slate-600">
                {tAdmin("admin.pilot.cohort.computedAt", { time: formatTashkentDateTime(report.computedAt) })}
              </span>
            </p>
            {s.open > 0 ? (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-950">
                {tAdmin("admin.pilot.cohort.openHint", { n: s.open })}
              </p>
            ) : null}
            {[counts, ratios].map((group, i) => (
              <dl key={i} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {group.map(([key, value]) => (
                  <div key={key} data-metric={key}>
                    <dt className="text-slate-600">{tAdmin(`admin.pilot.cohort.metrics.${key}`)}</dt>
                    <dd className="text-base font-semibold text-slate-900 tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            ))}
            <p className="text-slate-600">{tAdmin("admin.pilot.cohort.note")}</p>
            <details>
              <summary className="cursor-pointer font-medium text-emerald-800">
                {tAdmin("admin.pilot.cohort.orders", { n: s.leads })}
              </summary>
              <ul className="mt-2 flex flex-wrap gap-2">
                {report.rows.map((row) => (
                  <li key={row.number}>
                    <Link href={`/admin/orders/${row.number}`} className="inline-flex min-h-10 items-center rounded-md bg-slate-100 px-2 tabular-nums hover:underline">
                      #{row.number}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </>
        ) : params.funnel || params.startLocal ? (
          <p role="alert" className="text-red-700">{tAdmin("admin.pilot.cohort.invalid")}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
