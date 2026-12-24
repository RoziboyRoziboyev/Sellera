import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import {
  CircleCheck,
  MessageSquare,
  Package,
  Percent,
} from "lucide-react";
import {
  DailyOrdersChart,
  FunnelBars,
  PageHeader,
  Panel,
  PeriodTabs,
  StatGrid,
} from "@/components/panel/PanelParts";
import {
  FULFILLMENT_TONE,
  STAGE_TONE,
  StatusBadge,
} from "@/components/panel/StatusBadge";
import { StartChecklist } from "@/components/seller/StartChecklist";
import { SellerShell } from "@/components/seller/SellerShell";
import { ADMIN_PERIODS, parseAdminPeriod } from "@/lib/admin/filters";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { display as displayPhone } from "@/lib/phone";
import { getStartSteps } from "@/lib/seller/editor-queries";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getSellerDailyStats, getSellerOverview } from "@/lib/seller/queries";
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
  const chartDays = period === "30d" ? 30 : 7;
  const [data, startSteps, daily] = await Promise.all([
    getSellerOverview(session.workspaceId, period),
    getStartSteps(session.workspaceId, session.telegramConnected).catch((err) => {
      console.error(
        "[kabinet] boshlash ro'yxati xatosi:",
        sanitizeAdminError(err instanceof Error ? err.message : String(err)),
      );
      return null;
    }),
    getSellerDailyStats(session.workspaceId, chartDays).catch((err) => {
      console.error(
        "[kabinet] kunlik grafik xatosi:",
        sanitizeAdminError(err instanceof Error ? err.message : String(err)),
      );
      return null;
    }),
  ]);
  const cancelMax = Math.max(
    1,
    ...data.cancelReasons.items.map((item) => item.count),
  );

  return (
    <SellerShell
      active="overview"
      workspaceName={session.workspaceName}
      telegramConnected={session.telegramConnected}
      access={session.access}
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
      <div className="space-y-4 lg:space-y-6">
        <PageHeader
          title={tSeller("seller.overview.title")}
          description={tSeller("seller.overview.subtitle", {
            shop: session.workspaceName,
          })}
        >
          <PeriodTabs
            items={ADMIN_PERIODS.map((p) => ({
              key: p,
              href: `/kabinet?period=${p}`,
              label: tSellerDynamic(`seller.periods.${p}`),
              active: p === data.period,
            }))}
          />
        </PageHeader>

        {startSteps ? <StartChecklist steps={startSteps} /> : null}

        <StatGrid
          items={[
            {
              label: tSeller("seller.overview.leads"),
              value: String(data.leads),
              icon: MessageSquare,
            },
            {
              label: tSeller("seller.overview.orders"),
              value: String(data.placed),
              icon: Package,
            },
            {
              label: tSeller("seller.overview.paid"),
              value: String(data.paid),
              icon: CircleCheck,
            },
            {
              label: tSeller("seller.overview.conversion"),
              value: data.conversionPct === null ? "—" : `${data.conversionPct}%`,
              icon: Percent,
            },
          ]}
        />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-6">
          <Panel
            className="lg:col-span-2"
            title={tSeller("seller.overview.chartTitle")}
            description={tSeller("seller.overview.chartDescription", {
              days: chartDays,
            })}
          >
            {daily ? (
              <DailyOrdersChart
                points={daily}
                leadsLabel={tSeller("seller.overview.chartLeads")}
                placedLabel={tSeller("seller.overview.chartPlaced")}
              />
            ) : (
              <p className="py-10 text-center text-sm text-slate-500">
                {tSeller("seller.overview.chartUnavailable")}
              </p>
            )}
          </Panel>

          <Panel
            title={tSeller("seller.overview.funnelTitle")}
            description={tSeller("seller.overview.funnelDescription")}
          >
            <FunnelBars
              steps={[
                { label: tSeller("seller.overview.visits"), value: data.visits },
                { label: tSeller("seller.overview.leads"), value: data.leads },
                { label: tSeller("seller.overview.orders"), value: data.placed },
                { label: tSeller("seller.overview.paid"), value: data.paid },
              ]}
            />
            <div className="mt-5 flex items-baseline justify-between border-t border-slate-200 pt-4 text-sm">
              <span className="text-slate-600">
                {tSeller("seller.overview.abandoned")}
              </span>
              <span className="font-semibold tabular-nums text-red-700">
                {data.abandoned}
              </span>
            </div>
          </Panel>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-6">
          <Panel
            flush
            className="lg:col-span-2"
            title={tSeller("seller.overview.recentOrders")}
            action={
              <Link
                href="/kabinet/buyurtmalar"
                className="text-sm font-medium whitespace-nowrap text-emerald-700 hover:underline"
              >
                {tSeller("seller.overview.viewAllOrders")}
              </Link>
            }
          >
            {data.recentOrders.length === 0 ? (
              <p className="px-5 pb-10 pt-6 text-center text-sm text-slate-500">
                {tSeller("seller.overview.emptyOrders")}
              </p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-y border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 pl-4 font-medium lg:pl-5">
                      {tSeller("seller.orders.columns.number")}
                    </th>
                    <th className="px-3 py-2 font-medium">
                      {tSeller("seller.orders.columns.customer")}
                    </th>
                    <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">
                      {tSeller("seller.orders.columns.amount")}
                    </th>
                    <th className="hidden px-3 py-2 font-medium xl:table-cell">
                      {tSeller("seller.orders.columns.stage")}
                    </th>
                    <th className="py-2 pr-4 pl-3 font-medium lg:pr-5">
                      {tSeller("seller.orders.columns.fulfillment")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-slate-50">
                      <td className="py-3 pr-3 pl-4 align-top lg:pl-5">
                        <Link
                          href={`/kabinet/buyurtmalar/${order.number}`}
                          className="font-semibold text-emerald-700 hover:underline"
                        >
                          #{order.number}
                        </Link>
                        <div className="text-xs text-slate-500">
                          {formatTashkentDateTime(order.createdAt)}
                        </div>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <div className="font-medium text-slate-900">
                          {order.customerName}
                        </div>
                        {order.customerPhone && (
                          <div className="text-xs text-slate-500">
                            {displayPhone(order.customerPhone)}
                          </div>
                        )}
                      </td>
                      <td className="hidden px-3 py-3 text-right align-top font-medium whitespace-nowrap tabular-nums sm:table-cell">
                        {formatMoney(parseDbTiyin(order.totalTiyin))}
                        <div className="text-xs font-normal text-slate-500">
                          {order.productTitle}
                        </div>
                      </td>
                      <td className="hidden px-3 py-3 align-top xl:table-cell">
                        <StatusBadge
                          label={tSellerDynamic(`seller.stages.${order.stage}`)}
                          tone={STAGE_TONE[order.stage]}
                        />
                      </td>
                      <td className="py-3 pr-4 pl-3 align-top lg:pr-5">
                        <StatusBadge
                          label={tSellerDynamic(
                            `seller.fulfillmentStatuses.${order.fulfillmentStatus}`,
                          )}
                          tone={FULFILLMENT_TONE[order.fulfillmentStatus]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>

          <Panel
            title={tSeller("seller.overview.cancelReasons.title")}
            description={tSeller("seller.overview.cancelReasons.subtitle")}
          >
            {data.cancelReasons.totalCancelled === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                {tSeller("seller.overview.cancelReasons.empty")}
              </p>
            ) : (
              <ul className="space-y-3 text-sm">
                {data.cancelReasons.items
                  .filter((item) => item.count > 0)
                  .map((item) => (
                    <li key={item.code}>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-600">
                          {tSellerDynamic(
                            `seller.overview.cancelReasons.${item.code}`,
                          )}
                        </span>
                        <span className="tabular-nums text-slate-900">
                          <span className="font-semibold">{item.count}</span>
                          {item.pct !== null && (
                            <span className="ml-1.5 text-xs text-slate-500">
                              {item.pct}%
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${(item.count / cancelMax) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                <li className="flex justify-between border-t border-slate-200 pt-3 text-slate-600">
                  <span>{tSeller("seller.overview.cancelReasons.totalLabel")}</span>
                  <span className="font-semibold tabular-nums text-slate-900">
                    {data.cancelReasons.totalCancelled}
                  </span>
                </li>
              </ul>
            )}
          </Panel>
        </div>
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
