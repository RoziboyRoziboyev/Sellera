import { OperatorActivity } from "@/components/seller/OperatorActivity";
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
import { OrderList } from "@/components/seller/OrderList";
import { StartChecklist } from "@/components/seller/StartChecklist";
import { SellerShell } from "@/components/seller/SellerShell";
import { ADMIN_PERIODS, parseAdminPeriod } from "@/lib/admin/filters";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { getStartSteps } from "@/lib/seller/editor-queries";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getSellerDailyStats, getSellerOrderTabCounts, getSellerOverview } from "@/lib/seller/queries";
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
  const [data, startSteps, daily, todo] = await Promise.all([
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
    getSellerOrderTabCounts(session.workspaceId).catch((err) => {
      console.error(
        "[kabinet] vazifalar soni xatosi:",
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
        <PageHeader title={tSeller("seller.overview.title")} />

        {/* Buyurtmasi yo'q yangi do'konda birinchi ish — boshlash ro'yxati */}
        {startSteps ? <StartChecklist steps={startSteps} /> : null}

        {todo ? (
          <section aria-label={tSeller("seller.todo.title")} className="grid gap-3 sm:grid-cols-3">
            {(["new", "callback", "confirmed"] as const).map((tab) => (
              <Link
                key={tab}
                href={`/kabinet/buyurtmalar?tab=${tab}`}
                className={`flex min-h-16 items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                  todo[tab] > 0
                    ? "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <span className="text-base font-medium">{tSellerDynamic(`seller.todo.${tab}`)}</span>
                <span className="text-2xl font-semibold tabular-nums">{todo[tab]}</span>
              </Link>
            ))}
          </section>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <h2 className="text-lg font-semibold text-slate-900">{tSeller("seller.overview.resultsTitle")}</h2>
          <PeriodTabs
            items={ADMIN_PERIODS.map((p) => ({
              key: p,
              href: `/kabinet?period=${p}`,
              label: tSellerDynamic(`seller.periods.${p}`),
              active: p === data.period,
            }))}
          />
        </div>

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
              <OrderList orders={data.recentOrders.slice(0, 5)} />
            )}
          </Panel>

          <Panel
            title={tSeller("seller.overview.cancelReasons.title")}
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
      {session.role === "owner" && (
        <Suspense fallback={null}>
          <OperatorActivity workspaceId={session.workspaceId} period={period} />
        </Suspense>
      )}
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
