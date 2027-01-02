"use client";

import { cn } from "cn";
import { Fragment, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Phone } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import type { CancelReasonCode } from "@/lib/orders/cancel-reasons";
import type { OperatorAction } from "@/lib/orders/operator-actions";
import {
  applySellerOrderAction,
  saveSellerOrderFollowupAction,
  sellerPochtaAction,
} from "@/lib/seller/actions";

export interface OrderOperatorLabels {
  title: string;
  /** Bosqichga mos bitta gap, bo'sh bo'lishi mumkin */
  hint: string;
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
  noteLabel: string;
  notePlaceholder: string;
  callbackLabel: string;
  saveNote: string;
  savedByOther: string;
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
  statusVersion,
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
  /** Shu ekrandagi buyurtma versiyasi: amal faqat shunga qo'llanadi */
  statusVersion: number;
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
  const [shown, setShown] = useState({ note, callbackLocal });
  // Sahifa yangilandi: operator tegmagan maydon yangi qiymatni oladi, yozib turgani saqlanadi.
  // Aks holda keyingi saqlash boshqa xodim qo'ygan vaqt ustidan eskisini yozadi.
  if (shown.note !== note || shown.callbackLocal !== callbackLocal) {
    setShown({ note, callbackLocal });
    if (noteText === shown.note) setNoteText(note);
    if (callback === shown.callbackLocal) setCallback(callbackLocal);
  }
  const [submitting, setSubmitting] = useState(false);
  // Yangi holat ekranga chiqquncha band turadi: aks holda "Saqlandi" yonida eski tugmalar qoladi
  const [refreshing, startRefresh] = useTransition();
  const pending = submitting || refreshing;
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [staleNote, setStaleNote] = useState<{ note: string; callbackLocal: string } | null>(null);

  const isNew = fulfillmentStatus === "new";
  const paying = isNew && stage === "payment_started";
  const isOpen = isNew || fulfillmentStatus === "confirmed" || fulfillmentStatus === "shipped";

  async function run(
    task: () => Promise<
      { ok: true; changed: boolean } | { ok: false; error: string; code: string }
    >,
  ) {
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await task();
      if (!res.ok) {
        setError(res.error);
        // Boshqa xodim o'zgartirgan: eski tugmalar o'rniga yangi holat chiqsin
        if (res.code === "CONFLICT") startRefresh(() => router.refresh());
      } else {
        setMessage(res.changed ? labels.done : labels.unchanged);
        startRefresh(() => router.refresh());
      }
    } catch {
      setError(labels.networkError);
    } finally {
      setSubmitting(false);
      setAsking(null);
    }
  }

  const sendPochta = () =>
    run(() => sellerPochtaAction({ orderId, orderNumber, action: pochta ?? "send" }));

  const act = (action: OperatorAction, cancelReason?: CancelReasonCode) =>
    run(() =>
      applySellerOrderAction({
        orderId,
        orderNumber,
        action,
        cancelReason,
        expectedVersion: statusVersion,
      }),
    );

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

  const button = (action: Asking, variant: "default" | "outline" | "ghost" = "default") => (
    <Button
      type="button"
      variant={variant}
      disabled={pending}
      className={variant === "default" ? "h-12 text-base sm:h-11" : "h-11"}
      onClick={() => ask(action)}
    >
      {action === "pochta" ? labels.pochtaButton : labels[action]}
    </Button>
  );

  // Bitta asosiy tugma: qolganlari undan pastda, sokinroq
  const primary: React.ReactNode[] = [];
  const secondary: React.ReactNode[] = [];
  if (isNew) {
    if (phone) {
      primary.push(
        <a key="call" href={`tel:+${phone}`} className={cn(buttonVariants(), "h-12 text-base sm:h-11")}>
          <Phone aria-hidden="true" className="size-5" />
          {labels.callButton}
        </a>,
      );
    }
    if (!paying) primary.push(<Fragment key="confirm">{button("confirm", phone ? "outline" : "default")}</Fragment>);
    if (phone) {
      secondary.push(
        <Button key="called" type="button" variant="ghost" className="h-11" disabled={pending} onClick={() => act("call")}>
          {labels.calledButton}
        </Button>,
      );
    }
  }
  if (pochta) {
    (pochta === "send" ? primary : secondary).push(
      <Fragment key="pochta">{button("pochta", pochta === "send" ? "default" : "ghost")}</Fragment>,
    );
  }
  if (fulfillmentStatus === "confirmed" && stage === "placed") {
    primary.push(<Fragment key="ship">{button("ship", pochta === "send" ? "outline" : "default")}</Fragment>);
  }
  if (fulfillmentStatus === "shipped") {
    primary.push(
      <Fragment key="deliver">{button("deliver")}</Fragment>,
      <Fragment key="return">{button("return", "outline")}</Fragment>,
    );
  } else if (isOpen) {
    secondary.push(<Fragment key="cancel">{button("cancel", "ghost")}</Fragment>);
  }

  return (
    <div className="space-y-4">
      <section className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 lg:p-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{labels.title}</h2>
          {labels.hint ? <p className="mt-1 text-sm text-slate-600">{labels.hint}</p> : null}
        </div>
        {isOpen ? (
          <div className="space-y-2">
            {primary.length > 0 ? <div className="grid gap-2 sm:grid-cols-2">{primary}</div> : null}
            {secondary.length > 0 ? <div className="flex flex-wrap gap-1">{secondary}</div> : null}
          </div>
        ) : null}

        {asking ? (
          <div
            role="group"
            aria-label={question[asking]}
            className="rounded-lg bg-slate-100 p-4"
          >
            <p className="text-sm font-medium text-slate-900">{question[asking]}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {asking === "cancel" ? (
                cancelReasons.map((r) => (
                  <Button
                    key={r.code}
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={pending}
                    onClick={() => act("cancel", r.code)}
                  >
                    {r.label}
                  </Button>
                ))
              ) : (
                <Button
                  type="button"
                  className="min-h-11"
                  disabled={pending}
                  onClick={() => (asking === "pochta" ? sendPochta() : act(asking))}
                >
                  {pending ? labels.saving : labels.yes}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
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
          {message ? (
            refreshing ? (
              <span className="text-slate-600">{labels.saving}</span>
            ) : (
              <span className="text-emerald-700">{message}</span>
            )
          ) : null}
        </p>
      </section>

        {phone ? (
          <form
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 lg:p-5"
            onSubmit={(e) => {
              e.preventDefault();
              setStaleNote(null);
              void run(async () => {
                const res = await saveSellerOrderFollowupAction({
                  orderId,
                  orderNumber,
                  note: noteText,
                  callbackLocal: callback,
                  previous: { note, callbackLocal },
                });
                if (!res.ok && res.code === "CONFLICT") setStaleNote({ note, callbackLocal });
                return res;
              });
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
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm"
              />
            </label>
            {staleNote && (staleNote.note !== note || staleNote.callbackLocal !== callbackLocal) ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm break-words text-amber-950">
                {labels.savedByOther}: {[note, callbackLocal.replace("T", " ")].filter(Boolean).join(" · ") || "—"}
              </p>
            ) : null}
            {isNew ? (
              <label className="block text-sm text-slate-700">
                {labels.callbackLabel}
                <input
                  type="datetime-local"
                  value={callback}
                  onChange={(e) => setCallback(e.target.value)}
                  className="mt-1 block h-11 w-full max-w-64 rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-sm"
                />
              </label>
            ) : null}
            <Button
              type="submit"
              variant="outline"
              className="h-11"
              disabled={pending || (noteText === note && callback === callbackLocal)}
            >
              {labels.saveNote}
            </Button>
          </form>
        ) : null}
    </div>
  );
}
