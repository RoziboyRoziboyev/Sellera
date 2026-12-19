"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  executeCustomerEraseAction,
  previewCustomerEraseAction,
} from "@/lib/admin/actions";
import { ERASE_CONFIRM_WORD } from "@/lib/ops/hygiene-limits";
import { normalize as normalizePhone } from "@/lib/phone";

export interface PrivacyEraseFormLabels {
  warning: string;
  phoneLabel: string;
  phonePlaceholder: string;
  previewButton: string;
  previewingButton: string;
  invalidPhone: string;
  notFound: string;
  previewSummary: string;
  blockedMessage: string;
  confirmLabel: string;
  confirmPlaceholder: string;
  confirmMismatch: string;
  executeButton: string;
  executingButton: string;
  doneSummary: string;
  resetButton: string;
}

function interpolate(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

type PreviewState = {
  blocked: boolean;
  openOrders: number;
  orders: number;
  customers: number;
  workspaces: number;
};

export function PrivacyEraseForm({
  labels,
}: {
  labels: PrivacyEraseFormLabels;
}) {
  const [phone, setPhone] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [done, setDone] = useState<{
    orders: number;
    workspaces: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleReset() {
    setPhone("");
    setConfirmText("");
    setPreview(null);
    setDone(null);
    setError(null);
  }

  function handlePreview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    setPreview(null);
    setConfirmText("");

    const norm = normalizePhone(phone);
    if (!norm.ok) {
      setError(labels.invalidPhone);
      return;
    }

    startTransition(async () => {
      const res = await previewCustomerEraseAction({ phone: norm.phone });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPreview({
        blocked: res.blocked,
        openOrders: res.openOrders,
        orders: res.orders,
        customers: res.customers,
        workspaces: res.workspaces,
      });
    });
  }

  function handleExecute(e: React.FormEvent) {
    e.preventDefault();
    if (!preview || preview.blocked) return;
    setError(null);

    const norm = normalizePhone(phone);
    if (!norm.ok) {
      setError(labels.invalidPhone);
      return;
    }

    if (confirmText.trim() !== ERASE_CONFIRM_WORD) {
      setError(labels.confirmMismatch);
      return;
    }

    startTransition(async () => {
      const res = await executeCustomerEraseAction({
        phone: norm.phone,
        confirmationText: confirmText,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.blocked) {
        setPreview({
          blocked: true,
          openOrders: res.openOrders,
          orders: res.orders,
          customers: res.customers,
          workspaces: res.workspaces,
        });
        return;
      }
      setDone({ orders: res.orders, workspaces: res.workspaces });
      setPreview(null);
      setPhone("");
      setConfirmText("");
    });
  }

  const hasMatches =
    preview !== null && (preview.orders > 0 || preview.customers > 0);

  return (
    <Card className="bg-white">
      <CardHeader>
        <CardTitle className="text-base">{labels.phoneLabel}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-900">
          ⚠️ {labels.warning}
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
          >
            {error}
          </div>
        ) : null}

        {done ? (
          <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm text-emerald-900">
            <p className="font-medium">
              {interpolate(labels.doneSummary, {
                orders: done.orders,
                workspaces: done.workspaces,
              })}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={handleReset}>
              {labels.resetButton}
            </Button>
          </div>
        ) : (
          <form onSubmit={handlePreview} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label
                htmlFor="privacy-phone"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                {labels.phoneLabel}
              </label>
              <input
                id="privacy-phone"
                type="tel"
                autoComplete="off"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setPreview(null);
                  setConfirmText("");
                  setError(null);
                }}
                placeholder={labels.phonePlaceholder}
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-mono focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <Button type="submit" disabled={isPending} className="h-9">
              {isPending ? labels.previewingButton : labels.previewButton}
            </Button>
          </form>
        )}

        {preview && !done ? (
          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            {preview.blocked ? (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {interpolate(labels.blockedMessage, {
                  count: preview.openOrders,
                })}
              </p>
            ) : !hasMatches ? (
              <p className="text-sm text-slate-600">{labels.notFound}</p>
            ) : (
              <>
                <p className="text-sm font-medium text-slate-900">
                  {interpolate(labels.previewSummary, {
                    orders: preview.orders,
                    workspaces: preview.workspaces,
                    customers: preview.customers,
                  })}
                </p>

                <form onSubmit={handleExecute} className="space-y-3">
                  <div>
                    <label
                      htmlFor="privacy-confirm"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      {labels.confirmLabel}
                    </label>
                    <input
                      id="privacy-confirm"
                      type="text"
                      autoComplete="off"
                      value={confirmText}
                      onChange={(e) => {
                        setConfirmText(e.target.value);
                        setError(null);
                      }}
                      placeholder={labels.confirmPlaceholder}
                      className="h-9 w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 text-sm font-mono focus:border-red-600 focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="submit"
                      variant="destructive"
                      disabled={isPending}
                      className="h-9"
                    >
                      {isPending
                        ? labels.executingButton
                        : labels.executeButton}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleReset}
                      className="h-9"
                    >
                      {labels.resetButton}
                    </Button>
                  </div>
                </form>
              </>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
