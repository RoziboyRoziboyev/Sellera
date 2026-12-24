"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { StatusBadge, type BadgeTone } from "@/components/panel/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatPochtaShipmentError,
  formatPochtaStateLabel,
  formatPochtaStatusLabel,
  isOpenPochtaShipmentState,
  sanitizeTrackingUrl,
  type PochtaShipmentSummary,
} from "@/lib/integrations/oson-pochta-shipments";

export interface OrderPochtaCardLabels {
  title: string;
  testBadge: string;
  externalRefLabel: string;
  trackingLabel: string;
  stateLabel: string;
  pochtaStatusLabel: string;
  lastSyncedLabel: string;
  errorLabel: string;
  openTrackingLink: string;
  detachButton?: string;
  detachWarning?: string;
  detachConfirmButton?: string;
  detachCancelButton?: string;
  detachBusy?: string;
  detachDone?: string;
  networkError?: string;
}

function stateTone(state: string): BadgeTone {
  if (state === "delivered") return "emerald";
  if (state === "failed" || state === "returned") return "red";
  if (state === "creating" || state === "active") return "blue";
  return "neutral";
}

export interface OrderPochtaDetachInput {
  workspaceId: string;
  orderId: string;
  orderNumber: number;
}

export function OrderPochtaCard({
  shipment,
  lastSyncedFormatted,
  labels,
  detachInput,
  onDetach,
}: {
  shipment: PochtaShipmentSummary;
  lastSyncedFormatted: string | null;
  labels: OrderPochtaCardLabels;
  detachInput?: OrderPochtaDetachInput;
  onDetach?: (
    input: OrderPochtaDetachInput,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const safeTrackingUrl = sanitizeTrackingUrl(shipment.trackingUrl);
  const errorText = formatPochtaShipmentError(
    shipment.errorCode,
    shipment.externalRef,
  );
  const canDetach = Boolean(
    onDetach && detachInput && isOpenPochtaShipmentState(shipment.state),
  );

  async function handleDetach() {
    if (!onDetach || !detachInput) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await onDetach(detachInput);
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setConfirmOpen(false);
      setMsg({ ok: true, text: labels.detachDone ?? "Pochtadan ajratildi" });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError ?? "Tarmoq xatosi" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-4 bg-white">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-base">{labels.title}</CardTitle>
          {shipment.isTest ? (
            <StatusBadge label={labels.testBadge} tone="blue" />
          ) : null}
        </div>
        <StatusBadge
          label={formatPochtaStateLabel(shipment.state)}
          tone={stateTone(shipment.state)}
        />
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
            <span className="text-xs text-slate-500">
              {labels.externalRefLabel}
            </span>
            <span className="font-mono text-xs font-medium text-slate-900">
              {shipment.externalRef}
            </span>
          </div>
          <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
            <span className="text-xs text-slate-500">{labels.trackingLabel}</span>
            {shipment.tracking ? (
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-medium text-slate-900">
                  {shipment.tracking}
                </span>
                {safeTrackingUrl ? (
                  <a
                    href={safeTrackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-xs font-medium text-emerald-700 hover:underline"
                  >
                    {labels.openTrackingLink}
                    <ExternalLink className="size-3" />
                  </a>
                ) : null}
              </div>
            ) : (
              <span className="text-slate-500">—</span>
            )}
          </div>
          <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
            <span className="text-xs text-slate-500">
              {labels.pochtaStatusLabel}
            </span>
            <span className="font-medium text-slate-900">
              {formatPochtaStatusLabel(shipment.pochtaStatus)}
            </span>
          </div>
          <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
            <span className="text-xs text-slate-500">
              {labels.lastSyncedLabel}
            </span>
            <span className="text-slate-900">
              {lastSyncedFormatted ?? "—"}
            </span>
          </div>
        </div>

        {errorText ? (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <span className="font-semibold">{labels.errorLabel}: </span>
            {errorText}
          </div>
        ) : null}

        {canDetach ? (
          <div className="border-t border-slate-100 pt-3">
            {!confirmOpen ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setMsg(null);
                  setConfirmOpen(true);
                }}
              >
                {labels.detachButton}
              </Button>
            ) : (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-medium">{labels.detachWarning}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={handleDetach}
                  >
                    {busy ? labels.detachBusy : labels.detachConfirmButton}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmOpen(false)}
                  >
                    {labels.detachCancelButton}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {msg ? (
          <p className={`text-xs ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>
            {msg.text}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
