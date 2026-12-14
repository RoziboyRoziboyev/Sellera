"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { applyOrderFulfillmentAction } from "@/lib/admin/actions";
import type { AdminFulfillmentActionType } from "@/lib/admin/mutations";

export interface OrderFulfillmentLabels {
  title: string;
  shipButton: string;
  deliverButton: string;
  returnButton: string;
  deliverWarning: string;
  confirmShipTitle: string;
  confirmShipBody: string;
  confirmDeliverTitle: string;
  confirmDeliverBody: string;
  confirmReturnTitle: string;
  confirmReturnBody: string;
  confirmYes: string;
  confirmCancel: string;
  saving: string;
  doneMessage: string;
}

interface OrderFulfillmentActionsProps {
  workspaceId: string;
  orderId: string;
  orderNumber: number;
  stage: string;
  fulfillmentStatus: string;
  labels: OrderFulfillmentLabels;
}

export function OrderFulfillmentActions({
  workspaceId,
  orderId,
  orderNumber,
  stage,
  fulfillmentStatus,
  labels,
}: OrderFulfillmentActionsProps) {
  const router = useRouter();
  const [confirmAction, setConfirmAction] =
    useState<AdminFulfillmentActionType | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (stage !== "placed") return null;
  if (fulfillmentStatus !== "confirmed" && fulfillmentStatus !== "shipped") {
    return null;
  }

  async function handleConfirm() {
    if (!confirmAction) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const res = await applyOrderFulfillmentAction({
        workspaceId,
        orderId,
        orderNumber,
        action: confirmAction,
      });
      if (!res.ok) {
        setError(res.error);
        setConfirmAction(null);
        return;
      }
      setConfirmAction(null);
      setMessage(labels.doneMessage);
      router.refresh();
    } catch {
      setError("Tarmoq xatosi, qayta urinib ko'ring");
      setConfirmAction(null);
    } finally {
      setPending(false);
    }
  }

  const dialogTitle =
    confirmAction === "ship"
      ? labels.confirmShipTitle
      : confirmAction === "deliver"
        ? labels.confirmDeliverTitle
        : labels.confirmReturnTitle;

  const dialogBody =
    confirmAction === "ship"
      ? labels.confirmShipBody
      : confirmAction === "deliver"
        ? labels.confirmDeliverBody
        : labels.confirmReturnBody;

  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4">
      <div className="text-sm font-semibold text-slate-900">{labels.title}</div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        {fulfillmentStatus === "confirmed" ? (
          <Button
            type="button"
            disabled={pending}
            onClick={() => {
              setError(null);
              setMessage(null);
              setConfirmAction("ship");
            }}
          >
            {labels.shipButton}
          </Button>
        ) : null}

        {fulfillmentStatus === "shipped" ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setMessage(null);
                  setConfirmAction("deliver");
                }}
              >
                {labels.deliverButton}
              </Button>
              <span className="text-xs text-amber-700">
                {labels.deliverWarning}
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setError(null);
                setMessage(null);
                setConfirmAction("return");
              }}
            >
              {labels.returnButton}
            </Button>
          </>
        ) : null}
      </div>

      {error ? (
        <p className="mt-2 text-xs font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="mt-2 text-xs font-medium text-emerald-700">{message}</p>
      ) : null}

      {confirmAction ? (
        <div
          role="dialog"
          aria-modal="true"
          className="mt-3 rounded-md border border-slate-300 bg-slate-50 p-3"
        >
          <div className="text-sm font-semibold text-slate-900">
            {dialogTitle}
          </div>
          <p className="mt-1 text-xs text-slate-700">{dialogBody}</p>
          <div className="mt-3 flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={handleConfirm}
            >
              {pending ? labels.saving : labels.confirmYes}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirmAction(null)}
            >
              {labels.confirmCancel}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
