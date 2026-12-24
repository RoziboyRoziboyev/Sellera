"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Phone } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CancelReasonCode } from "@/lib/orders/cancel-reasons";
import type { OperatorAction } from "@/lib/orders/operator-actions";
import {
  applySellerOrderAction,
  saveSellerOrderFollowupAction,
  sellerPochtaAction,
} from "@/lib/seller/actions";

export interface OrderOperatorLabels {
  title: string;
  callButton: string;
  calledButton: string;
  confirm: string;
  cancel: string;
  ship: string;
  deliver: string;
  return: string;
  askConfirm: string;
  askShip: string;
  askDeliver: string;
  askReturn: string;
  askCancel: string;
  yes: string;
  no: string;
  saving: string;
  done: string;
  unchanged: string;
  payingHint: string;
  closedHint: string;
  noteLabel: string;
  notePlaceholder: string;
  callbackLabel: string;
  saveNote: string;
  networkError: string;
  pochtaButton: string;
  askPochta: string;
}

type Asking = Exclude<OperatorAction, "call"> | "pochta";

/** Kabinetdagi operator tugmalari: Telegram guruhidagi bilan bir xil amallar. */
export function OrderOperatorCard({
  orderId,
  orderNumber,
  stage,
  fulfillmentStatus,
  phone,
  note,
  callbackLocal,
  cancelReasons,
  pochta,
  labels,
}: {
  orderId: string;
  orderNumber: number;
  stage: string;
  fulfillmentStatus: string;
  /** Mijoz ma'lumoti o'chirilgan bo'lsa null */
  phone: string | null;
  note: string;
  callbackLocal: string;
  cancelReasons: { code: CancelReasonCode; label: string }[];
  /** Oson Pochta ulanmagan yoki amal mumkin bo'lmasa null */
  pochta: "send" | "cancel" | null;
  labels: OrderOperatorLabels;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [noteText, setNoteText] = useState(note);
  const [callback, setCallback] = useState(callbackLocal);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const isNew = fulfillmentStatus === "new";
  const paying = isNew && stage === "payment_started";
  const isOpen = isNew || fulfillmentStatus === "confirmed" || fulfillmentStatus === "shipped";

  async function run(
    task: () => Promise<{ ok: true; changed: boolean } | { ok: false; error: string }>,
  ) {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const res = await task();
      if (!res.ok) {
        setError(res.error);
      } else {
        setMessage(res.changed ? labels.done : labels.unchanged);
        router.refresh();
      }
    } catch {
      setError(labels.networkError);
    } finally {
      setPending(false);
      setAsking(null);
    }
  }

  const sendPochta = () =>
    run(() => sellerPochtaAction({ orderId, orderNumber, action: pochta ?? "send" }));

  const act = (action: OperatorAction, cancelReason?: CancelReasonCode) =>
    run(() => applySellerOrderAction({ orderId, orderNumber, action, cancelReason }));

  const ask = (action: Asking) => {
    setError(null);
    setMessage(null);
    setAsking(action);
  };

  const question: Record<Asking, string> = {
    confirm: labels.askConfirm,
    cancel: labels.askCancel,
    ship: labels.askShip,
    deliver: labels.askDeliver,
    return: labels.askReturn,
    pochta: labels.askPochta,
  };

  const button = (action: Asking, variant: "default" | "outline" = "default") => (
    <Button
      type="button"
      variant={variant}
      disabled={pending}
      className="min-h-10"
      onClick={() => ask(action)}
    >
      {action === "pochta" ? labels.pochtaButton : labels[action]}
    </Button>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{labels.title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {paying ? <p className="text-sm text-amber-800">{labels.payingHint}</p> : null}
        {isOpen ? (
          <div className="flex flex-wrap gap-2">
            {isNew && phone ? (
              <>
                <a
                  href={`tel:+${phone}`}
                  className={`${buttonVariants({ variant: "outline" })} min-h-10`}
                >
                  <Phone aria-hidden="true" className="size-4" />
                  {labels.callButton}
                </a>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-10"
                  disabled={pending}
                  onClick={() => act("call")}
                >
                  {labels.calledButton}
                </Button>
              </>
            ) : null}
            {isNew && !paying ? button("confirm") : null}
            {pochta ? button("pochta", pochta === "send" ? "default" : "outline") : null}
            {fulfillmentStatus === "confirmed" && stage === "placed"
              ? button("ship", pochta === "send" ? "outline" : "default")
              : null}
            {fulfillmentStatus === "shipped" ? (
              <>
                {button("deliver")}
                {button("return", "outline")}
              </>
            ) : (
              button("cancel", "outline")
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-600">{labels.closedHint}</p>
        )}

        {asking ? (
          <div
            role="group"
            aria-label={question[asking]}
            className="rounded-md border border-slate-300 bg-slate-50 p-3"
          >
            <p className="text-sm font-medium text-slate-900">{question[asking]}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {asking === "cancel" ? (
                cancelReasons.map((r) => (
                  <Button
                    key={r.code}
                    type="button"
                    variant="outline"
                    className="min-h-10"
                    disabled={pending}
                    onClick={() => act("cancel", r.code)}
                  >
                    {r.label}
                  </Button>
                ))
              ) : (
                <Button
                  type="button"
                  className="min-h-10"
                  disabled={pending}
                  onClick={() => (asking === "pochta" ? sendPochta() : act(asking))}
                >
                  {pending ? labels.saving : labels.yes}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                className="min-h-10"
                disabled={pending}
                onClick={() => setAsking(null)}
              >
                {labels.no}
              </Button>
            </div>
          </div>
        ) : null}

        <p aria-live="polite" className="text-sm font-medium empty:hidden">
          {error ? <span className="text-red-700">{error}</span> : null}
          {message ? <span className="text-emerald-700">{message}</span> : null}
        </p>

        {phone ? (
          <form
            className="space-y-3 border-t border-slate-100 pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() =>
                saveSellerOrderFollowupAction({
                  orderId,
                  orderNumber,
                  note: noteText,
                  callbackLocal: callback,
                }),
              );
            }}
          >
            <label className="block text-sm text-slate-700">
              {labels.noteLabel}
              <textarea
                value={noteText}
                maxLength={500}
                rows={2}
                placeholder={labels.notePlaceholder}
                onChange={(e) => setNoteText(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm"
              />
            </label>
            {isNew ? (
              <label className="block text-sm text-slate-700">
                {labels.callbackLabel}
                <input
                  type="datetime-local"
                  value={callback}
                  onChange={(e) => setCallback(e.target.value)}
                  className="mt-1 block h-10 w-full max-w-64 rounded-md border border-slate-300 bg-white px-3 text-base sm:text-sm"
                />
              </label>
            ) : null}
            <Button
              type="submit"
              variant="outline"
              className="min-h-10"
              disabled={pending || (noteText === note && callback === callbackLocal)}
            >
              {labels.saveNote}
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
