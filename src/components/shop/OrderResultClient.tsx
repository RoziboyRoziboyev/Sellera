"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { t } from "@/lib/i18n";
import {
  buildPixelMonetaryParams,
  type MetaPixelCurrency,
} from "@/lib/integrations/meta-currency";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import type { PaymentMethod } from "@/lib/orders/pricing";
import type { OrderStage, PaymentStatus } from "@/lib/orders/transitions";

interface OrderResultClientProps {
  slug: string;
  token: string;
  orderId: string;
  productId: string;
  shopName: string;
  productName: string;
  offerTitle: string;
  initialStage: OrderStage;
  initialPaymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod | null;
  initialPaidTiyin: string;
  initialTotalTiyin: string;
  orderNumber: number;
  addressText: string | null;
  metaCurrency: MetaPixelCurrency;
}

const POLL_INTERVAL_MS = 3000;
const POLL_MAX_MS = 60_000;

export function OrderResultClient({
  slug,
  token,
  orderId,
  productId,
  shopName,
  productName,
  offerTitle,
  initialStage,
  initialPaymentStatus,
  paymentMethod,
  initialPaidTiyin,
  initialTotalTiyin,
  orderNumber,
  addressText,
  metaCurrency,
}: OrderResultClientProps) {
  const [stage, setStage] = useState<OrderStage>(initialStage);
  const [paymentStatus, setPaymentStatus] =
    useState<PaymentStatus>(initialPaymentStatus);
  const [paidTiyin, setPaidTiyin] = useState<string>(initialPaidTiyin);
  const [totalTiyin, setTotalTiyin] = useState<string>(initialTotalTiyin);
  const [timedOut, setTimedOut] = useState(false);

  const isPendingStage =
    stage === "lead_captured" ||
    stage === "checkout_opened" ||
    stage === "payment_started";

  useEffect(() => {
    if (!isPendingStage || timedOut) return;

    const startedAt = Date.now();
    const statusUrl = `/api/v1/orders/${encodeURIComponent(token)}/status`;

    const intervalId = window.setInterval(async () => {
      if (Date.now() - startedAt >= POLL_MAX_MS) {
        setTimedOut(true);
        window.clearInterval(intervalId);
        return;
      }

      try {
        const res = await fetch(statusUrl, { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean;
          data?: {
            stage: OrderStage;
            paymentStatus: PaymentStatus;
            paidTiyin: string;
            totalTiyin: string;
          };
        } | null;

        if (!body?.ok || !body.data) return;

        setStage(body.data.stage);
        setPaymentStatus(body.data.paymentStatus);
        setPaidTiyin(body.data.paidTiyin);
        setTotalTiyin(body.data.totalTiyin);

        if (body.data.stage === "placed" || body.data.stage === "abandoned") {
          window.clearInterval(intervalId);
        }
      } catch {
        // Keyingi 3 soniyali urinishda qayta tekshiriladi
      }
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(intervalId);
  }, [isPendingStage, timedOut, token]);

  useEffect(() => {
    // COD (va predoplata qoldig'i) yetkazilganda ham "paid" bo'ladi, lekin u sotuvni server yuborgan.
    // Meta bir xil event_id'ni 48 soatgina birlashtiradi: kech ochilgan sahifa sotuvni ikkilantirardi.
    if (paymentStatus !== "paid" || paymentMethod !== "atmos_full") return;

    const storageKey = `sellera_px_purchase:${orderId}`;
    try {
      if (window.localStorage.getItem(storageKey)) return;
    } catch {
      // localStorage bloklangan bo'lsa ham davom etamiz
    }

    const monetaryParams = buildPixelMonetaryParams(
      parseDbTiyin(totalTiyin),
      metaCurrency,
    );

    const firePurchase = (): boolean => {
      const fbqFn = (
        window as unknown as { fbq?: (...args: unknown[]) => void }
      ).fbq;
      if (typeof fbqFn !== "function") return false;
      fbqFn(
        "track",
        "Purchase",
        {
          ...monetaryParams,
          content_ids: [productId],
          content_type: "product",
        },
        { eventID: `${orderId}:Purchase` },
      );
      try {
        window.localStorage.setItem(storageKey, "1");
      } catch {
        // E'tiborsiz
      }
      return true;
    };

    if (firePurchase()) return;

    const checkInterval = window.setInterval(() => {
      if (firePurchase()) {
        window.clearInterval(checkInterval);
      }
    }, 250);

    const stopTimeout = window.setTimeout(() => {
      window.clearInterval(checkInterval);
    }, 5000);

    return () => {
      window.clearInterval(checkInterval);
      window.clearTimeout(stopTimeout);
    };
  }, [metaCurrency, orderId, paymentMethod, paymentStatus, productId, totalTiyin]);

  const total = parseDbTiyin(totalTiyin);
  const paid = parseDbTiyin(paidTiyin);
  const codDue = total - paid;

  const isRetryState = stage === "abandoned" || (isPendingStage && timedOut);

  return (
    <div className="min-h-screen bg-slate-100">
      <div className="mx-auto min-h-screen max-w-[430px] bg-white shadow-sm">
        <header className="border-b border-slate-100 px-4 py-3 text-center">
          <span className="text-sm font-bold tracking-tight text-slate-900">
            {shopName}
          </span>
        </header>

        <main className="space-y-5 px-4 py-8">
          {stage === "placed" && (
            <Card className="rounded-2xl border-slate-200 bg-white p-6 text-center shadow-sm">
              <CheckCircle2
                className="mx-auto size-14 text-brand"
                aria-hidden="true"
              />
              <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-950">
                {t("result.thankYouTitle", { number: orderNumber })}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {paymentStatus === "paid"
                  ? t("result.paidSubtitle")
                  : paymentStatus === "partially_paid"
                    ? t("result.partialPaidSubtitle")
                    : t("result.codPlacedSubtitle")}
              </p>

              <div className="mt-6 space-y-2.5 rounded-xl bg-slate-50 p-4 text-left text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">
                    {t("result.orderNumberLabel")}
                  </span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    #{orderNumber}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">
                    {t("result.productLabel")}
                  </span>
                  <span className="text-right font-semibold text-slate-900">
                    {productName} ({offerTitle})
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">
                    {t("result.totalLabel")}
                  </span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {formatMoney(total)}
                  </span>
                </div>
                {paid > 0n && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">
                      {t("result.paidLabel")}
                    </span>
                    <span className="font-bold text-brand tabular-nums">
                      {formatMoney(paid)}
                    </span>
                  </div>
                )}
                {codDue > 0n && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">
                      {t("result.codDueLabel")}
                    </span>
                    <span className="font-bold text-slate-950 tabular-nums">
                      {formatMoney(codDue)}
                    </span>
                  </div>
                )}
                {addressText && (
                  <div className="flex justify-between gap-3 border-t border-slate-200/80 pt-2">
                    <span className="shrink-0 text-slate-500">
                      {t("result.addressLabel")}
                    </span>
                    <span className="text-right font-medium text-slate-800">
                      {addressText}
                    </span>
                  </div>
                )}
              </div>

              <div className="mt-6 text-left">
                <h2 className="text-base font-bold text-slate-950">{t("result.nextTitle")}</h2>
                <ol className="mt-3 space-y-3">
                  {[
                    t("result.nextCall"),
                    t("result.nextDelivery"),
                    t(codDue > 0n ? "result.nextPay" : "result.nextReceive"),
                  ].map((step, i) => (
                    <li key={step} className="flex items-start gap-3 text-sm text-slate-700">
                      <span
                        aria-hidden="true"
                        className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-100 text-xs font-bold text-brand-strong"
                      >
                        {i + 1}
                      </span>
                      <span className="pt-0.5">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <Link
                href={`/shop/${encodeURIComponent(slug)}`}
                className="mt-6 inline-flex min-h-11 items-center justify-center text-sm font-medium text-slate-600 underline underline-offset-2 hover:text-slate-800"
              >
                {t("result.backToShop")}
              </Link>
            </Card>
          )}

          {isPendingStage && !timedOut && (
            <Card className="rounded-2xl border-slate-200 bg-white p-6 text-center shadow-sm">
              <Clock
                className="mx-auto size-12 animate-pulse text-amber-500"
                aria-hidden="true"
              />
              <h1 className="mt-4 text-xl font-extrabold text-slate-950">
                {t("result.waitingTitle")}
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                {t("result.waitingSubtitle", { number: orderNumber })}
              </p>
            </Card>
          )}

          {isRetryState && (
            <Card className="rounded-2xl border-slate-200 bg-white p-6 text-center shadow-sm">
              <AlertCircle
                className="mx-auto size-12 text-urgent"
                aria-hidden="true"
              />
              <h1 className="mt-4 text-xl font-extrabold text-slate-950">
                {t("result.retryTitle")}
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                {t("result.retrySubtitle", { number: orderNumber })}
              </p>
              <Link
                href={`/shop/${encodeURIComponent(slug)}/checkout?t=${encodeURIComponent(token)}`}
                className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl bg-brand px-5 text-sm font-bold text-white transition hover:bg-brand-strong"
              >
                {t("result.retryButton")}
              </Link>
            </Card>
          )}
        </main>
      </div>
    </div>
  );
}
