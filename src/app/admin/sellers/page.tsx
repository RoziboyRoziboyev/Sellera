import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { GenericStatusBadge } from "@/components/admin/AdminBadges";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PeriodTabs } from "@/components/panel/PanelParts";
import { ACCESS_FILTERS, describeAccess } from "@/lib/admin/access-label";
import { getAdminSellers } from "@/lib/admin/queries";
import { display as displayPhone } from "@/lib/phone";
import { getSellerReadinessSafe } from "@/lib/admin/readiness";
import { ReadinessBadge } from "@/components/admin/SellerReadinessCard";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { tAdmin } from "@/lib/admin/i18n";

interface SellersPageProps {
  searchParams: Promise<{ holat?: string | string[] }>;
}

const FILTER_LABELS = {
  trial: "admin.plans.filterTrial",
  paid: "admin.plans.filterPaid",
  expired: "admin.plans.filterExpired",
  blocked: "admin.plans.filterBlocked",
} as const;

async function SellersContent({ searchParams }: SellersPageProps) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const { holat } = await searchParams;
  const filter = ACCESS_FILTERS.find((f) => f === holat) ?? null;
  const allSellers = await getAdminSellers();
  const accessById = new Map(
    allSellers.map((s) => [s.id, describeAccess(s.access)]),
  );
  const sellers = filter
    ? allSellers.filter((s) => accessById.get(s.id)?.filter === filter)
    : allSellers;
  const readinessList = await Promise.all(
    sellers.map((s) => getSellerReadinessSafe(s.id)),
  );
  const readinessById = new Map(sellers.map((s, i) => [s.id, readinessList[i]]));

  return (
    <AdminShell activeNav="sellers" adminEmail={admin.email}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {tAdmin("admin.sellers.title")}
        </h1>
        <Link
          href="/admin/sellers/new"
          className="inline-flex h-9 items-center rounded-lg bg-emerald-700 px-3.5 text-sm font-medium text-white hover:bg-emerald-800"
        >
          + {tAdmin("admin.sellers.newButton")}
        </Link>
      </div>

      <div className="mt-4 overflow-x-auto">
        <PeriodTabs
          items={[
            {
              key: "all",
              href: "/admin/sellers",
              label: tAdmin("admin.plans.filterAll"),
              active: filter === null,
            },
            ...ACCESS_FILTERS.map((f) => ({
              key: f,
              href: `/admin/sellers?holat=${f}`,
              label: tAdmin(FILTER_LABELS[f]),
              active: filter === f,
            })),
          ]}
        />
      </div>

      {sellers.length === 0 ? (
        <Card className="mt-4 bg-white">
          <CardContent className="py-8 text-center text-sm text-slate-500">
            {tAdmin("admin.sellers.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className="mt-4 space-y-4">
          {sellers.map((seller) => (
            <Card key={seller.id} className="bg-white">
              <CardHeader>
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <CardTitle className="text-base">
                    <Link
                      href={`/admin/sellers/${encodeURIComponent(seller.slug)}`}
                      className="hover:text-emerald-700 hover:underline"
                    >
                      {seller.name}
                    </Link>{" "}
                    <span className="font-mono text-xs font-normal text-slate-500">
                      ({seller.slug})
                    </span>
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-medium text-slate-700">
                      {accessById.get(seller.id)?.text}
                    </span>
                    {seller.ownerPhone ? (
                      <span className="text-slate-600">
                        {displayPhone(seller.ownerPhone)}
                      </span>
                    ) : null}
                    {readinessById.get(seller.id) ? (
                      <ReadinessBadge readiness={readinessById.get(seller.id)!} />
                    ) : null}
                    <Link
                      href={`/admin/sellers/${encodeURIComponent(seller.slug)}`}
                      className="font-medium text-emerald-700 hover:underline"
                    >
                      {tAdmin("admin.sellers.detailLink")}
                    </Link>
                    <span className="text-slate-500">
                      {tAdmin("admin.sellers.createdAt")}:{" "}
                      {formatTashkentDateTime(seller.createdAt)}
                    </span>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="font-semibold text-slate-700">
                      {tAdmin("admin.sellers.telegramLabel")}
                    </div>
                    <div className="mt-1.5 font-medium">
                      {seller.telegramConnected
                        ? tAdmin("admin.sellers.connected")
                        : tAdmin("admin.sellers.notConnected")}
                    </div>
                    {!seller.telegramConnected ? (
                      <div className="mt-1 text-slate-500">
                        {seller.hasConnectCode
                          ? tAdmin("admin.sellers.connectCodePresent")
                          : tAdmin("admin.sellers.connectCodeMissing")}
                      </div>
                    ) : null}
                  </div>

                  <div className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="font-semibold text-slate-700">
                      {tAdmin("admin.sellers.metaLabel")}
                    </div>
                    <div className="mt-1.5 space-y-1">
                      <div>
                        {tAdmin("admin.sellers.pixelId")}:{" "}
                        <span className="font-mono">
                          {seller.meta.pixelId ?? "—"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span>{tAdmin("admin.sellers.statusLabel")}:</span>
                        <GenericStatusBadge value={seller.meta.status} />
                      </div>
                      <div>
                        {tAdmin("admin.sellers.currencyLabel")}:{" "}
                        {seller.meta.currency ?? "—"}
                        {seller.meta.usdRateUzs
                          ? ` (${seller.meta.usdRateUzs})`
                          : ""}
                      </div>
                      <div>
                        {tAdmin("admin.sellers.tokenLabel")}:{" "}
                        {seller.meta.hasToken
                          ? tAdmin("admin.sellers.tokenPresent")
                          : tAdmin("admin.sellers.tokenMissing")}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="font-semibold text-slate-700">
                      {tAdmin("admin.sellers.atmosLabel")}
                    </div>
                    <div className="mt-1.5 space-y-1">
                      {seller.atmos.status ? (
                        <>
                          <div className="flex items-center gap-1.5">
                            <span>{tAdmin("admin.sellers.statusLabel")}:</span>
                            <GenericStatusBadge value={seller.atmos.status} />
                          </div>
                          <div>
                            {seller.atmos.testMode === true
                              ? tAdmin("admin.sellers.testMode")
                              : seller.atmos.testMode === false
                                ? tAdmin("admin.sellers.prodMode")
                                : "—"}
                          </div>
                        </>
                      ) : (
                        <div className="text-slate-500">
                          {tAdmin("admin.sellers.notConfigured")}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {tAdmin("admin.sellers.funnelsTitle")}
                  </h2>
                  {seller.funnels.length === 0 ? (
                    <p className="text-xs text-slate-400">—</p>
                  ) : (
                    <div className="space-y-2">
                      {seller.funnels.map((funnel) => (
                        <div
                          key={funnel.id}
                          className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-slate-900">
                                {funnel.slug}
                              </span>
                              <GenericStatusBadge value={funnel.status} />
                              {funnel.isNew ? (
                                <span className="rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-800">
                                  {tAdmin("admin.plans.newPage")}
                                </span>
                              ) : null}
                              <span className="tabular-nums font-medium">
                                {funnel.priceFormatted}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="text-slate-600">
                                {tAdmin("admin.sellers.leads7d")}:{" "}
                                <strong className="tabular-nums">
                                  {funnel.leads7d}
                                </strong>
                              </span>
                              <Link
                                href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/settings`}
                                className="font-medium text-emerald-700 hover:underline"
                              >
                                {tAdmin("admin.sellers.settingsLink")}
                              </Link>
                              <Link
                                href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/content`}
                                className="font-medium text-emerald-700 hover:underline"
                              >
                                {tAdmin("admin.sellers.contentLink")}
                              </Link>
                              <Link
                                href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/preview`}
                                className="font-medium text-slate-700 hover:underline"
                              >
                                {tAdmin("admin.sellers.previewLink")}
                              </Link>
                              <Link
                                href={`/shop/${encodeURIComponent(funnel.slug)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium text-slate-600 hover:underline"
                              >
                                {tAdmin("admin.sellers.landingLink")} ↗
                              </Link>
                            </div>
                          </div>

                          {funnel.offers.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {funnel.offers.map((offer) => (
                                <span
                                  key={offer.id}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-slate-700"
                                >
                                  <span>
                                    {offer.quantity}x ({offer.title}):
                                  </span>
                                  <strong className="tabular-nums">
                                    {offer.priceFormatted}
                                  </strong>
                                  {offer.isDefault ? (
                                    <span className="text-emerald-700">
                                      · {tAdmin("admin.sellers.defaultOffer")}
                                    </span>
                                  ) : null}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </AdminShell>
  );
}

export default function AdminSellersPage({ searchParams }: SellersPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <SellersContent searchParams={searchParams} />
    </Suspense>
  );
}
