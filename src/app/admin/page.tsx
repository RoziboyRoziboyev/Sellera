import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ADMIN_PERIODS, parseAdminPeriod } from "@/lib/admin/filters";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { getAdminLostLeads24hCount } from "@/lib/admin/pilot";
import { getAdminOverview } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";
import { tAdmin } from "@/lib/admin/i18n";

interface AdminOverviewPageProps {
  searchParams: Promise<{ period?: string | string[] }>;
}

function formatPctAdmin(pct: number | null): string {
  return pct === null ? "—" : `${pct}%`;
}

async function OverviewContent({ searchParams }: AdminOverviewPageProps) {
  await connection();
  const admin = await requireAdmin();
  const query = await searchParams;
  const rawPeriod = Array.isArray(query.period) ? query.period[0] : query.period;
  const period = parseAdminPeriod(rawPeriod);
  const [data, lostLeads24h] = await Promise.all([
    getAdminOverview(period),
    getAdminLostLeads24hCount().catch((err) => {
      console.error(
        "[admin] 24h lost leads count error:",
        sanitizeAdminError(err instanceof Error ? err.message : String(err)),
      );
      return null;
    }),
  ]);

  return (
    <AdminShell activeNav="overview" adminEmail={admin.email}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {tAdmin("admin.overview.title")}
          </h1>
          <p className="text-sm text-slate-500">
            {tAdmin("admin.overview.subtitle")}
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
          {ADMIN_PERIODS.map((p) => {
            const active = p === data.period;
            return (
              <Link
                key={p}
                href={`/admin?period=${p}`}
                className={
                  active
                    ? "rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
                    : "rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                }
              >
                {tAdmin(`admin.overview.periods.${p}`)}
              </Link>
            );
          })}
        </div>
      </div>

      <Card
        className={`mt-4 ${
          lostLeads24h !== null && lostLeads24h > 0
            ? "border-red-200 bg-red-50/70"
            : "bg-white"
        }`}
      >
        <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3 px-4 text-sm">
          <div className="flex items-center gap-2">
            <span
              className={
                lostLeads24h !== null && lostLeads24h > 0
                  ? "font-semibold text-red-800"
                  : "text-slate-600"
              }
            >
              {tAdmin("admin.overview.lostLeads24hLabel")}:
            </span>
            <span
              className={`font-bold tabular-nums ${
                lostLeads24h !== null && lostLeads24h > 0
                  ? "text-red-700"
                  : "text-slate-900"
              }`}
            >
              {lostLeads24h === null ? "—" : lostLeads24h}
            </span>
            {lostLeads24h === null && (
              <span className="text-xs text-slate-500">
                ({tAdmin("admin.overview.lostLeads24hUnavailable")})
              </span>
            )}
          </div>
          {lostLeads24h !== null && lostLeads24h > 0 && (
            <Link
              href="/admin/pilot"
              className="text-xs font-semibold text-red-700 hover:underline"
            >
              {tAdmin("admin.overview.lostLeads24hLink")} →
            </Link>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <CardTitle className="text-base">
            {tAdmin(`admin.overview.periods.${data.period}`)}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              {tAdmin("admin.overview.empty")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2 pr-3">{tAdmin("admin.overview.columns.seller")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.visits")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.leads")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.checkout")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.cod")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.paid")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.abandoned")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.cancelled")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.overview.columns.leadConv")}</th>
                    <th className="py-2 pl-2 text-right">{tAdmin("admin.overview.columns.codConv")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.rows.map((row) => (
                    <tr key={row.workspaceId} className="hover:bg-slate-50/80">
                      <td className="py-2.5 pr-3">
                        <Link
                          href={`/admin/orders?workspace=${encodeURIComponent(row.workspaceId)}`}
                          className="font-medium text-slate-900 hover:text-emerald-700 hover:underline"
                        >
                          {row.workspaceName}
                        </Link>
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <span>{row.workspaceSlug}</span>
                          <span>·</span>
                          <Link
                            href={`/admin/sellers/${encodeURIComponent(row.workspaceSlug)}`}
                            className="text-emerald-700 hover:underline"
                          >
                            {tAdmin("admin.sellers.detailLink")}
                          </Link>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{row.visits}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums font-medium">{row.leads}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{row.checkoutOpened}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{row.cod}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-emerald-700 font-medium">{row.paid}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-red-700">{row.abandoned}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">{row.cancelled}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{formatPctAdmin(row.leadToVisitPct)}</td>
                      <td className="py-2.5 pl-2 text-right tabular-nums">{formatPctAdmin(row.codToLeadPct)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <td className="py-2.5 pr-3">{tAdmin("admin.overview.totalRow")}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{data.totals.visits}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{data.totals.leads}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{data.totals.checkoutOpened}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{data.totals.cod}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-emerald-700">{data.totals.paid}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-red-700">{data.totals.abandoned}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{data.totals.cancelled}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{formatPctAdmin(data.totals.leadToVisitPct)}</td>
                    <td className="py-2.5 pl-2 text-right tabular-nums">{formatPctAdmin(data.totals.codToLeadPct)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </AdminShell>
  );
}

export default function AdminOverviewPage(props: AdminOverviewPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <OverviewContent searchParams={props.searchParams} />
    </Suspense>
  );
}
