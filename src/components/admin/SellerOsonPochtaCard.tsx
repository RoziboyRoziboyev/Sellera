"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { setAdminOsonPochtaAutoDeliverAction } from "@/lib/admin/actions";

export interface SellerOsonPochtaCardLabels {
  title: string;
  adminTag: string;
  statusLabel: string;
  statusText: string;
  testModeLabel: string;
  testModeText: string;
  unitWeightLabel: string;
  unitWeightText: string;
  lastWebhookLabel: string;
  lastWebhookText: string;
  autoDeliverLabel: string;
  autoDeliverOn: string;
  autoDeliverOff: string;
  enableButton: string;
  disableButton: string;
  enableConfirm: string;
  disableConfirm: string;
  confirmYes: string;
  cancel: string;
  saving: string;
  savedOn: string;
  savedOff: string;
  networkError: string;
}

export function SellerOsonPochtaCard({
  workspaceId,
  sellerSlug,
  visibleState,
  initialAutoDeliver,
  labels,
}: {
  workspaceId: string;
  sellerSlug: string;
  visibleState: string;
  initialAutoDeliver: boolean;
  labels: SellerOsonPochtaCardLabels;
}) {
  const router = useRouter();
  const [autoDeliver, setAutoDeliver] = useState(initialAutoDeliver);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const canToggle =
    visibleState !== "not_connected" && visibleState !== "disabled";

  async function handleConfirm() {
    setBusy(true);
    setMsg(null);
    const nextValue = !autoDeliver;
    try {
      const res = await setAdminOsonPochtaAutoDeliverAction({
        workspaceId,
        sellerSlug,
        autoDeliver: nextValue,
      });
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setAutoDeliver(res.autoDeliver);
      setConfirmOpen(false);
      setMsg({
        ok: true,
        text: res.autoDeliver ? labels.savedOn : labels.savedOff,
      });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          {labels.title}
        </h2>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
          {labels.adminTag}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">{labels.statusLabel}</span>
          <span className="font-medium">{labels.statusText}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">{labels.testModeLabel}</span>
          <span className="font-medium">{labels.testModeText}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">{labels.unitWeightLabel}</span>
          <span className="font-mono text-xs">{labels.unitWeightText}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">{labels.lastWebhookLabel}</span>
          <span className="text-xs">{labels.lastWebhookText}</span>
        </div>
        <div className="flex justify-between gap-2 sm:col-span-2 sm:border-t sm:border-slate-100 sm:pt-2">
          <span className="text-slate-500">{labels.autoDeliverLabel}</span>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`font-medium ${autoDeliver ? "text-emerald-700" : "text-slate-700"}`}
            >
              {autoDeliver ? labels.autoDeliverOn : labels.autoDeliverOff}
            </span>
            {canToggle && !confirmOpen ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setMsg(null);
                  setConfirmOpen(true);
                }}
              >
                {autoDeliver ? labels.disableButton : labels.enableButton}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {confirmOpen ? (
        <div className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <p>{autoDeliver ? labels.disableConfirm : labels.enableConfirm}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={handleConfirm}
            >
              {busy ? labels.saving : labels.confirmYes}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            >
              {labels.cancel}
            </Button>
          </div>
        </div>
      ) : null}

      {msg ? (
        <p className={`mt-2 text-xs ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>
          {msg.text}
        </p>
      ) : null}
    </div>
  );
}
