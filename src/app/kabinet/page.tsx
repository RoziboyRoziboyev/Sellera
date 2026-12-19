import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SellerShell } from "@/components/seller/SellerShell";
import { ADMIN_PERIODS, parseAdminPeriod } from "@/lib/admin/filters";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { display as displayPhone } from "@/lib/phone";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getSellerOverview } from "@/lib/seller/queries";
import { requireSeller } from "@/lib/seller/require-seller";

async function OverviewContent({
  searchParams,
}: {
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const query = await searchParams;
  const rawPeriod = Array.isArray(query.period) ? query.period[0] : query.period;
  const period = parseAdminPeriod(rawPeriod);
  const data = await getSellerOverview(session.workspaceId, period);

  const stats = [
    { label: tSeller("seller.overview.visits"), value: String(data.visits) },
    { label: tSeller("seller.overview.leads"), value: String(data.leads) },
    { label: tSeller("seller.overview.orders"), value: String(data.placed) },
    { label: tSeller("seller.overview.paid"), value: String(data.paid) },
    { label: tSeller("seller.overview.abandoned"), value: String(data.abandoned) },
    {
      label: tSeller("seller.overview.conversion"),
      value: data.conversionPct === null ? "—" : `${data.conversionPct}%`,
    },
  ];

  return (
    <SellerShell
      active="overview"
      workspaceName={session.workspaceName}
      telegramConnected={session.telegramConnected}
      labels={{
        brand: tSeller("seller.brand"),
        overview: tSeller("seller.nav.overview"),
        orders: tSeller("seller.nav.orders"),
        funnels: tSeller("seller.nav.funnels"),
        settings: tSeller("seller.nav.settings"),
        logout: tSeller("seller.nav.logout"),
        telegramDisconnected: tSeller("seller.banner.telegramDisconnected"),
      }}
    >
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {tSeller("seller.overview.title")}
            </h1>
            <p className="text-sm text-slate-500">
              {tSeller("seller.overview.subtitle", {
                shop: session.workspaceName,
              })}
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 self-start">
            {ADMIN_PERIODS.map((p) => {
              const active = p === data.period;
              return (
                <Link
                  key={p}
                  href={`/kabinet?period=${p}`}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    active
                      ? "bg-emerald-600 text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {tSellerDynamic(`seller.periods.${p}`)}
                </Link>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {stats.map((s) => (
            <Card key={s.label}>
              <CardContent className="p-4">
                <p className="text-xs text-slate-500">{s.label}</p>
                <p className="mt-1 text-2xl font-bold text-slate-900">{s.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {tSeller("seller.overview.cancelReasons.title")}
            </CardTitle>
            <p className="text-xs text-slate-500">
              {tSeller("seller.overview.cancelReasons.subtitle")}
            </p>
          </CardHeader>
          <CardContent>
            {data.cancelReasons.totalCancelled === 0 ? (
              <p className="text-sm text-slate-500">
                {tSeller("seller.overview.cancelReasons.empty")}
              </p>
            ) : (
              <div className="space-y-2 text-sm">
                <div className="flex justify-between border-b border-slate-100 pb-2 text-xs font-medium text-slate-600">
                  <span>{tSeller("seller.overview.cancelReasons.totalLabel")}</span>
                  <span className="tabular-nums text-slate-900">
                    {data.cancelReasons.totalCancelled}
                  </span>
                </div>
                {data.cancelReasons.items.map((item) => {
                  const label =
                    item.code === "no_answer"
                      ? tSeller("seller.overview.cancelReasons.no_answer")
                      : item.code === "refused"
                        ? tSeller("seller.overview.cancelReasons.refused")
                        : item.code === "expensive"
                          ? tSeller("seller.overview.cancelReasons.expensive")
                          : item.code === "duplicate"
                            ? tSeller("seller.overview.cancelReasons.duplicate")
                            : item.code === "other"
                              ? tSeller("seller.overview.cancelReasons.other")
                              : tSeller("seller.overview.cancelReasons.unspecified");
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

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">
              {tSeller("seller.overview.recentOrders")}
            </CardTitle>
            <Link
              href="/kabinet/buyurtmalar"
              className="text-sm font-medium text-emerald-700 hover:underline"
            >
              {tSeller("seller.overview.viewAllOrders")}
            </Link>
          </CardHeader>
          <CardContent>
            {data.recentOrders.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tSeller("seller.overview.emptyOrders")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.orders.columns.date")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.orders.columns.customer")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.orders.columns.product")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.orders.columns.amount")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.orders.columns.stage")}
                      </th>
                      <th className="py-2">
                        {tSeller("seller.orders.columns.fulfillment")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentOrders.map((order) => (
                      <tr
                        key={order.id}
                        className="border-b border-slate-100 hover:bg-slate-50"
                      >
                        <td className="py-2.5 pr-3 font-medium">
                          <Link
                            href={`/kabinet/buyurtmalar/${order.number}`}
                            className="text-emerald-700 hover:underline"
                          >
                            #{order.number}
                          </Link>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">
                          {formatTashkentDateTime(order.createdAt)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">
                            {order.customerName}
                          </div>
                          {order.customerPhone && (
                            <div className="text-xs text-slate-500">
                              {displayPhone(order.customerPhone)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {order.productTitle}
                        </td>
                        <td className="py-2.5 pr-3 font-medium whitespace-nowrap">
                          {formatMoney(parseDbTiyin(order.totalTiyin))}
                        </td>
                        <td className="py-2.5 pr-3 text-xs">
                          {tSellerDynamic(`seller.stages.${order.stage}`)}
                        </td>
                        <td className="py-2.5 text-xs">
                          {tSellerDynamic(
                            `seller.fulfillmentStatuses.${order.fulfillmentStatus}`,
                          )}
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
    </SellerShell>
  );
}

export default function KabinetOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <OverviewContent searchParams={searchParams} />
    </Suspense>
  );
}
