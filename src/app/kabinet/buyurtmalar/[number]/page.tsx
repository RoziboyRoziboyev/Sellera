import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft, Phone } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  FULFILLMENT_TONE,
  PAYMENT_TONE,
  STAGE_TONE,
  StatusBadge,
} from "@/components/panel/StatusBadge";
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
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getOrderPochtaContext, getSellerOrderDetail } from "@/lib/seller/queries";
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
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                {tSeller("seller.orderDetail.title", { number: order.number })}
              </h1>
              <p className="text-xs text-slate-500">
                {tSeller("seller.orderDetail.createdAt", {
                  date: formatTashkentDateTime(order.createdAt),
                })}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-medium">
              <StatusBadge
                label={tSellerDynamic(`seller.stages.${order.stage}`)}
                tone={STAGE_TONE[order.stage]}
              />
              <StatusBadge
                label={tSellerDynamic(`seller.paymentStatuses.${order.paymentStatus}`)}
                tone={PAYMENT_TONE[order.paymentStatus]}
              />
              <StatusBadge
                label={tSellerDynamic(`seller.fulfillmentStatuses.${order.fulfillmentStatus}`)}
                tone={FULFILLMENT_TONE[order.fulfillmentStatus]}
              />
            </div>
          </div>
        </div>

        <OrderOperatorCard
          orderId={order.id}
          orderNumber={order.number}
          stage={order.stage}
          fulfillmentStatus={order.fulfillmentStatus}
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
            title: tSeller("seller.operator.title"),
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
            askDeliver: tSeller("seller.operator.askDeliver"),
            askReturn: tSeller("seller.operator.askReturn"),
            askCancel: tSeller("seller.operator.askCancel"),
            yes: tSeller("seller.operator.yes"),
            no: tSeller("seller.operator.no"),
            saving: tSeller("seller.operator.saving"),
            done: tSeller("seller.operator.done"),
            unchanged: tSeller("seller.operator.unchanged"),
            payingHint: tSeller("seller.operator.payingHint"),
            closedHint: tSeller("seller.operator.closedHint"),
            noteLabel: tSeller("seller.operator.noteLabel"),
            notePlaceholder: tSeller("seller.operator.notePlaceholder"),
            callbackLabel: tSeller("seller.operator.callbackLabel"),
            saveNote: tSeller("seller.operator.saveNote"),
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

        {session.telegramConnected ? (
          <p className="text-xs text-slate-600">
            {tSeller("seller.orderDetail.telegramNote")}
          </p>
        ) : null}

        {(order.shippedAt || order.deliveredAt || order.returnedAt) && (
          <div className="flex flex-wrap gap-4 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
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

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {tSeller("seller.orderDetail.customerTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.name")}
                </span>
                <span className="font-medium">{order.customerName}</span>
              </div>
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
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.discount")}
                </span>
                <span>{formatMoney(parseDbTiyin(order.discountTiyin))}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  {tSeller("seller.orderDetail.delivery")}
                </span>
                <span>{formatMoney(parseDbTiyin(order.deliveryFeeTiyin))}</span>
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
        </div>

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

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {tSeller("seller.orderDetail.timelineTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent>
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
                      <span>{tSellerDynamic(`seller.events.${ev.type}`)}</span>
                      <span className="text-xs text-slate-500">
                        {formatTashkentDateTime(ev.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {tSeller("seller.orderDetail.paymentsTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {order.payments.length === 0 ? (
                <p className="text-sm text-slate-500">
                  {tSeller("seller.orderDetail.emptyPayments")}
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {order.payments.map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5"
                    >
                      <div>
                        <span className="font-medium uppercase">
                          {p.provider}
                        </span>{" "}
                        <span className="text-xs text-slate-500">
                          ({p.state})
                        </span>
                      </div>
                      <span className="font-medium">
                        {formatMoney(parseDbTiyin(p.amountTiyin))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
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
