import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  FULFILLMENT_TONE,
  PAYMENT_TONE,
  STAGE_TONE,
  StatusBadge,
} from "@/components/panel/StatusBadge";
import { AutoRefresh } from "@/components/seller/AutoRefresh";
import { SellerShell } from "@/components/seller/SellerShell";
import {
  FULFILLMENT_STATUSES,
  ORDER_STAGES,
  PAYMENT_STATUSES,
} from "@/lib/admin/filters";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { display as displayPhone } from "@/lib/phone";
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

        <nav
          aria-label={tSeller("seller.orders.tabs.label")}
          className="flex flex-wrap gap-2"
        >
          {tabs.map((tab) => {
            const isActive = filter.tab === tab.key;
            return (
              <Link
                key={tab.key ?? "all"}
                href={buildOrdersHref({ tab: tab.key })}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium ${
                  isActive
                    ? "border-emerald-700 bg-emerald-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {tab.label}
                {tab.count === null ? null : (
                  <span className="tabular-nums">{tab.count}</span>
                )}
              </Link>
            );
          })}
        </nav>

        <Card>
          <CardContent>
            <form
              method="GET"
              action="/kabinet/buyurtmalar"
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
            >
              {filter.tab ? <input type="hidden" name="tab" value={filter.tab} /> : null}
              <Input
                name="q"
                defaultValue={filter.q ?? ""}
                placeholder={tSeller("seller.orders.searchPlaceholder")}
              />

              <select
                name="stage"
                defaultValue={filter.stage ?? ""}
                className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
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
                className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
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
                className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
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

              <div className="flex gap-2">
                <Button type="submit" size="sm" className="flex-1">
                  {tSeller("seller.orders.apply")}
                </Button>
                <Link
                  href="/kabinet/buyurtmalar"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {tSeller("seller.orders.reset")}
                </Link>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            {data.items.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                {tSeller("seller.orders.empty")}
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 pr-3">
                          {tSeller("seller.orders.columns.number")}
                        </th>
                        <th className="hidden md:table-cell py-2 pr-3">
                          {tSeller("seller.orders.columns.date")}
                        </th>
                        <th className="py-2 pr-3">
                          {tSeller("seller.orders.columns.customer")}
                        </th>
                        <th className="hidden lg:table-cell py-2 pr-3">
                          {tSeller("seller.orders.columns.product")}
                        </th>
                        <th className="py-2 pr-3">
                          {tSeller("seller.orders.columns.amount")}
                        </th>
                        <th className="hidden md:table-cell py-2 pr-3">
                          {tSeller("seller.orders.columns.stage")}
                        </th>
                        <th className="hidden md:table-cell py-2 pr-3">
                          {tSeller("seller.orders.columns.payment")}
                        </th>
                        <th className="py-2">
                          {tSeller("seller.orders.columns.fulfillment")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((order) => (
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
                          <td className="hidden py-2.5 pr-3 text-slate-600 whitespace-nowrap md:table-cell">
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
                            {order.agentDecision && (
                              <div
                                className={`text-xs font-medium ${
                                  order.agentDecision === "confirmed"
                                    ? "text-emerald-700"
                                    : "text-slate-600"
                                }`}
                              >
                                🤖 {tSellerDynamic(`seller.agentCard.decisions.${order.agentDecision}`)}
                              </div>
                            )}
                            {order.callbackAt && order.fulfillmentStatus === "new" && (
                              <div
                                className={`text-xs font-medium ${
                                  order.callbackLate
                                    ? "text-red-700"
                                    : "text-amber-800"
                                }`}
                              >
                                {tSeller(
                                  order.callbackLate
                                    ? "seller.orders.callbackLate"
                                    : "seller.orders.callbackAt",
                                  { date: formatTashkentDateTime(order.callbackAt) },
                                )}
                              </div>
                            )}
                          </td>
                          <td className="hidden py-2.5 pr-3 text-slate-700 lg:table-cell">
                            {order.productTitle}
                          </td>
                          <td className="py-2.5 pr-3 font-medium whitespace-nowrap">
                            {formatMoney(parseDbTiyin(order.totalTiyin))}
                          </td>
                          <td className="hidden py-2.5 pr-3 text-xs md:table-cell">
                            <StatusBadge
                              label={tSellerDynamic(`seller.stages.${order.stage}`)}
                              tone={STAGE_TONE[order.stage]}
                            />
                          </td>
                          <td className="hidden py-2.5 pr-3 text-xs md:table-cell">
                            <StatusBadge
                              label={tSellerDynamic(`seller.paymentStatuses.${order.paymentStatus}`)}
                              tone={PAYMENT_TONE[order.paymentStatus]}
                            />
                          </td>
                          <td className="py-2.5 text-xs">
                            <StatusBadge
                              label={tSellerDynamic(`seller.fulfillmentStatuses.${order.fulfillmentStatus}`)}
                              tone={FULFILLMENT_TONE[order.fulfillmentStatus]}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs text-slate-600">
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
                          q: filter.q,
                          stage: filter.stage,
                          payment: filter.paymentStatus,
                          fulfillment: filter.fulfillmentStatus,
                          page: data.page - 1,
                        })}
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        {tSeller("seller.orders.prev")}
                      </Link>
                    )}
                    {data.page < data.totalPages && (
                      <Link
                        href={buildOrdersHref({
                          tab: filter.tab,
                          q: filter.q,
                          stage: filter.stage,
                          payment: filter.paymentStatus,
                          fulfillment: filter.fulfillmentStatus,
                          page: data.page + 1,
                        })}
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        {tSeller("seller.orders.next")}
                      </Link>
                    )}
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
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
