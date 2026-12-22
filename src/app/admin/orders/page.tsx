import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import {
  FulfillmentStatusBadge,
  PaymentMethodLabel,
  PaymentStatusBadge,
  StageBadge,
} from "@/components/admin/AdminBadges";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { Card, CardContent } from "@/components/ui/card";
import {
  FULFILLMENT_STATUSES,
  ORDER_STAGES,
  PAYMENT_STATUSES,
  parseAdminOrdersSearchParams,
  type AdminOrdersFilters,
} from "@/lib/admin/filters";
import { getAdminOrders } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { tAdmin } from "@/lib/admin/i18n";

interface AdminOrdersPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function buildOrdersHref(
  filters: AdminOrdersFilters,
  pageOverride: number,
): string {
  const params = new URLSearchParams();
  if (filters.workspace) params.set("workspace", filters.workspace);
  if (filters.stage) params.set("stage", filters.stage);
  if (filters.payment_status) {
    params.set("payment_status", filters.payment_status);
  }
  if (filters.fulfillment_status) {
    params.set("fulfillment_status", filters.fulfillment_status);
  }
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.q) params.set("q", filters.q);
  if (pageOverride > 1) params.set("page", String(pageOverride));
  const qs = params.toString();
  return qs ? `/admin/orders?${qs}` : "/admin/orders";
}

async function OrdersContent({ searchParams }: AdminOrdersPageProps) {
  await connection();
  const admin = await requireAdmin();
  const rawParams = await searchParams;
  const filters = parseAdminOrdersSearchParams(rawParams);
  const data = await getAdminOrders(filters);

  return (
    <AdminShell activeNav="orders" adminEmail={admin.email}>
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold text-slate-900">
          {tAdmin("admin.orders.title")}
        </h1>
        <p className="text-sm text-slate-500">
          {tAdmin("admin.orders.totalFound", { count: data.totalCount })}
        </p>
      </div>

      <Card className="mt-4 bg-white">
        <CardContent className="pt-4">
          <form
            method="GET"
            action="/admin/orders"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div>
              <label
                htmlFor="f-workspace"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                {tAdmin("admin.orders.filters.seller")}
              </label>
              <select
                id="f-workspace"
                name="workspace"
                defaultValue={filters.workspace ?? ""}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              >
                <option value="">{tAdmin("admin.orders.filters.allSellers")}</option>
                {data.workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.slug})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="f-stage"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                {tAdmin("admin.orders.filters.stage")}
              </label>
              <select
                id="f-stage"
                name="stage"
                defaultValue={filters.stage ?? ""}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              >
                <option value="">{tAdmin("admin.orders.filters.allStages")}</option>
                {ORDER_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {tAdmin(`admin.stages.${st}`)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="f-payment"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                {tAdmin("admin.orders.filters.paymentStatus")}
              </label>
              <select
                id="f-payment"
                name="payment_status"
                defaultValue={filters.payment_status ?? ""}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              >
                <option value="">{tAdmin("admin.orders.filters.allPayment")}</option>
                {PAYMENT_STATUSES.map((ps) => (
                  <option key={ps} value={ps}>
                    {tAdmin(`admin.paymentStatuses.${ps}`)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="f-fulfillment"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                {tAdmin("admin.orders.filters.fulfillmentStatus")}
              </label>
              <select
                id="f-fulfillment"
                name="fulfillment_status"
                defaultValue={filters.fulfillment_status ?? ""}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              >
                <option value="">
                  {tAdmin("admin.orders.filters.allFulfillment")}
                </option>
                {FULFILLMENT_STATUSES.map((fs) => (
                  <option key={fs} value={fs}>
                    {tAdmin(`admin.fulfillmentStatuses.${fs}`)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="f-from"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                {tAdmin("admin.orders.filters.from")}
              </label>
              <input
                id="f-from"
                name="from"
                type="date"
                defaultValue={filters.from ?? ""}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="f-to"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                {tAdmin("admin.orders.filters.to")}
              </label>
              <input
                id="f-to"
                name="to"
                type="date"
                defaultValue={filters.to ?? ""}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="f-q"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                {tAdmin("admin.orders.columns.number")} / {tAdmin("admin.orders.columns.phone")}
              </label>
              <input
                id="f-q"
                name="q"
                type="search"
                defaultValue={filters.q ?? ""}
                placeholder={tAdmin("admin.orders.filters.searchPlaceholder")}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              />
            </div>

            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700"
              >
                {tAdmin("admin.orders.filters.apply")}
              </button>
              <Link
                href="/admin/orders"
                className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                {tAdmin("admin.orders.filters.reset")}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="mt-4 bg-white">
        <CardContent className="pt-4">
          {data.items.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              {tAdmin("admin.orders.empty")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2 pr-2">{tAdmin("admin.orders.columns.number")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.createdAt")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.seller")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.product")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.orders.columns.total")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.customer")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.phone")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.address")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.stage")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.payment")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.fulfillment")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orders.columns.method")}</th>
                    <th className="py-2 pl-2">{tAdmin("admin.orders.columns.utm")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 pr-2 font-mono text-xs font-semibold">
                        <Link
                          href={`/admin/orders/${item.number}`}
                          className="text-emerald-700 hover:underline"
                        >
                          #{item.number}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-xs text-slate-600">
                        {formatTashkentDateTime(item.createdAt)}
                      </td>
                      <td className="px-2 py-2.5 text-xs">
                        <div className="font-medium text-slate-900">
                          {item.workspaceName}
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-xs">
                        <div className="text-slate-900">{item.productName}</div>
                        {item.offerTitle ? (
                          <div className="text-slate-500">
                            {item.offerTitle} ({item.quantity}x)
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right font-medium tabular-nums">
                        {item.totalFormatted}
                      </td>
                      <td className="px-2 py-2.5 text-xs text-slate-900">
                        {item.customerName}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 font-mono text-xs text-slate-700">
                        {item.customerPhoneDisplay}
                      </td>
                      <td className="px-2 py-2.5 text-xs text-slate-600">
                        {item.addressMissing ? (
                          <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 whitespace-nowrap">
                            {tAdmin("admin.orders.addressMissing")}
                          </span>
                        ) : (
                          item.location
                        )}
                      </td>
                      <td className="px-2 py-2.5">
                        <StageBadge value={item.stage} />
                      </td>
                      <td className="px-2 py-2.5">
                        <PaymentStatusBadge value={item.paymentStatus} />
                      </td>
                      <td className="px-2 py-2.5">
                        <FulfillmentStatusBadge value={item.fulfillmentStatus} />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-xs text-slate-700">
                        <PaymentMethodLabel value={item.paymentMethod} />
                      </td>
                      <td className="py-2.5 pl-2 text-xs text-slate-500">
                        {item.utmCampaign ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.totalPages > 1 ? (
            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-sm">
              <span className="text-xs text-slate-500">
                {tAdmin("admin.orders.pagination.page", {
                  page: data.page,
                  totalPages: data.totalPages,
                })}
              </span>
              <div className="flex gap-2">
                {data.page > 1 ? (
                  <Link
                    href={buildOrdersHref(filters, data.page - 1)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {tAdmin("admin.orders.pagination.prev")}
                  </Link>
                ) : null}
                {data.page < data.totalPages ? (
                  <Link
                    href={buildOrdersHref(filters, data.page + 1)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {tAdmin("admin.orders.pagination.next")}
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </AdminShell>
  );
}

export default function AdminOrdersPage(props: AdminOrdersPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <OrdersContent searchParams={props.searchParams} />
    </Suspense>
  );
}
