import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { StatusBadge } from "@/components/panel/StatusBadge";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { formatWhen, getOrderStep } from "@/lib/orders/next-step";
import { display as displayPhone } from "@/lib/phone";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import type { SellerOrderSummary } from "@/lib/seller/queries";

/** Buyurtmalar ro'yxati: butun qator bosiladi, bitta qatorda bitta holat. */
export function OrderList({ orders }: { orders: SellerOrderSummary[] }) {
  return (
    <ul className="divide-y divide-slate-100">
      {orders.map((order) => {
        const { step, tone } = getOrderStep(order);
        const isNew = order.fulfillmentStatus === "new";
        return (
          <li key={order.id}>
            <Link
              href={`/kabinet/buyurtmalar/${order.number}`}
              className="flex items-center gap-3 px-4 py-3.5 hover:bg-slate-50 lg:px-5"
            >
              <span className="grid min-w-0 flex-1 gap-x-6 gap-y-1 lg:grid-cols-[1.4fr_1fr_1fr] lg:items-center">
                <span className="min-w-0">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-base font-semibold text-slate-900">
                      {order.customerName}
                    </span>
                    <span className="shrink-0 text-sm text-slate-500">#{order.number}</span>
                  </span>
                  <span className="block text-sm text-slate-600">
                    {order.customerPhone ? displayPhone(order.customerPhone) : "—"}
                  </span>
                </span>
                <span className="min-w-0 text-sm text-slate-600">
                  <span className="font-semibold whitespace-nowrap text-slate-900 tabular-nums">
                    {formatMoney(parseDbTiyin(order.totalTiyin))}
                  </span>
                  <span className="lg:hidden"> · </span>
                  <span className="lg:block lg:truncate">{order.productTitle}</span>
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-500">
                  <StatusBadge label={tSellerDynamic(`seller.steps.${step}`)} tone={tone} />
                  {order.paymentStatus === "paid" && step !== "delivered" ? (
                    <StatusBadge label={tSeller("seller.paymentStatuses.paid")} tone="emerald" />
                  ) : null}
                  {isNew && order.callbackAt ? (
                    <span className={order.callbackLate ? "font-medium text-red-700" : ""}>
                      {tSeller(
                        order.callbackLate
                          ? "seller.orders.callbackLate"
                          : "seller.orders.callbackAt",
                        { date: formatWhen(order.callbackAt) },
                      )}
                    </span>
                  ) : (
                    <span>{formatWhen(order.createdAt)}</span>
                  )}
                  {isNew && order.agentDecision ? (
                    <span className="text-slate-700">
                      🤖 {tSellerDynamic(`seller.agentCard.decisions.${order.agentDecision}`)}
                    </span>
                  ) : null}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-slate-400" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
