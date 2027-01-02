import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { tAdmin } from "@/lib/admin/i18n";
import { getAdminPilotReport } from "@/lib/admin/pilot";
import {
  formatDurationSec,
  parsePilotFilter,
  type CriterionStatus,
} from "@/lib/admin/pilot-shared";
import { PilotCohortCard } from "@/components/admin/PilotCohortCard";
import { getPilotCohort, parseCohortParams } from "@/lib/analytics/cohort";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatTashkentDateTime } from "@/lib/admin/stats";

interface AdminPilotPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function CriterionBadge({ status }: { status: CriterionStatus }) {
  const classes =
    status === "pass"
      ? "bg-emerald-100 text-emerald-800"
      : status === "fail"
        ? "bg-red-100 text-red-800"
        : "bg-slate-100 text-slate-600";

  const label =
    status === "pass"
      ? tAdmin("admin.pilot.status.pass")
      : status === "fail"
        ? tAdmin("admin.pilot.status.fail")
        : status === "insufficient"
          ? tAdmin("admin.pilot.status.insufficient")
          : tAdmin("admin.pilot.status.atmos_disconnected");

  return (
    <span className={`inline-block rounded-md px-2.5 py-1 text-xs font-medium ${classes}`}>
      {label}
    </span>
  );
}

async function PilotContent({ searchParams }: AdminPilotPageProps) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const raw = await searchParams;
  const filter = parsePilotFilter(raw);
  const report = await getAdminPilotReport(filter);
  const cohortParams = parseCohortParams(raw);
  const cohort =
    report.selectedWorkspace && !isE2EFixturesEnabled()
      ? await getPilotCohort(report.selectedWorkspace.id, cohortParams)
      : { funnels: [], report: null };

  const unknownTotal = report.metrics
    ? report.metrics.lead_tg_sec.unknown +
      report.metrics.abandon.lead.unknown +
      report.metrics.abandon.payment.unknown
    : 0;

  return (
    <AdminShell activeNav="pilot" adminEmail={admin.email}>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {tAdmin("admin.pilot.title")}
          </h1>
          <p className="text-sm text-slate-500">
            {tAdmin("admin.pilot.subtitle")}
          </p>
        </div>

        <Card className="bg-white">
          <CardContent className="p-4">
            <form
              method="GET"
              action="/admin/pilot"
              className="grid grid-cols-1 gap-3 sm:grid-cols-4 sm:items-end"
            >
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                <span>{tAdmin("admin.pilot.filterSeller")}</span>
                <select
                  name="seller"
                  defaultValue={report.filter.seller}
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="">
                    {tAdmin("admin.pilot.selectSellerPlaceholder")}
                  </option>
                  {report.workspaces.map((ws) => (
                    <option key={ws.id} value={ws.slug}>
                      {ws.name}
                      {ws.isSample
                        ? ` (${tAdmin("admin.pilot.sampleBadge")})`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs font-medium text-slate-700">
                <span>{tAdmin("admin.pilot.filterFrom")}</span>
                <input
                  type="date"
                  name="from"
                  defaultValue={report.filter.from}
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                />
              </label>

              <label className="block space-y-1 text-xs font-medium text-slate-700">
                <span>{tAdmin("admin.pilot.filterTo")}</span>
                <input
                  type="date"
                  name="to"
                  defaultValue={report.filter.to}
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                />
              </label>

              <button
                type="submit"
                className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md bg-emerald-700 px-4 text-sm font-medium text-white hover:bg-emerald-800"
              >
                {tAdmin("admin.pilot.applyButton")}
              </button>
            </form>
            {filter.reset ? (
              <p role="alert" className="mt-3 text-sm text-red-700">
                {tAdmin("admin.pilot.rangeReset")}
              </p>
            ) : null}
          </CardContent>
        </Card>

        {!report.metrics || !report.criteria ? (
          <Card className="bg-white">
            <CardContent className="py-8 text-center text-sm text-slate-500">
              {tAdmin("admin.pilot.chooseSellerPrompt")}
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className="bg-white">
              <CardHeader>
                <CardTitle className="text-base">
                  {tAdmin("admin.pilot.criteriaTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-slate-100">
                <div className="flex items-center justify-between py-2.5 text-sm">
                  <span>{tAdmin("admin.pilot.criteria.lostLeads")}</span>
                  <CriterionBadge status={report.criteria.lostLeads} />
                </div>
                <div className="flex items-center justify-between py-2.5 text-sm">
                  <span>{tAdmin("admin.pilot.criteria.abandonLead")}</span>
                  <CriterionBadge status={report.criteria.abandonLead} />
                </div>
                <div className="flex items-center justify-between py-2.5 text-sm">
                  <span>{tAdmin("admin.pilot.criteria.onlineShare")}</span>
                  <CriterionBadge status={report.criteria.onlineShare} />
                </div>
              </CardContent>
            </Card>

            <PilotCohortCard
              hidden={{ seller: filter.seller, from: filter.from, to: filter.to }}
              params={cohortParams}
              funnels={cohort.funnels}
              report={cohort.report}
            />

            {unknownTotal > 0 && (
              <p className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
                {tAdmin("admin.pilot.unknownHint", { count: unknownTotal })}
              </p>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Card className="bg-white">
                <CardHeader>
                  <CardTitle className="text-base">
                    {tAdmin("admin.pilot.telegramTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.leadsCount")}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {report.metrics.leads}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.tgDelivered")}
                    </span>
                    <span className="font-semibold tabular-nums text-emerald-700">
                      {report.metrics.tg_delivered}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.tgPending")}
                    </span>
                    <span className="tabular-nums">
                      {report.metrics.tg_pending}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.tgLost")}
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        report.metrics.tg_lost > 0 ? "text-red-700" : ""
                      }`}
                    >
                      {report.metrics.tg_lost}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-2">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.leadToTg")}
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatDurationSec(report.metrics.lead_tg_sec.p50)} /{" "}
                      {formatDurationSec(report.metrics.lead_tg_sec.p95)} /{" "}
                      {formatDurationSec(report.metrics.lead_tg_sec.max)}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-white">
                <CardHeader>
                  <CardTitle className="text-base">
                    {tAdmin("admin.pilot.methodsTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.placedTotal")}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {report.metrics.placed}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.methodCod")}
                    </span>
                    <span className="tabular-nums">
                      {report.metrics.by_method.cod}
                    </span>
                  </div>
                  <div className="flex justify-between pl-3 text-xs text-slate-500">
                    <span>{tAdmin("admin.pilot.methodOperatorCod")}</span>
                    <span className="tabular-nums">
                      {report.operatorCodCount}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.methodFull")}
                    </span>
                    <span className="tabular-nums">
                      {report.metrics.by_method.atmos_full}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.methodPrepay")}
                    </span>
                    <span className="tabular-nums">
                      {report.metrics.by_method.atmos_prepay}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-2">
                    <span className="text-slate-500">
                      {tAdmin("admin.pilot.onlineShare")}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {report.metrics.online_share_pct === null
                        ? "—"
                        : `${report.metrics.online_share_pct}%`}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card className="bg-white">
              <CardHeader>
                <CardTitle className="text-base">
                  {tAdmin("admin.pilot.abandonTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-3">{tAdmin("admin.pilot.colGroup")}</th>
                      <th className="py-2 pr-3">{tAdmin("admin.pilot.colCount")}</th>
                      <th className="py-2 pr-3">{tAdmin("admin.pilot.colP50")}</th>
                      <th className="py-2 pr-3">{tAdmin("admin.pilot.colP95")}</th>
                      <th className="py-2 pr-3">{tAdmin("admin.pilot.colMax")}</th>
                      <th className="py-2 pr-3">{tAdmin("admin.pilot.colOverLimit")}</th>
                      <th className="py-2">{tAdmin("admin.pilot.colUnknown")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-2.5 pr-3 font-medium">
                        {tAdmin("admin.pilot.abandonLeadRow")}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {report.metrics.abandon.lead.n}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {formatDurationSec(report.metrics.abandon.lead.p50)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {formatDurationSec(report.metrics.abandon.lead.p95)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {formatDurationSec(report.metrics.abandon.lead.max)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {report.metrics.abandon.lead.over_limit}
                      </td>
                      <td className="py-2.5 tabular-nums">
                        {report.metrics.abandon.lead.unknown}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-medium">
                        {tAdmin("admin.pilot.abandonPaymentRow")}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {report.metrics.abandon.payment.n}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {formatDurationSec(report.metrics.abandon.payment.p50)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {formatDurationSec(report.metrics.abandon.payment.p95)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {formatDurationSec(report.metrics.abandon.payment.max)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {report.metrics.abandon.payment.over_limit}
                      </td>
                      <td className="py-2.5 tabular-nums">
                        {report.metrics.abandon.payment.unknown}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </CardContent>
            </Card>

            <Card className="bg-white">
              <CardHeader>
                <CardTitle className="text-base">
                  {tAdmin("admin.pilot.lostOrdersTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {report.metrics.lost_orders.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    {tAdmin("admin.pilot.emptyLostOrders")}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs text-slate-500">
                          <th className="py-2 pr-3">{tAdmin("admin.pilot.colOrder")}</th>
                          <th className="py-2 pr-3">{tAdmin("admin.pilot.colCreated")}</th>
                          <th className="py-2 pr-3">{tAdmin("admin.pilot.colOutboxStatus")}</th>
                          <th className="py-2 pr-3">{tAdmin("admin.pilot.colAttempts")}</th>
                          <th className="py-2">{tAdmin("admin.pilot.colError")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.metrics.lost_orders.map((lo) => (
                          <tr key={lo.number}>
                            <td className="py-2 pr-3 font-medium">
                              <Link
                                href={`/admin/orders/${lo.number}`}
                                className="text-emerald-700 hover:underline"
                              >
                                #{lo.number}
                              </Link>
                            </td>
                            <td className="py-2 pr-3 text-slate-600 whitespace-nowrap">
                              {formatTashkentDateTime(lo.created_at)}
                            </td>
                            <td className="py-2 pr-3 text-xs">
                              {lo.status ?? "—"}
                            </td>
                            <td className="py-2 pr-3 tabular-nums">
                              {lo.attempts ?? "—"}
                            </td>
                            <td className="py-2 text-xs text-red-700">
                              {lo.last_error ?? "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {report.fulfillment ? (
              <Card className="bg-white">
                <CardHeader>
                  <CardTitle className="text-base">
                    {tAdmin("admin.pilot.codOutcome.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="rounded-md bg-slate-50 p-3">
                      <div className="text-xs text-slate-500">
                        {tAdmin("admin.pilot.codOutcome.confirmed")}
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
                        {report.fulfillment.confirmed}
                      </div>
                    </div>
                    <div className="rounded-md bg-slate-50 p-3">
                      <div className="text-xs text-slate-500">
                        {tAdmin("admin.pilot.codOutcome.shipped")}
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
                        {report.fulfillment.shipped}
                      </div>
                    </div>
                    <div className="rounded-md bg-emerald-50 p-3">
                      <div className="text-xs text-emerald-700">
                        {tAdmin("admin.pilot.codOutcome.delivered")}
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-emerald-800">
                        {report.fulfillment.delivered}
                      </div>
                    </div>
                    <div className="rounded-md bg-amber-50 p-3">
                      <div className="text-xs text-amber-700">
                        {tAdmin("admin.pilot.codOutcome.returned")}
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-amber-800">
                        {report.fulfillment.returned}
                      </div>
                    </div>
                    <div className="rounded-md bg-slate-50 p-3">
                      <div className="text-xs text-slate-500">
                        {tAdmin("admin.pilot.codOutcome.vykup")}
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
                        {report.fulfillment.vykup_rate !== null
                          ? `${Math.round(report.fulfillment.vykup_rate * 1000) / 10}%`
                          : "—"}
                      </div>
                    </div>
                    <div className="rounded-md bg-slate-50 p-3">
                      <div className="text-xs text-slate-500">
                        {tAdmin("admin.pilot.codOutcome.deliveredAmount")}
                      </div>
                      <div className="mt-1 text-sm font-bold tabular-nums text-slate-900">
                        {formatMoney(parseDbTiyin(report.fulfillment.delivered_tiyin))}
                      </div>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600">
                    <span className="font-medium text-slate-700">
                      {tAdmin("admin.pilot.codOutcome.byMethodTitle")}:{" "}
                    </span>
                    COD: {report.fulfillment.by_method.cod.delivered} /{" "}
                    {report.fulfillment.by_method.cod.returned} · Predoplata:{" "}
                    {report.fulfillment.by_method.atmos_prepay.delivered} /{" "}
                    {report.fulfillment.by_method.atmos_prepay.returned} · Atmos:{" "}
                    {report.fulfillment.by_method.atmos_full.delivered} /{" "}
                    {report.fulfillment.by_method.atmos_full.returned}
                  </div>

                  {report.fulfillment.shipped_over_14d > 0 ? (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      {tAdmin("admin.pilot.codOutcome.over14dNotice", {
                        count: report.fulfillment.shipped_over_14d,
                      })}
                    </p>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}

            <Card className="bg-white">
              <CardHeader>
                <CardTitle className="text-base">
                  {tAdmin("admin.pilot.pochtaStats.title")}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-3 gap-3 text-sm">
                <div>
                  <div className="text-xs text-slate-500">
                    {tAdmin("admin.pilot.pochtaStats.total")}
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {report.pochtaStats.total}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">
                    {tAdmin("admin.pilot.pochtaStats.delivered")}
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-700">
                    {report.pochtaStats.delivered}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">
                    {tAdmin("admin.pilot.pochtaStats.returned")}
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-rose-700">
                    {report.pochtaStats.returned}
                  </div>
                </div>
              </CardContent>
            </Card>

            {report.cancelReasons ? (
              <Card className="bg-white">
                <CardHeader>
                  <CardTitle className="text-base">
                    {tAdmin("admin.pilot.cancelReasons.title")}
                  </CardTitle>
                  <p className="text-xs text-slate-500">
                    {tAdmin("admin.pilot.cancelReasons.subtitle")}
                  </p>
                </CardHeader>
                <CardContent>
                  {report.cancelReasons.totalCancelled === 0 ? (
                    <p className="text-sm text-slate-500">
                      {tAdmin("admin.pilot.cancelReasons.empty")}
                    </p>
                  ) : (
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between border-b border-slate-100 pb-2 text-xs font-medium text-slate-600">
                        <span>{tAdmin("admin.pilot.cancelReasons.totalLabel")}</span>
                        <span className="tabular-nums text-slate-900">
                          {report.cancelReasons.totalCancelled}
                        </span>
                      </div>
                      {report.cancelReasons.items.map((item) => {
                        const label =
                          item.code === "no_answer"
                            ? tAdmin("admin.pilot.cancelReasons.no_answer")
                            : item.code === "refused"
                              ? tAdmin("admin.pilot.cancelReasons.refused")
                              : item.code === "expensive"
                                ? tAdmin("admin.pilot.cancelReasons.expensive")
                                : item.code === "duplicate"
                                  ? tAdmin("admin.pilot.cancelReasons.duplicate")
                                  : item.code === "other"
                                    ? tAdmin("admin.pilot.cancelReasons.other")
                                    : tAdmin("admin.pilot.cancelReasons.unspecified");
                        return (
                          <div
                            key={item.code}
                            className="flex items-center justify-between gap-3"
                          >
                            <span className="text-slate-700">{label}</span>
                            <span className="tabular-nums text-slate-900">
                              <span className="font-semibold">{item.count}</span>
                              {item.pct !== null && (
                                <span className="ml-2 text-xs text-slate-500">
                                  ({item.pct}%)
                                </span>
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            ) : null}
          </>
        )}
      </div>
    </AdminShell>
  );
}

export default function AdminPilotPage({ searchParams }: AdminPilotPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <PilotContent searchParams={searchParams} />
    </Suspense>
  );
}
