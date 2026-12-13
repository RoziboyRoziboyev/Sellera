import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { GenericStatusBadge } from "@/components/admin/AdminBadges";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getAdminHealth } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { t } from "@/lib/i18n";

async function HealthContent() {
  await connection();
  const admin = await requireAdmin();
  const data = await getAdminHealth();

  const oldestPendingSec = data.outboxSummary.reduce<number | null>(
    (max, item) => {
      if (item.oldestPendingAgeSec === null) return max;
      if (max === null) return item.oldestPendingAgeSec;
      return Math.max(max, item.oldestPendingAgeSec);
    },
    null,
  );

  return (
    <AdminShell activeNav="health" adminEmail={admin.email}>
      <h1 className="text-xl font-bold text-slate-900">
        {t("admin.health.title")}
      </h1>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {t("admin.health.apiHealthTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-500">HTTP / DB</span>
              <span
                className={
                  data.apiHealth.body.ok
                    ? "font-semibold text-emerald-700"
                    : "font-semibold text-red-700"
                }
              >
                {data.apiHealth.status} ·{" "}
                {data.apiHealth.body.ok
                  ? t("admin.health.statusOk")
                  : t("admin.health.statusError")}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{t("admin.health.version")}</span>
              <span className="font-mono">{data.apiHealth.body.version}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{t("admin.health.checkedAt")}</span>
              <span>{formatTashkentDateTime(data.apiHealth.body.time)}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {t("admin.health.capiSummaryTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg bg-emerald-50 p-3">
              <div className="text-xs text-emerald-700">
                {t("admin.statuses.sent")}
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-emerald-800">
                {data.capi7d.sent}
              </div>
            </div>
            <div className="rounded-lg bg-red-50 p-3">
              <div className="text-xs text-red-700">
                {t("admin.statuses.failed")}
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-red-800">
                {data.capi7d.failed}
              </div>
            </div>
            <div className="rounded-lg bg-slate-100 p-3">
              <div className="text-xs text-slate-600">
                {t("admin.statuses.skipped")}
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-slate-800">
                {data.capi7d.skipped}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              {t("admin.health.outboxMatrixTitle")}
            </CardTitle>
            <span className="text-xs text-slate-500">
              {t("admin.health.oldestPending")}:{" "}
              {oldestPendingSec === null
                ? "—"
                : t("admin.health.secondsAgo", { sec: oldestPendingSec })}
            </span>
          </div>
        </CardHeader>
        <CardContent>
          {data.outboxSummary.length === 0 ? (
            <p className="text-sm text-slate-500">—</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2">{t("admin.orderDetail.columns.topic")}</th>
                    <th className="px-2 py-2">{t("admin.orderDetail.columns.status")}</th>
                    <th className="px-2 py-2 text-right">{t("admin.health.countColumn")}</th>
                    <th className="py-2 pl-2 text-right">{t("admin.health.oldestPending")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.outboxSummary.map((row, idx) => (
                    <tr key={`${row.topic}-${row.status}-${idx}`}>
                      <td className="py-2 pr-2 font-mono">{row.topic}</td>
                      <td className="px-2 py-2">
                        <GenericStatusBadge value={row.status} />
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-medium">
                        {row.rowCount}
                      </td>
                      <td className="py-2 pl-2 text-right tabular-nums text-slate-600">
                        {row.oldestPendingAgeSec === null
                          ? "—"
                          : t("admin.health.secondsAgo", {
                              sec: row.oldestPendingAgeSec,
                            })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <CardTitle className="text-base">
            {t("admin.health.deadOutboxTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.deadOutbox.length === 0 ? (
            <p className="text-sm text-slate-500">
              {t("admin.health.emptyDead")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2">{t("admin.orderDetail.columns.topic")}</th>
                    <th className="px-2 py-2">{t("admin.orders.columns.number")}</th>
                    <th className="px-2 py-2 text-right">{t("admin.orderDetail.columns.attempts")}</th>
                    <th className="px-2 py-2">{t("admin.orderDetail.columns.time")}</th>
                    <th className="py-2 pl-2">{t("admin.orderDetail.columns.error")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.deadOutbox.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-2 font-mono">{row.topic}</td>
                      <td className="px-2 py-2 font-mono">
                        {row.orderNumber ? (
                          <Link
                            href={`/admin/orders/${row.orderNumber}`}
                            className="text-emerald-700 hover:underline"
                          >
                            #{row.orderNumber}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {row.attempts}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-slate-600">
                        {formatTashkentDateTime(row.createdAt)}
                      </td>
                      <td className="py-2 pl-2 text-red-700">
                        {row.lastError ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {t("admin.health.capiFailedTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.capiFailed.length === 0 ? (
              <p className="text-sm text-slate-500">
                {t("admin.health.emptyCapiFailed")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">{t("admin.orders.columns.number")}</th>
                      <th className="px-2 py-2">{t("admin.orderDetail.columns.eventName")}</th>
                      <th className="px-2 py-2">{t("admin.orderDetail.columns.time")}</th>
                      <th className="py-2 pl-2">{t("admin.orderDetail.columns.fbtraceId")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.capiFailed.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-2 font-mono">
                          {row.orderNumber ? (
                            <Link
                              href={`/admin/orders/${row.orderNumber}`}
                              className="text-emerald-700 hover:underline"
                            >
                              #{row.orderNumber}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-2 py-2 font-medium">{row.eventName}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-slate-600">
                          {formatTashkentDateTime(row.eventTime)}
                        </td>
                        <td className="py-2 pl-2 font-mono text-slate-600">
                          {row.fbtraceId ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {t("admin.health.webhooksTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.webhookLogs.length === 0 ? (
              <p className="text-sm text-slate-500">
                {t("admin.health.emptyWebhooks")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[460px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">{t("admin.orderDetail.columns.provider")}</th>
                      <th className="px-2 py-2">{t("admin.orderDetail.columns.status")}</th>
                      <th className="px-2 py-2">{t("admin.orderDetail.columns.time")}</th>
                      <th className="py-2 pl-2">{t("admin.orderDetail.columns.error")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.webhookLogs.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-2 font-mono">{row.provider}</td>
                        <td className="whitespace-nowrap px-2 py-2">
                          {row.signatureOk === true
                            ? t("admin.health.signatureOk")
                            : row.signatureOk === false
                              ? t("admin.health.signatureInvalid")
                              : t("admin.health.signatureUnknown")}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-slate-600">
                          {formatTashkentDateTime(row.receivedAt)}
                        </td>
                        <td className="py-2 pl-2 text-red-700">
                          {row.error ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}

export default function AdminHealthPage() {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <HealthContent />
    </Suspense>
  );
}
