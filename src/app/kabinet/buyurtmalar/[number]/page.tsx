import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft, Phone } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/panel/StatusBadge";
import { OrderAddressCard } from "@/components/admin/OrderAddressCard";
import { OrderAgentCard } from "@/components/panel/OrderAgentCard";
import { OrderPochtaCard } from "@/components/panel/OrderPochtaCard";
import { OrderOperatorCard } from "@/components/seller/OrderOperatorCard";
import { SellerShell } from "@/components/seller/SellerShell";
import {
  getSellerPochtaButton,
  isOpenPochtaShipmentState,
} from "@/lib/integrations/oson-pochta-shipments";
import { updateSellerOrderAddressAction } from "@/lib/seller/actions";
import { adminOrderNumberSchema } from "@/lib/admin/filters";
import { formatTashkentDateTime, toTashkentLocal } from "@/lib/admin/stats";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { CANCEL_REASONS, getCancelReasonLabel } from "@/lib/orders/cancel-reasons";
import { display as displayPhone, isErasedPhone } from "@/lib/phone";
import { RefundRecord } from "@/components/seller/RefundRecord";
import { getSellerMessages, tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getOrderPochtaContext, getSellerOrderDetail } from "@/lib/seller/queries";
import { formatWhen, getOrderStep } from "@/lib/orders/next-step";
import { getCashDueTiyin, getRefundDueTiyin } from "@/lib/orders/refund-due";
import { isOperator } from "@/lib/seller/auth";
import { requireSeller } from "@/lib/seller/require-seller";

async function OrderDetailContent({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  await connection();
  const session = await requireSeller({
    allowE2EFixtureReadOnly: true,
    allowOperator: true,
  });
  const { number: rawNumber } = await params;
  const parsedNumber = adminOrderNumberSchema.safeParse(rawNumber);
  if (!parsedNumber.success) {
    notFound();
  }

  const order = await getSellerOrderDetail(
    session.workspaceId,
    parsedNumber.data,
  );
  if (!order) {
    notFound();
  }
  const pochtaContext = await getOrderPochtaContext(session.workspaceId, order.id);
  const pochta = isErasedPhone(order.customerPhone)
    ? null
    : getSellerPochtaButton({
        context: pochtaContext,
        shipment: order.pochtaShipment,
        fulfillmentStatus: order.fulfillmentStatus,
      });

  const { step, tone } = getOrderStep(order);
  const paid = parseDbTiyin(order.paidTiyin);
  const recorded = parseDbTiyin(order.manualRefundTiyin);
  const cashDue = getCashDueTiyin(order);
  const refundDue = getRefundDueTiyin(order);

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
      <div className="space-y-6">
        <div className="flex flex-col gap-2">
          <Link
            href="/kabinet/buyurtmalar"
            className="inline-flex items-center gap-1.5 text-sm text-emerald-700 hover:underline self-start"
          >
            <ArrowLeft className="h-4 w-4" />
            {tSeller("seller.orderDetail.back")}
          </Link>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight break-words text-slate-900">
                {order.customerName}
              </h1>
              <p className="mt-1 text-base text-slate-700">
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatMoney(parseDbTiyin(order.totalTiyin))}
                </span>
                {" · "}
                {order.productTitle}
              </p>
              <p className="mt-0.5 text-sm text-slate-600">
                {tSeller("seller.orderDetail.title", { number: order.number })}
                {" · "}
                {formatWhen(order.createdAt)}
              </p>
            </div>
            <StatusBadge label={tSellerDynamic(`seller.steps.${step}`)} tone={tone} />
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className="space-y-4">
        {recorded > 0n && (
          <p className="rounded-xl bg-emerald-50 p-4 font-medium text-emerald-900">
            {tSeller("seller.orderDetail.recorded", { amount: formatMoney(recorded) })}
          </p>
        )}
        {refundDue > 0n ? (
          <div
            role="status"
            className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 lg:p-5"
          >
            <p className="font-semibold">
              {tSeller(recorded ? "seller.orderDetail.remaining" : "seller.orderDetail.refundTitle", { amount: formatMoney(refundDue) })}
            </p>
            <p className="mt-1 text-sm">
              {tSeller(
                order.fulfillmentStatus === "returned"
                  ? "seller.orderDetail.refundReturnedHint"
                  : "seller.orderDetail.refundCancelledHint",
              )}
            </p>
          </div>
        ) : null}
        {session.role === "owner" && (refundDue > 0n || recorded > 0n) &&
          ["returned", "cancelled"].includes(order.fulfillmentStatus) &&
          ["paid", "partially_paid"].includes(order.paymentStatus) && (
          <RefundRecord
            key={order.id + "-" + order.manualRefundRevision}
            id={order.id}
            number={order.number}
            max={paid}
            revision={order.manualRefundRevision ?? 0}
            labels={getSellerMessages().orderDetail.refundRecord}
          />
        )}
        <OrderOperatorCard
          orderId={order.id}
          orderNumber={order.number}
          stage={order.stage}
          fulfillmentStatus={order.fulfillmentStatus}
          statusVersion={order.statusVersion}
          phone={
            order.customerPhone && !isErasedPhone(order.customerPhone)
              ? order.customerPhone
              : null
          }
          note={order.operatorNote ?? ""}
          callbackLocal={order.callbackAt ? toTashkentLocal(order.callbackAt) : ""}
          pochta={pochta ? (pochta.action === "cancel" ? "cancel" : "send") : null}
          cancelReasons={CANCEL_REASONS.map(({ code, label }) => ({ code, label }))}
          labels={{
            title: tSellerDynamic(`seller.operator.steps.${step}.title`),
            hint: tSellerDynamic(`seller.operator.steps.${step}.hint`),
            callButton: tSeller("seller.operator.callButton"),
            calledButton: tSeller("seller.operator.calledButton"),
            confirm: tSeller("seller.operator.confirm"),
            cancel: tSeller("seller.operator.cancel"),
            ship: tSeller("seller.operator.ship"),
            deliver: tSeller("seller.operator.deliver"),
            return: tSeller("seller.operator.return"),
            askConfirm: tSeller(
              order.stage === "placed"
                ? "seller.operator.askConfirmPlaced"
                : "seller.operator.askConfirm",
            ),
            askShip: tSeller("seller.operator.askShip"),
            askDeliver: order.paymentStatus === "paid"
              ? tSeller("seller.operator.confirmPrepaid", { number: order.number })
              : cashDue > 0n
                ? tSeller("seller.operator.confirmCash", { number: order.number, amount: formatMoney(cashDue) })
                : tSeller("seller.operator.askDeliver"),
            askReturn: tSeller("seller.operator.askReturn"),
            askCancel:
              paid > 0n
                ? tSeller("seller.operator.askCancelPaid", { amount: formatMoney(paid) })
                : tSeller("seller.operator.askCancel"),
            yes: tSeller("seller.operator.yes"),
            no: tSeller("seller.operator.no"),
            saving: tSeller("seller.operator.saving"),
            done: tSeller("seller.operator.done"),
            unchanged: tSeller("seller.operator.unchanged"),
            noteLabel: tSeller("seller.operator.noteLabel"),
            notePlaceholder: tSeller("seller.operator.notePlaceholder"),
            callbackLabel: tSeller("seller.operator.callbackLabel"),
            saveNote: tSeller("seller.operator.saveNote"),
            savedByOther: tSeller("seller.operator.savedByOther"),
            networkError: tSeller("seller.operator.networkError"),
            pochtaButton: pochta
              ? `${tSellerDynamic(`seller.operator.pochta.${pochta.action}`)}${
                  pochta.isTest ? tSeller("seller.operator.pochta.testSuffix") : ""
                }`
              : "",
            askPochta: tSeller(
              pochta?.action === "cancel"
                ? "seller.operator.pochta.askCancel"
                : "seller.operator.pochta.askSend",
            ),
          }}
        />

        <OrderAddressCard
          workspaceId={session.workspaceId}
          orderId={order.id}
          orderNumber={order.number}
          stage={order.stage}
          fulfillmentStatus={order.fulfillmentStatus}
          erased={isErasedPhone(order.customerPhone)}
          updatedAt={order.updatedAt}
          region={order.region}
          district={order.district}
          address={order.address}
          comment={order.comment}
          hasOpenPochtaShipment={isOpenPochtaShipmentState(
            order.pochtaShipment?.state,
          )}
          openPochtaShipmentHint={tSeller(
            "seller.orders.openShipmentAddressHint",
          )}
          onSave={updateSellerOrderAddressAction}
          labels={{
            title: tSeller("seller.addressCard.title"),
            missingBadge: tSeller("seller.addressCard.missingBadge"),
            editButton: tSeller("seller.addressCard.editButton"),
            regionLabel: tSeller("seller.addressCard.regionLabel"),
            regionPlaceholder: tSeller("seller.addressCard.regionPlaceholder"),
            districtLabel: tSeller("seller.addressCard.districtLabel"),
            districtPlaceholder: tSeller("seller.addressCard.districtPlaceholder"),
            addressLabel: tSeller("seller.addressCard.addressLabel"),
            addressPlaceholder: tSeller("seller.addressCard.addressPlaceholder"),
            commentLabel: tSeller("seller.addressCard.commentLabel"),
            commentPlaceholder: tSeller("seller.addressCard.commentPlaceholder"),
            legacyValueHint: tSeller("seller.addressCard.legacyValueHint"),
            saveButton: tSeller("seller.addressCard.saveButton"),
            savingButton: tSeller("seller.addressCard.savingButton"),
            cancelButton: tSeller("seller.addressCard.cancelButton"),
            savedMessage: tSeller("seller.addressCard.savedMessage"),
            unchangedMessage: tSeller("seller.addressCard.unchangedMessage"),
            networkError: tSeller("seller.addressCard.networkError"),
          }}
        />

        {order.agentCall ? (
          <OrderAgentCard
            agentCall={order.agentCall}
            labels={{
              title: tSeller("seller.agentCard.title"),
              hint: tSeller("seller.agentCard.hint"),
              attemptLabel: tSeller("seller.agentCard.attemptLabel"),
              durationLabel: tSeller("seller.agentCard.durationLabel"),
              heardAddressLabel: tSeller("seller.agentCard.heardAddressLabel"),
              heardNoteLabel: tSeller("seller.agentCard.heardNoteLabel"),
              callbackTextLabel: tSeller("seller.agentCard.callbackTextLabel"),
              transcriptLabel: tSeller("seller.agentCard.transcriptLabel"),
              transcriptAgent: tSeller("seller.agentCard.transcriptAgent"),
              transcriptCustomer: tSeller("seller.agentCard.transcriptCustomer"),
            }}
          />
        ) : null}

        {order.pochtaShipment ? (
          <OrderPochtaCard
            shipment={order.pochtaShipment}
            lastSyncedFormatted={
              order.pochtaShipment.lastSyncedAt
                ? formatTashkentDateTime(order.pochtaShipment.lastSyncedAt)
                : null
            }
            labels={{
              title: tSeller("seller.connections.pochtaCard.title"),
              testBadge: tSeller("seller.connections.pochtaCard.testBadge"),
              externalRefLabel: tSeller(
                "seller.connections.pochtaCard.externalRefLabel",
              ),
              trackingLabel: tSeller(
                "seller.connections.pochtaCard.trackingLabel",
              ),
              stateLabel: tSeller("seller.connections.pochtaCard.stateLabel"),
              pochtaStatusLabel: tSeller(
                "seller.connections.pochtaCard.pochtaStatusLabel",
              ),
              lastSyncedLabel: tSeller(
                "seller.connections.pochtaCard.lastSyncedLabel",
              ),
              errorLabel: tSeller("seller.connections.pochtaCard.errorLabel"),
              openTrackingLink: tSeller(
                "seller.connections.pochtaCard.openTrackingLink",
              ),
            }}
          />
        ) : null}

          {order.payments.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {tSeller("seller.orderDetail.paymentsTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent>
                <ul className="space-y-2 text-sm">
                  {order.payments.map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5"
                    >
                      <div>
                        <span className="font-medium">
                          {tSellerDynamic(`seller.paymentProviders.${p.provider}`)}
                        </span>{" "}
                        <span className="text-xs text-slate-500">
                          ({tSellerDynamic(`seller.paymentStates.${p.state}`)})
                        </span>
                      </div>
                      <span className="font-medium">
                        {formatMoney(parseDbTiyin(p.amountTiyin))}
                      </span>
                    </li>
                  ))}
                </ul>
            </CardContent>
          </Card>
          ) : null}

        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {tSeller("seller.orderDetail.customerTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.phone")}
                </span>
                {order.customerPhone ? (
                  isErasedPhone(order.customerPhone) ? (
                    <span className="text-slate-500">
                      {tSeller("seller.orderDetail.erasedPhone")}
                    </span>
                  ) : (
                    <a
                      href={`tel:+${order.customerPhone}`}
                      className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      {displayPhone(order.customerPhone)}
                    </a>
                  )
                ) : (
                  <span>—</span>
                )}
              </div>
              {order.adSource && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">
                    {tSeller("seller.orderDetail.adSource")}
                  </span>
                  <span className="text-right break-all">{order.adSource}</span>
                </div>
              )}
              {order.cancelReason && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">
                    {tSeller("seller.orderDetail.cancelReasonLabel")}
                  </span>
                  <span className="font-medium text-right text-rose-700">
                    {getCancelReasonLabel(order.cancelReason) ?? order.cancelReason}
                  </span>
                </div>
              )}
              {order.customerHistory && (
                <div className="border-t border-slate-100 pt-2">
                  <div className="text-xs font-medium text-slate-500">
                    {tSeller("seller.orderDetail.customerHistoryTitle")}
                  </div>
                  {order.customerHistory.total === 0 ? (
                    <p className="mt-1 text-xs text-slate-600">
                      {tSeller("seller.orderDetail.historyEmpty")}
                    </p>
                  ) : (
                    <div className="mt-1.5 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        {order.customerHistory.returned >= 1 && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                            ⚠️ {tSeller("seller.orderDetail.historyReturnWarning")}
                          </span>
                        )}
                        <span className="font-semibold text-slate-900">
                          {tSeller("seller.orderDetail.historySummary", {
                            total: order.customerHistory.total,
                          })}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-3 text-slate-600">
                        {order.customerHistory.delivered > 0 && (
                          <span>
                            {tSeller("seller.orderDetail.historyDelivered", {
                              count: order.customerHistory.delivered,
                            })}
                          </span>
                        )}
                        {order.customerHistory.returned > 0 && (
                          <span className="font-medium text-amber-800">
                            {tSeller("seller.orderDetail.historyReturned", {
                              count: order.customerHistory.returned,
                            })}
                          </span>
                        )}
                        {order.customerHistory.cancelled > 0 && (
                          <span>
                            {tSeller("seller.orderDetail.historyCancelled", {
                              count: order.customerHistory.cancelled,
                            })}
                          </span>
                        )}
                      </div>
                      {order.customerHistory.open >= 1 && (
                        <p className="font-medium text-sky-800">
                          ⏳{" "}
                          {tSeller("seller.orderDetail.historyOpen", {
                            count: order.customerHistory.open,
                          })}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {tSeller("seller.orderDetail.amountTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.product")}
                </span>
                <span className="font-medium">{order.productTitle}</span>
              </div>
              {order.offerTitle && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">
                    {tSeller("seller.orderDetail.offer")}
                  </span>
                  <span>{order.offerTitle}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.quantity")}
                </span>
                <span>{order.quantity}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.unitPrice")}
                </span>
                <span>{formatMoney(parseDbTiyin(order.subtotalTiyin))}</span>
              </div>
              {parseDbTiyin(order.discountTiyin) > 0n ? (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">
                    {tSeller("seller.orderDetail.discount")}
                  </span>
                  <span>−{formatMoney(parseDbTiyin(order.discountTiyin))}</span>
                </div>
              ) : null}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.delivery")}
                </span>
                <span>
                  {parseDbTiyin(order.deliveryFeeTiyin) > 0n
                    ? formatMoney(parseDbTiyin(order.deliveryFeeTiyin))
                    : tSeller("seller.orderDetail.freeDelivery")}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-t border-slate-200 pt-2 font-semibold">
                <span>{tSeller("seller.orderDetail.total")}</span>
                <span>{formatMoney(parseDbTiyin(order.totalTiyin))}</span>
              </div>
              {order.paymentMethod && (
                <div className="flex justify-between gap-2 text-xs text-slate-600">
                  <span>{tSeller("seller.orderDetail.paymentMethod")}</span>
                  <span>
                    {tSellerDynamic(
                      `seller.paymentMethods.${order.paymentMethod}`,
                    )}
                  </span>
                </div>
              )}
            </CardContent>
          </Card>
        {(order.shippedAt || order.deliveredAt || order.returnedAt) && (
          <div className="flex flex-col gap-1 px-1 text-sm text-slate-600">
            {order.shippedAt && (
              <span>
                {tSeller("seller.orderDetail.shippedAt", {
                  date: formatTashkentDateTime(order.shippedAt),
                })}
              </span>
            )}
            {order.deliveredAt && (
              <span>
                {tSeller("seller.orderDetail.deliveredAt", {
                  date: formatTashkentDateTime(order.deliveredAt),
                })}
              </span>
            )}
            {order.returnedAt && (
              <span>
                {tSeller("seller.orderDetail.returnedAt", {
                  date: formatTashkentDateTime(order.returnedAt),
                })}
              </span>
            )}
          </div>
        )}

        </div>
        </div>
          <details className="rounded-xl border border-slate-200 bg-white px-4 py-3 lg:px-5">
            <summary className="flex min-h-8 cursor-pointer items-center text-sm font-medium text-slate-700">
              {tSeller("seller.orderDetail.timelineTitle")}
            </summary>
            <div className="mt-3">
              {order.events.length === 0 ? (
                <p className="text-sm text-slate-500">
                  {tSeller("seller.orderDetail.emptyTimeline")}
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {order.events.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5"
                    >
                      <span>{tSellerDynamic(`seller.events.${ev.type}`)}
                        {ev.type === "manual_refund" && (
                          <span className="block tabular-nums">
                            {formatMoney(parseDbTiyin(ev.fromValue))} → {formatMoney(parseDbTiyin(ev.toValue))}
                          </span>
                        )}</span>
                      <span className="text-xs text-slate-500">
                        {formatTashkentDateTime(ev.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
      </div>
    </SellerShell>
  );
}

export default function KabinetOrderDetailPage({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <OrderDetailContent params={params} />
    </Suspense>
  );
}
