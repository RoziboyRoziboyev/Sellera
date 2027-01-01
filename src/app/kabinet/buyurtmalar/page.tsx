import { cn } from "cn";
import { Suspense } from "react";
import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { connection } from "next/server";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OrderList } from "@/components/seller/OrderList";
import { AutoRefresh } from "@/components/seller/AutoRefresh";
import { SellerShell } from "@/components/seller/SellerShell";
import {
  FULFILLMENT_STATUSES,
  ORDER_STAGES,
  PAYMENT_STATUSES,
} from "@/lib/admin/filters";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import {
  getSellerOrders,
  getSellerOrderTabCounts,
  parseSellerOrdersSearchParams,
  SELLER_ORDER_TABS,
} from "@/lib/seller/queries";
import { isOperator } from "@/lib/seller/auth";
import { requireSeller } from "@/lib/seller/require-seller";

function buildOrdersHref(params: Record<string, string | number | undefined>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `/kabinet/buyurtmalar?${qs}` : "/kabinet/buyurtmalar";
}

async function OrdersContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const session = await requireSeller({
    allowE2EFixtureReadOnly: true,
    allowOperator: true,
  });
  const raw = await searchParams;
  const filter = parseSellerOrdersSearchParams(raw);
  const [data, tabCounts] = await Promise.all([
    getSellerOrders(session.workspaceId, filter),
    getSellerOrderTabCounts(session.workspaceId),
  ]);
  const tabs = [
    { key: undefined, label: tSeller("seller.orders.tabs.all"), count: null },
    ...SELLER_ORDER_TABS.map((tab) => ({
      key: tab,
      label: tSellerDynamic(`seller.orders.tabs.${tab}`),
      count: tabCounts[tab],
    })),
  ];

  const hasFilters = Boolean(filter.overdue || filter.stage || filter.paymentStatus || filter.fulfillmentStatus);

  return (
    <SellerShell
      active="orders"
      workspaceName={session.workspaceName}
      telegramConnected={session.telegramConnected}
      access={session.access}
      operator={isOperator(session)}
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
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {tSeller("seller.orders.title")}
        </h1>
        <AutoRefresh />

        <form method="GET" action="/kabinet/buyurtmalar" className="space-y-3">
          {filter.tab ? <input type="hidden" name="tab" value={filter.tab} /> : null}
          {filter.tab === "callback" && (
            <input type="hidden" name="overdue" value={filter.overdue ? "1" : "0"} />
          )}
          <div className="flex gap-2">
            <Input
              name="q"
              type="search"
              defaultValue={filter.q ?? ""}
              aria-label={tSeller("seller.orders.searchPlaceholder")}
              placeholder={tSeller("seller.orders.searchPlaceholder")}
              className="h-11 rounded-lg border-slate-300 bg-white text-base sm:text-sm"
            />
            <Button type="submit" variant="outline" className="h-11 px-4">
              {tSeller("seller.orders.apply")}
            </Button>
          </div>
          <details open={hasFilters}>
            <summary className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg text-sm font-medium text-slate-700 hover:text-slate-900">
              <SlidersHorizontal aria-hidden="true" className="size-4" />
              {tSeller("seller.orders.filters")}
            </summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <select
                name="stage"
                defaultValue={filter.stage ?? ""}
                className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-sm"
              >
                <option value="">
                  {tSeller("seller.orders.filterStage")}:{" "}
                  {tSeller("seller.orders.all")}
                </option>
                {ORDER_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {tSellerDynamic(`seller.stages.${st}`)}
                  </option>
                ))}
              </select>

              <select
                name="payment"
                defaultValue={filter.paymentStatus ?? ""}
                className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-sm"
              >
                <option value="">
                  {tSeller("seller.orders.filterPayment")}:{" "}
                  {tSeller("seller.orders.all")}
                </option>
                {PAYMENT_STATUSES.map((ps) => (
                  <option key={ps} value={ps}>
                    {tSellerDynamic(`seller.paymentStatuses.${ps}`)}
                  </option>
                ))}
              </select>

              <select
                name="fulfillment"
                defaultValue={filter.fulfillmentStatus ?? ""}
                className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-sm"
              >
                <option value="">
                  {tSeller("seller.orders.filterFulfillment")}:{" "}
                  {tSeller("seller.orders.all")}
                </option>
                {FULFILLMENT_STATUSES.map((fs) => (
                  <option key={fs} value={fs}>
                    {tSellerDynamic(`seller.fulfillmentStatuses.${fs}`)}
                  </option>
                ))}
              </select>

            </div>
          </details>
          {hasFilters || filter.q ? (
            <Link
              href={buildOrdersHref({ tab: filter.tab })}
              className="inline-flex min-h-10 items-center text-sm font-medium text-emerald-800 underline underline-offset-4"
            >
              {tSeller("seller.orders.reset")}
            </Link>
          ) : null}
        </form>

        <nav
          aria-label={tSeller("seller.orders.tabs.label")}
          className="-mx-4 flex gap-6 overflow-x-auto border-b border-slate-200 px-4 lg:mx-0 lg:px-0"
        >
          {tabs.map((tab) => {
            const isActive = filter.tab === tab.key;
            return (
              <Link
                key={tab.key ?? "all"}
                href={buildOrdersHref({ tab: tab.key })}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 text-sm font-medium whitespace-nowrap ${
                  isActive
                    ? "border-emerald-700 text-emerald-800"
                    : "border-transparent text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
                {tab.count ? <span className="tabular-nums">{tab.count}</span> : null}
              </Link>
            );
          })}
        </nav>
        {filter.tab === "callback" && (
          <Link
            href={buildOrdersHref({
              tab: filter.tab, q: filter.q, stage: filter.stage, payment: filter.paymentStatus,
              fulfillment: filter.fulfillmentStatus, overdue: filter.overdue ? undefined : 1,
            })}
            className="inline-flex min-h-11 items-center rounded-lg border bg-white px-4 text-sm font-medium text-emerald-800"
          >
            {tSeller(filter.overdue ? "seller.orders.showAllCalls" : "seller.orders.showOverdue")}
          </Link>
        )}

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {data.items.length === 0 ? (
              <p className="px-4 py-12 text-center text-sm text-slate-600">
                {tSeller(hasFilters || filter.q || filter.tab ? "seller.orders.empty" : "seller.orders.emptyAll")}
              </p>
            ) : (
              <>
                <OrderList orders={data.items} />

                {data.totalPages > 1 ? (
                <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
                  <span>
                    {tSeller("seller.orders.countInfo", {
                      total: data.total,
                      page: data.page,
                      pages: data.totalPages,
                    })}
                  </span>
                  <div className="flex gap-2">
                    {data.page > 1 && (
                      <Link
                        href={buildOrdersHref({
                          tab: filter.tab,
                          overdue: filter.overdue ? 1 : undefined,
                          q: filter.q,
                          stage: filter.stage,
                          payment: filter.paymentStatus,
                          fulfillment: filter.fulfillmentStatus,
                          page: data.page - 1,
                        })}
                        className={cn(buttonVariants({
                          variant: "outline",
                          size: "sm",
                        }))}
                      >
                        {tSeller("seller.orders.prev")}
                      </Link>
                    )}
                    {data.page < data.totalPages && (
                      <Link
                        href={buildOrdersHref({
                          tab: filter.tab,
                          overdue: filter.overdue ? 1 : undefined,
                          q: filter.q,
                          stage: filter.stage,
                          payment: filter.paymentStatus,
                          fulfillment: filter.fulfillmentStatus,
                          page: data.page + 1,
                        })}
                        className={cn(buttonVariants({
                          variant: "outline",
                          size: "sm",
                        }))}
                      >
                        {tSeller("seller.orders.next")}
                      </Link>
                    )}
                  </div>
                </div>
                ) : null}
              </>
            )}
        </div>
      </div>
    </SellerShell>
  );
}

export default function KabinetOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <OrdersContent searchParams={searchParams} />
    </Suspense>
  );
}
