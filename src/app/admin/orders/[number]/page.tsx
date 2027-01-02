import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import {
  FulfillmentStatusBadge,
  GenericStatusBadge,
  PaymentMethodLabel,
  PaymentStatusBadge,
  StageBadge,
} from "@/components/admin/AdminBadges";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { OrderAddressCard } from "@/components/admin/OrderAddressCard";
import { OrderFulfillmentActions } from "@/components/admin/OrderFulfillmentActions";
import { OrderAgentCard } from "@/components/panel/OrderAgentCard";
import { OrderPochtaCard } from "@/components/panel/OrderPochtaCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { detachAdminPochtaShipmentAction } from "@/lib/admin/actions";
import { adminOrderNumberSchema } from "@/lib/admin/filters";
import { isOpenPochtaShipmentState } from "@/lib/integrations/oson-pochta-shipments";
import { getAdminOrderDetail } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { tAdmin } from "@/lib/admin/i18n";
import { getCancelReasonLabel } from "@/lib/orders/cancel-reasons";

interface AdminOrderDetailPageProps {
  params: Promise<{ number: string }>;
}

async function OrderDetailContent({ params }: AdminOrderDetailPageProps) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const { number: rawNumber } = await params;

  const parsedNum = adminOrderNumberSchema.safeParse(rawNumber);
  if (!parsedNum.success) {
    notFound();
  }

  const detail = await getAdminOrderDetail(parsedNum.data);
  if (!detail) {
    notFound();
  }

  const { order } = detail;

  return (
    <AdminShell activeNav="orders" adminEmail={admin.email}>
      <div className="mb-3">
        <Link
          href="/admin/orders"
          className="text-sm font-medium text-emerald-700 hover:underline"
        >
          {tAdmin("admin.orderDetail.backToOrders")}
        </Link>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {tAdmin("admin.orderDetail.title", { number: order.number })}
          </h1>
          <p className="text-sm text-slate-500">
            <Link
              href={`/admin/sellers/${encodeURIComponent(order.workspaceSlug)}`}
              className="font-medium text-emerald-700 hover:underline"
            >
              {order.workspaceName} ({order.workspaceSlug})
            </Link>{" "}
            · {order.productName}
            {order.offerTitle ? ` · ${order.offerTitle}` : ""} ·{" "}
            {formatTashkentDateTime(order.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <StageBadge value={order.stage} />
          <PaymentStatusBadge value={order.paymentStatus} />
          <FulfillmentStatusBadge value={order.fulfillmentStatus} />
        </div>
      </div>

      <OrderFulfillmentActions
        workspaceId={order.workspaceId}
        orderId={order.id}
        orderNumber={order.number}
        stage={order.stage}
        fulfillmentStatus={order.fulfillmentStatus}
        labels={{
          title: tAdmin("admin.orderDetail.fulfillment.title"),
          shipButton: tAdmin("admin.orderDetail.fulfillment.shipButton"),
          deliverButton: tAdmin("admin.orderDetail.fulfillment.deliverButton"),
          returnButton: tAdmin("admin.orderDetail.fulfillment.returnButton"),
          deliverWarning: tAdmin("admin.orderDetail.fulfillment.deliverWarning"),
          confirmShipTitle: tAdmin("admin.orderDetail.fulfillment.confirmShipTitle"),
          confirmShipBody: tAdmin("admin.orderDetail.fulfillment.confirmShipBody", {
            number: order.number,
          }),
          confirmDeliverTitle: tAdmin(
            "admin.orderDetail.fulfillment.confirmDeliverTitle",
          ),
          confirmDeliverBody: tAdmin(
            "admin.orderDetail.fulfillment.confirmDeliverBody",
            { number: order.number },
          ),
          confirmReturnTitle: tAdmin(
            "admin.orderDetail.fulfillment.confirmReturnTitle",
          ),
          confirmReturnBody: tAdmin(
            "admin.orderDetail.fulfillment.confirmReturnBody",
            { number: order.number },
          ),
          confirmYes: tAdmin("admin.orderDetail.fulfillment.confirmYes"),
          confirmCancel: tAdmin("admin.orderDetail.fulfillment.confirmCancel"),
          saving: tAdmin("admin.orderDetail.fulfillment.saving"),
          doneMessage: tAdmin("admin.orderDetail.fulfillment.doneMessage"),
        }}
      />

      <OrderAddressCard
        key={order.updatedAt}
        workspaceId={order.workspaceId}
        orderId={order.id}
        orderNumber={order.number}
        stage={order.stage}
        fulfillmentStatus={order.fulfillmentStatus}
        erased={order.erased}
        updatedAt={order.updatedAt}
        region={order.region}
        district={order.district}
        address={order.address}
        comment={order.customerComment}
        hasOpenPochtaShipment={isOpenPochtaShipmentState(
          detail.pochtaShipment?.state,
        )}
        openPochtaShipmentHint={tAdmin(
          "admin.sellers.detail.pochtaCard.openShipmentAddressHint",
        )}
        labels={{
          title: tAdmin("admin.orderDetail.addressCard.title"),
          missingBadge: tAdmin("admin.orderDetail.addressCard.missingBadge"),
          editButton: tAdmin("admin.orderDetail.addressCard.editButton"),
          regionLabel: tAdmin("admin.orderDetail.addressCard.regionLabel"),
          regionPlaceholder: tAdmin(
            "admin.orderDetail.addressCard.regionPlaceholder",
          ),
          districtLabel: tAdmin("admin.orderDetail.addressCard.districtLabel"),
          districtPlaceholder: tAdmin(
            "admin.orderDetail.addressCard.districtPlaceholder",
          ),
          addressLabel: tAdmin("admin.orderDetail.addressCard.addressLabel"),
          addressPlaceholder: tAdmin(
            "admin.orderDetail.addressCard.addressPlaceholder",
          ),
          commentLabel: tAdmin("admin.orderDetail.addressCard.commentLabel"),
          commentPlaceholder: tAdmin(
            "admin.orderDetail.addressCard.commentPlaceholder",
          ),
          legacyValueHint: tAdmin(
            "admin.orderDetail.addressCard.legacyValueHint",
          ),
          saveButton: tAdmin("admin.orderDetail.addressCard.saveButton"),
          savingButton: tAdmin("admin.orderDetail.addressCard.savingButton"),
          cancelButton: tAdmin("admin.orderDetail.addressCard.cancelButton"),
          savedMessage: tAdmin("admin.orderDetail.addressCard.savedMessage"),
          unchangedMessage: tAdmin(
            "admin.orderDetail.addressCard.unchangedMessage",
          ),
          networkError: tAdmin("admin.orderDetail.addressCard.networkError"),
        }}
      />

      {detail.agentCall ? (
        <OrderAgentCard
          agentCall={detail.agentCall}
          labels={{
            title: tAdmin("admin.agentCard.title"),
            hint: tAdmin("admin.agentCard.hint"),
            attemptLabel: tAdmin("admin.agentCard.attemptLabel"),
            durationLabel: tAdmin("admin.agentCard.durationLabel"),
            heardAddressLabel: tAdmin("admin.agentCard.heardAddressLabel"),
            heardNoteLabel: tAdmin("admin.agentCard.heardNoteLabel"),
            callbackTextLabel: tAdmin("admin.agentCard.callbackTextLabel"),
            transcriptLabel: tAdmin("admin.agentCard.transcriptLabel"),
            transcriptAgent: tAdmin("admin.agentCard.transcriptAgent"),
            transcriptCustomer: tAdmin("admin.agentCard.transcriptCustomer"),
          }}
        />
      ) : null}

      {detail.pochtaShipment ? (
        <OrderPochtaCard
          shipment={detail.pochtaShipment}
          lastSyncedFormatted={
            detail.pochtaShipment.lastSyncedAt
              ? formatTashkentDateTime(detail.pochtaShipment.lastSyncedAt)
              : null
          }
          detachInput={{
            workspaceId: order.workspaceId,
            orderId: order.id,
            orderNumber: order.number,
          }}
          onDetach={detachAdminPochtaShipmentAction}
          labels={{
            title: tAdmin("admin.sellers.detail.pochtaCard.title"),
            testBadge: tAdmin("admin.sellers.detail.pochtaCard.testBadge"),
            externalRefLabel: tAdmin(
              "admin.sellers.detail.pochtaCard.externalRefLabel",
            ),
            trackingLabel: tAdmin(
              "admin.sellers.detail.pochtaCard.trackingLabel",
            ),
            stateLabel: tAdmin("admin.sellers.detail.pochtaCard.stateLabel"),
            pochtaStatusLabel: tAdmin(
              "admin.sellers.detail.pochtaCard.pochtaStatusLabel",
            ),
            lastSyncedLabel: tAdmin(
              "admin.sellers.detail.pochtaCard.lastSyncedLabel",
            ),
            errorLabel: tAdmin("admin.sellers.detail.pochtaCard.errorLabel"),
            openTrackingLink: tAdmin(
              "admin.sellers.detail.pochtaCard.openTrackingLink",
            ),
            detachButton: tAdmin(
              "admin.sellers.detail.pochtaCard.detachButton",
            ),
            detachWarning: tAdmin(
              "admin.sellers.detail.pochtaCard.detachWarning",
            ),
            detachConfirmButton: tAdmin(
              "admin.sellers.detail.pochtaCard.detachConfirmButton",
            ),
            detachCancelButton: tAdmin(
              "admin.sellers.detail.pochtaCard.detachCancelButton",
            ),
            detachBusy: tAdmin("admin.sellers.detail.pochtaCard.detachBusy"),
            detachDone: tAdmin("admin.sellers.detail.pochtaCard.detachDone"),
            networkError: tAdmin(
              "admin.sellers.detail.pochtaCard.networkError",
            ),
          }}
        />
      ) : null}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {tAdmin("admin.orderDetail.amountsTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.subtotal")}</span>
              <span className="tabular-nums">{order.subtotalFormatted}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.discount")}</span>
              <span className="tabular-nums">{order.discountFormatted}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.deliveryFee")}</span>
              <span className="tabular-nums">{order.deliveryFeeFormatted}</span>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-2 font-semibold">
              <span>{tAdmin("admin.orderDetail.total")}</span>
              <span className="tabular-nums">{order.totalFormatted}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.prepay")}</span>
              <span className="tabular-nums">{order.prepayFormatted}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.paid")}</span>
              <span className="tabular-nums text-emerald-700 font-medium">
                {order.paidFormatted}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.cod")}</span>
              <span className="tabular-nums font-medium">{order.codFormatted}</span>
            </div>
            {order.refundedFormatted ? (
              <div className="flex justify-between">
                <span className="text-slate-500">{tAdmin("admin.orderDetail.refunded")}</span>
                <span className="tabular-nums">{order.refundedFormatted}</span>
              </div>
            ) : null}
            {order.refundDueFormatted ? (
              <div className="flex justify-between">
                <span className="text-slate-500">{tAdmin("admin.orderDetail.refundDue")}</span>
                <span className="tabular-nums font-medium text-amber-800">{order.refundDueFormatted}</span>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-slate-100 pt-2">
              <span className="text-slate-500">{tAdmin("admin.orders.columns.method")}</span>
              <PaymentMethodLabel value={order.paymentMethod} />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {tAdmin("admin.orderDetail.customerTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.customerName")}</span>
              <span className="font-medium text-right">{order.customerName}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.customerPhone")}</span>
              <span className="font-mono text-right">{order.customerPhoneDisplay}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">{tAdmin("admin.orderDetail.location")}</span>
              <span className="text-right">{order.location}</span>
            </div>
            {order.cancelReason && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tAdmin("admin.orderDetail.cancelReasonLabel")}
                </span>
                <span className="font-medium text-right text-rose-700">
                  {getCancelReasonLabel(order.cancelReason) ?? order.cancelReason}
                </span>
              </div>
            )}
            {detail.customerHistory && (
              <div className="border-t border-slate-100 pt-2">
                <div className="text-xs font-medium text-slate-500">
                  {tAdmin("admin.orderDetail.customerHistoryTitle")}
                </div>
                {detail.customerHistory.total === 0 ? (
                  <p className="mt-1 text-xs text-slate-600">
                    {tAdmin("admin.orderDetail.historyEmpty")}
                  </p>
                ) : (
                  <div className="mt-1.5 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {detail.customerHistory.returned >= 1 && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                          ⚠️ {tAdmin("admin.orderDetail.historyReturnWarning")}
                        </span>
                      )}
                      <span className="font-semibold text-slate-900">
                        {tAdmin("admin.orderDetail.historySummary", {
                          total: detail.customerHistory.total,
                        })}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-slate-600">
                      {detail.customerHistory.delivered > 0 && (
                        <span>
                          {tAdmin("admin.orderDetail.historyDelivered", {
                            count: detail.customerHistory.delivered,
                          })}
                        </span>
                      )}
                      {detail.customerHistory.returned > 0 && (
                        <span className="font-medium text-amber-800">
                          {tAdmin("admin.orderDetail.historyReturned", {
                            count: detail.customerHistory.returned,
                          })}
                        </span>
                      )}
                      {detail.customerHistory.cancelled > 0 && (
                        <span>
                          {tAdmin("admin.orderDetail.historyCancelled", {
                            count: detail.customerHistory.cancelled,
                          })}
                        </span>
                      )}
                    </div>
                    {detail.customerHistory.open >= 1 && (
                      <p className="font-medium text-sky-800">
                        ⏳{" "}
                        {tAdmin("admin.orderDetail.historyOpen", {
                          count: detail.customerHistory.open,
                        })}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="border-t border-slate-100 pt-2">
              <div className="text-xs font-medium text-slate-500">
                {tAdmin("admin.orderDetail.utm")}
              </div>
              <div className="mt-1 text-xs text-slate-700">
                {[
                  order.utmSource && `source=${order.utmSource}`,
                  order.utmMedium && `medium=${order.utmMedium}`,
                  order.utmCampaign && `campaign=${order.utmCampaign}`,
                  order.utmContent && `content=${order.utmContent}`,
                  order.utmTerm && `term=${order.utmTerm}`,
                ]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4 bg-white">
        <CardHeader>
          <CardTitle className="text-base">
            {tAdmin("admin.orderDetail.eventsTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {detail.events.length === 0 ? (
            <p className="text-sm text-slate-500">
              {tAdmin("admin.orderDetail.emptyEvents")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">{tAdmin("admin.orderDetail.columns.time")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.type")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.transition")}</th>
                    <th className="py-2 pl-2">{tAdmin("admin.orderDetail.columns.actor")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="whitespace-nowrap py-2 pr-3 text-slate-600">
                        {formatTashkentDateTime(ev.createdAt)}
                      </td>
                      <td className={["address", "agent_call", "offer"].includes(ev.type) ? "px-2 py-2 font-medium text-slate-900" : "px-2 py-2 font-mono"}>
                        {ev.type === "address"
                          ? tAdmin("admin.orderDetail.eventTypes.address")
                          : ev.type === "agent_call"
                            ? tAdmin("admin.orderDetail.eventTypes.agentCall")
                            : ev.type === "offer"
                              ? tAdmin("admin.orderDetail.eventTypes.offer")
                              : ev.type === "manual_refund"
                                ? tAdmin("admin.orderDetail.eventTypes.manualRefund")
                                : ev.type}
                      </td>
                      <td className="px-2 py-2">
                        {ev.type === "address"
                          ? (ev.changedFields ?? [])
                              .map((field) =>
                                tAdmin(`admin.orderDetail.addressFields.${field}`),
                              )
                              .join(", ") || "—"
                          : ev.type === "manual_refund"
                            ? `${formatMoney(parseDbTiyin(ev.fromValue))} → ${formatMoney(parseDbTiyin(ev.toValue))}`
                            : `${ev.fromValue ?? "—"} → ${ev.toValue ?? "—"}`}
                      </td>
                      <td className="py-2 pl-2 font-mono text-slate-600">
                        {ev.actor}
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
              {tAdmin("admin.orderDetail.paymentsTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {detail.payments.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tAdmin("admin.orderDetail.emptyPayments")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[440px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">{tAdmin("admin.orderDetail.columns.provider")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.kind")}</th>
                      <th className="px-2 py-2 text-right">{tAdmin("admin.orderDetail.columns.amount")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.state")}</th>
                      <th className="py-2 pl-2">{tAdmin("admin.orderDetail.columns.paidAt")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.payments.map((pay) => (
                      <tr key={pay.id}>
                        <td className="py-2 pr-2 font-mono">{pay.provider}</td>
                        <td className="px-2 py-2">{pay.kind}</td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {pay.amountFormatted}
                        </td>
                        <td className="px-2 py-2">
                          <GenericStatusBadge value={pay.state} />
                        </td>
                        <td className="py-2 pl-2 text-slate-600">
                          {formatTashkentDateTime(pay.paidAt ?? pay.createdAt)}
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
              {tAdmin("admin.orderDetail.capiTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {detail.capiEvents.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tAdmin("admin.orderDetail.emptyCapi")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">{tAdmin("admin.orderDetail.columns.eventName")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.status")}</th>
                      <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.time")}</th>
                      <th className="py-2 pl-2">{tAdmin("admin.orderDetail.columns.fbtraceId")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.capiEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 pr-2 font-medium">{ev.eventName}</td>
                        <td className="px-2 py-2">
                          <GenericStatusBadge value={ev.status} />
                        </td>
                        <td className="px-2 py-2 text-slate-600">
                          {formatTashkentDateTime(ev.sentAt ?? ev.eventTime)}
                        </td>
                        <td className="py-2 pl-2 font-mono text-slate-600">
                          {ev.fbtraceId ?? "—"}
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

      <Card className="mt-4 bg-white">
        <CardHeader>
          <CardTitle className="text-base">
            {tAdmin("admin.orderDetail.outboxTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {detail.outbox.length === 0 ? (
            <p className="text-sm text-slate-500">
              {tAdmin("admin.orderDetail.emptyOutbox")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2">{tAdmin("admin.orderDetail.columns.topic")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.status")}</th>
                    <th className="px-2 py-2 text-right">{tAdmin("admin.orderDetail.columns.attempts")}</th>
                    <th className="px-2 py-2">{tAdmin("admin.orderDetail.columns.time")}</th>
                    <th className="py-2 pl-2">{tAdmin("admin.orderDetail.columns.error")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.outbox.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-2 font-mono">{row.topic}</td>
                      <td className="px-2 py-2">
                        <GenericStatusBadge value={row.status} />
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
    </AdminShell>
  );
}

export default function AdminOrderDetailPage(props: AdminOrderDetailPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <OrderDetailContent params={props.params} />
    </Suspense>
  );
}
