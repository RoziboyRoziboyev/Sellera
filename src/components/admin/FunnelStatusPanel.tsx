"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { changeFunnelStatusAction } from "@/lib/admin/actions";
import type { FunnelActivationReadiness, FunnelStatus } from "@/lib/admin/validation";

export interface FunnelStatusLabels {
  title: string;
  currentStatus: string;
  readinessOk: string;
  readinessBlocked: string;
  activateButton: string;
  pauseButton: string;
  archiveButton: string;
  draftButton: string;
  saving: string;
  changedMessage: string;
  connectOnSellerLink: string;
  statusNames: Record<FunnelStatus, string>;
}

export function FunnelStatusPanel({
  workspaceId,
  funnelId,
  sellerSlug,
  initialStatus,
  initialUpdatedAt,
  readiness,
  labels,
}: {
  workspaceId: string;
  funnelId: string;
  sellerSlug: string;
  initialStatus: FunnelStatus;
  initialUpdatedAt: string;
  readiness: FunnelActivationReadiness;
  labels: FunnelStatusLabels;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [statusState, setStatusState] = useState<{
    base: string;
    status: FunnelStatus;
    updatedAt: string;
    warnings: string[];
  } | null>(null);
  const synced = statusState && statusState.base === initialUpdatedAt ? statusState : null;
  const status = synced ? synced.status : initialStatus;
  const expectedUpdatedAt = synced ? synced.updatedAt : initialUpdatedAt;
  const warnings = synced ? synced.warnings : readiness.warnings;
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function handleChange(nextStatus: FunnelStatus) {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await changeFunnelStatusAction({
        workspaceId,
        funnelId,
        expectedUpdatedAt,
        nextStatus,
        sellerSlug,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setStatusState({
        base: initialUpdatedAt,
        status: res.status,
        updatedAt: res.updatedAt,
        warnings: res.warnings,
      });
      setMessage(labels.changedMessage);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{labels.title}</h2>
          <p className="text-xs text-slate-500">
            {labels.currentStatus}:{" "}
            <strong className="text-slate-900">{labels.statusNames[status]}</strong>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {status !== "active" ? (
            <Button
              type="button"
              size="sm"
              disabled={isPending || !readiness.ok}
              onClick={() => handleChange("active")}
            >
              {isPending ? labels.saving : labels.activateButton}
            </Button>
          ) : null}
          {status === "active" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => handleChange("paused")}
            >
              {labels.pauseButton}
            </Button>
          ) : null}
          {status !== "draft" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => handleChange("draft")}
            >
              {labels.draftButton}
            </Button>
          ) : null}
          {status !== "archived" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => handleChange("archived")}
            >
              {labels.archiveButton}
            </Button>
          ) : null}
        </div>
      </div>

      {!readiness.ok ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="font-semibold">{labels.readinessBlocked}</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {readiness.errors.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
          <ul className="list-disc space-y-0.5 pl-4">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <div>
            <Link
              href={`/admin/sellers/${encodeURIComponent(sellerSlug)}`}
              className="font-semibold text-emerald-700 underline hover:text-emerald-800"
            >
              {labels.connectOnSellerLink} →
            </Link>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {error}
        </div>
      ) : null}

      {message ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {message}
        </div>
      ) : null}
    </div>
  );
}
