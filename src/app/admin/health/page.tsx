import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { GenericStatusBadge } from "@/components/admin/AdminBadges";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { OpsAlertCard } from "@/components/admin/OpsAlertCard";
import { SignupToggleCard } from "@/components/admin/SignupToggleCard";
import { getSignupHealth } from "@/lib/admin/plans";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getGithubActionRunUrl } from "@/config/site";
import { getAdminHealth } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { tAdmin } from "@/lib/admin/i18n";

async function HealthContent() {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const [data, signup] = await Promise.all([getAdminHealth(), getSignupHealth()]);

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
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
        {tAdmin("admin.health.title")}
      </h1>

      <div className="mt-4">
        <SignupToggleCard
          enabled={signup.enabled}
          labels={{
            title: tAdmin("admin.health.signup.title"),
            statusText: signup.enabled
              ? tAdmin("admin.health.signup.open")
              : tAdmin("admin.health.signup.closed"),
            statsText: signup.ok
              ? tAdmin("admin.health.signup.stats", {
                  started: signup.started7d,
                  verified: signup.verified7d,
                  completed: signup.completed7d,
                })
              : tAdmin("admin.health.signup.error"),
            open: tAdmin("admin.health.signup.openButton"),
            close: tAdmin("admin.health.signup.closeButton"),
            networkError: tAdmin("admin.plans.networkError"),
          }}
        />
      </div>

      <div className="mt-4">
        <OpsAlertCard
          opsConnected={data.opsConnected}
          labels={{
            title: tAdmin("admin.health.opsAlert.title"),
            description: tAdmin("admin.health.opsAlert.description"),
            connectedBadge: tAdmin("admin.health.opsAlert.connectedBadge"),
            notConnectedBadge: tAdmin("admin.health.opsAlert.notConnectedBadge"),
            generateButton: tAdmin("admin.health.opsAlert.generateButton"),
            generatingButton: tAdmin("admin.health.opsAlert.generatingButton"),
            codeTitle: tAdmin("admin.health.opsAlert.codeTitle"),
            codeHint: tAdmin("admin.health.opsAlert.codeHint"),
            copyCommand: tAdmin("admin.health.opsAlert.copyCommand"),
            copied: tAdmin("admin.health.opsAlert.copied"),
            startgroupButton: tAdmin("admin.health.opsAlert.startgroupButton"),
          }}
        />
      </div>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <CardTitle className="text-base">
            {tAdmin("admin.health.heartbeats.title")}
          </CardTitle>
          <p className="text-xs text-slate-500">
            {tAdmin("admin.health.heartbeats.subtitle")}
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {!data.opsHeartbeats.secretConfigured ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
              ⚠️ {tAdmin("admin.health.heartbeats.secretMissingWarning")}
            </p>
          ) : null}

          {!data.opsHeartbeats.ok ? (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {tAdmin("admin.health.heartbeats.loadError")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2">
                      {tAdmin("admin.health.heartbeats.colJob")}
                    </th>
                    <th className="px-2 py-2">
                      {tAdmin("admin.health.heartbeats.colState")}
                    </th>
                    <th className="px-2 py-2">
                      {tAdmin("admin.health.heartbeats.colLastSuccess")}
                    </th>
                    <th className="px-2 py-2">
                      {tAdmin("admin.health.heartbeats.colLastStatus")}
                    </th>
                    <th className="py-2 pl-2">
                      {tAdmin("admin.health.heartbeats.colRun")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.opsHeartbeats.items.map((item) => {
                    const stateClass =
                      item.healthState === "ok"
                        ? "bg-emerald-100 text-emerald-800"
                        : item.healthState === "stale"
                          ? "bg-amber-100 text-amber-800"
                          : item.healthState === "failed"
                            ? "bg-red-100 text-red-800"
                            : "bg-slate-100 text-slate-600";

                    return (
                      <tr key={item.job}>
                        <td className="py-2 pr-2 font-medium text-slate-900">
                          {tAdmin(`admin.opsAlerts.jobs.${item.job}`)}
                        </td>
                        <td className="px-2 py-2">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 font-medium ${stateClass}`}
                          >
                            {tAdmin(
                              `admin.health.heartbeats.states.${item.healthState}`,
                            )}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-slate-600">
                          {formatTashkentDateTime(item.lastSuccessAt)}
                        </td>
                        <td className="px-2 py-2 text-slate-600">
                          {item.lastStatus
                            ? tAdmin(
                                `admin.health.heartbeats.statuses.${item.lastStatus}`,
                              )
                            : "—"}
                        </td>
                        <td className="py-2 pl-2 font-mono">
                          {item.lastRunId ? (
                            <a
                              href={getGithubActionRunUrl(item.lastRunId)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-700 hover:underline"
                            >
                              {tAdmin("admin.health.heartbeats.runLink", {
                                runId: item.lastRunId,
                              })}
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">
                {tAdmin("admin.health.hygiene.title")}
              </CardTitle>
              <p className="mt-1 text-xs text-slate-500">
                {tAdmin("admin.health.hygiene.subtitle")}
              </p>
            </div>
            {data.dataHygiene.ok ? (
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  data.dataHygiene.dbSizeState === "ok"
                    ? "bg-emerald-100 text-emerald-800"
                    : data.dataHygiene.dbSizeState === "warn"
                      ? "bg-amber-100 text-amber-800"
                      : "bg-red-100 text-red-800"
                }`}
              >
                {tAdmin(
                  `admin.health.hygiene.states.${data.dataHygiene.dbSizeState}`,
                )}
              </span>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!data.dataHygiene.ok ? (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {tAdmin("admin.health.hygiene.loadError")}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">
                    {tAdmin("admin.health.hygiene.dbSizeLabel")}
                  </span>
                  <span className="font-mono font-semibold text-slate-900">
                    {tAdmin("admin.health.hygiene.quotaText", {
                      used: data.dataHygiene.databaseMb,
                      quota: data.dataHygiene.quotaMb,
                    })}
                  </span>
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-medium text-slate-600">
                    {tAdmin("admin.health.hygiene.lastRetentionTitle")}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-slate-800">
                      {data.dataHygiene.retentionLastRunAt
                        ? formatTashkentDateTime(
                            data.dataHygiene.retentionLastRunAt,
                          )
                        : tAdmin("admin.health.hygiene.lastRetentionNever")}
                    </span>
                    {data.dataHygiene.retentionStale ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                        {tAdmin("admin.health.hygiene.lastRetentionStale")}
                      </span>
                    ) : null}
                  </div>
                  {data.dataHygiene.retentionResult ? (
                    <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-600">
                      <span className="rounded bg-slate-100 px-2 py-0.5">
                        {tAdmin("admin.health.hygiene.ordersScrubbed", {
                          count: data.dataHygiene.retentionResult.ordersScrubbed,
                        })}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5">
                        {tAdmin("admin.health.hygiene.webhooksDeleted", {
                          count:
                            data.dataHygiene.retentionResult.webhookLogsDeleted,
                        })}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5">
                        {tAdmin("admin.health.hygiene.visitsDeleted", {
                          count: data.dataHygiene.retentionResult.visitsDeleted,
                        })}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-600">
                  {tAdmin("admin.health.hygiene.topTablesTitle")}
                </p>
                {data.dataHygiene.topTables.length === 0 ? (
                  <p className="text-xs text-slate-500">—</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1.5 pr-2">
                            {tAdmin("admin.health.hygiene.colTable")}
                          </th>
                          <th className="py-1.5 pl-2 text-right">
                            {tAdmin("admin.health.hygiene.colSize")}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.dataHygiene.topTables.map((tbl) => (
                          <tr key={tbl.name}>
                            <td className="py-1.5 pr-2 font-mono text-slate-800">
                              {tbl.name}
                            </td>
                            <td className="py-1.5 pl-2 text-right font-mono tabular-nums text-slate-600">
                              {tAdmin("admin.health.hygiene.sizeMb", {
                                mb: tbl.sizeMb,
                              })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <CardTitle className="text-base">
            {tAdmin("admin.health.leadGuard.title")}
          </CardTitle>
          <p className="text-xs text-slate-500">
            {tAdmin("admin.health.leadGuard.subtitle")}
          </p>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {!data.leadGuard.ok ? (
            <p className="text-rose-700">
              {tAdmin("admin.health.leadGuard.loadError")}
            </p>
          ) : (
            <>
              <p
                className={
                  data.leadGuard.rejected24h > 0
                    ? "font-medium text-rose-700"
                    : "text-slate-700"
                }
              >
                {tAdmin("admin.health.leadGuard.rejected", {
                  day: data.leadGuard.rejected24h,
                  week: data.leadGuard.rejected7d,
                })}
              </p>
              <p className="text-slate-700">
                {tAdmin("admin.health.leadGuard.accepted", {
                  day: data.leadGuard.accepted24h,
                  week: data.leadGuard.accepted7d,
                })}
              </p>
              {data.leadGuard.reasons7d.length > 0 ? (
                <ul className="space-y-0.5 text-xs text-slate-500">
                  {data.leadGuard.reasons7d.map((r) => (
                    <li key={r.code}>
                      <span className="font-mono">{r.code}</span>: {r.count}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <CardTitle className="text-base">
            {tAdmin("admin.health.pochtaDistricts.title")}
          </CardTitle>
          <p className="text-xs text-slate-500">
            {tAdmin("admin.health.pochtaDistricts.subtitle")}
          </p>
        </CardHeader>
        <CardContent>
          {data.pochtaDistricts.syncedTotal === 0 ? (
            <p className="text-sm text-slate-500">
              {tAdmin("admin.health.pochtaDistricts.notSynced")}
            </p>
          ) : data.pochtaDistricts.unmatched.length === 0 ? (
            <p className="text-sm font-medium text-emerald-700">
              {tAdmin("admin.health.pochtaDistricts.allMatched", {
                total: data.pochtaDistricts.syncedTotal,
              })}
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-medium text-amber-800">
                {tAdmin("admin.health.pochtaDistricts.unmatchedCount", {
                  count: data.pochtaDistricts.unmatched.length,
                  total: data.pochtaDistricts.syncedTotal,
                })}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[360px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 pr-2">
                        {tAdmin("admin.health.pochtaDistricts.colRegion")}
                      </th>
                      <th className="py-1.5 pl-2">
                        {tAdmin("admin.health.pochtaDistricts.colDistrict")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.pochtaDistricts.unmatched.map((item) => (
                      <tr key={`${item.region}::${item.district}`}>
                        <td className="py-1.5 pr-2 text-slate-700">
                          {item.region}
                        </td>
                        <td className="py-1.5 pl-2 font-medium text-slate-900">
                          {item.district}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {tAdmin("admin.health.apiHealthTitle")}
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
                  ? tAdmin("admin.health.statusOk")
                  : tAdmin("admin.health.statusError")}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.health.version")}</span>
              <span className="font-mono">{data.apiHealth.body.version}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.health.checkedAt")}</span>
              <span>{formatTashkentDateTime(data.apiHealth.body.time)}</span>
            </div>
            <div className="border-t border-slate-100 pt-2">
              <div className="flex justify-between">
                <span className="text-slate-500">{tAdmin("admin.health.schemaTitle")}</span>
                <span
                  className={
                    data.apiHealth.body.schema.ok
                      ? "font-mono text-emerald-700"
                      : "font-mono font-semibold text-red-700"
                  }
                >
                  {tAdmin("admin.health.schemaExpected")}: {data.apiHealth.body.schema.expected} ·{" "}
                  {tAdmin("admin.health.schemaDb")}:{" "}
                  {data.apiHealth.body.schema.db ?? tAdmin("admin.health.schemaMissing")}
                </span>
              </div>
              {!data.apiHealth.body.schema.ok ? (
                <p className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {data.apiHealth.body.schema.db == null
                    ? tAdmin("admin.health.schemaUnknown")
                    : tAdmin("admin.health.schemaBehind", {
                        next: String(data.apiHealth.body.schema.db + 1).padStart(4, "0"),
                      })}
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {tAdmin("admin.health.capiSummaryTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg bg-emerald-50 p-3">
              <div className="text-xs text-emerald-700">
                {tAdmin("admin.statuses.sent")}
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-emerald-800">
                {data.capi7d.sent}
              </div>
            </div>
            <div className="rounded-lg bg-red-50 p-3">
              <div className="text-xs text-red-700">
                {tAdmin("admin.statuses.failed")}
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-red-800">
                {data.capi7d.failed}
              </div>
            </div>
            <div className="rounded-lg bg-slate-100 p-3">
              <div className="text-xs text-slate-600">
                {tAdmin("admin.statuses.skipped")}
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
              {tAdmin("admin.health.outboxMatrixTitle")}
            </CardTitle>
            <span className="text-xs text-slate-500">
              {tAdmin("admin.health.oldestPending")}:{" "}
              {oldestPendingSec === null
                ? "—"
                : tAdmin("admin.health.secondsAgo", { sec: oldestPendingSec })}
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
                    <th className="py-2 pr-2">{tAdmin("admin.orderDetail.columns.topic")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.status")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.health.countColumn")}</th>
                    <th className="py-2 pl-2 text-right">{tAdmin("admin.health.oldestPending")}</th>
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
                          : tAdmin("admin.health.secondsAgo", {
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
            {tAdmin("admin.health.deadOutboxTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.deadOutbox.length === 0 ? (
            <p className="text-sm text-slate-500">
              {tAdmin("admin.health.emptyDead")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2">{tAdmin("admin.orderDetail.columns.topic")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.number")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.orderDetail.columns.attempts")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.time")}</th>
                    <th className="py-2 pl-2">{tAdmin("admin.orderDetail.columns.error")}</th>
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
              {tAdmin("admin.health.capiFailedTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.capiFailed.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tAdmin("admin.health.emptyCapiFailed")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">{tAdmin("admin.orders.columns.number")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.eventName")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.time")}</th>
                      <th className="py-2 pl-2">{tAdmin("admin.orderDetail.columns.fbtraceId")}</th>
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
              {tAdmin("admin.health.webhooksTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.webhookLogs.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tAdmin("admin.health.emptyWebhooks")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[460px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">{tAdmin("admin.orderDetail.columns.provider")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.status")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.time")}</th>
                      <th className="py-2 pl-2">{tAdmin("admin.orderDetail.columns.error")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.webhookLogs.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-2 font-mono">{row.provider}</td>
                        <td className="whitespace-nowrap px-2 py-2">
                          {row.signatureOk === true
                            ? tAdmin("admin.health.signatureOk")
                            : row.signatureOk === false
                              ? tAdmin("admin.health.signatureInvalid")
                              : tAdmin("admin.health.signatureUnknown")}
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
