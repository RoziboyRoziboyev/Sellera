"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setSellerBlockedAction, setSellerPlanAction } from "@/lib/admin/actions";

export interface SellerPlanCardLabels {
  title: string;
  statusText: string;
  ownerText: string | null;
  usageText: string;
  overLimitText: string | null;
  planLabel: string;
  unlimited: string;
  lastDayLabel: string;
  add30: string;
  save: string;
  saving: string;
  saved: string;
  block: string;
  unblock: string;
  blockConfirm: string;
  confirmYes: string;
  cancel: string;
  networkError: string;
}

function addDays(day: string, days: number): string {
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function SellerPlanCard({
  workspaceId,
  sellerSlug,
  initialPlan,
  initialLastDay,
  today,
  blocked,
  plans,
  labels,
}: {
  workspaceId: string;
  sellerSlug: string;
  initialPlan: string | null;
  initialLastDay: string | null;
  today: string;
  blocked: boolean;
  plans: { value: string; label: string }[];
  labels: SellerPlanCardLabels;
}) {
  const router = useRouter();
  const [plan, setPlan] = useState(initialPlan ?? "");
  const [lastDay, setLastDay] = useState(initialLastDay ?? "");
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setMsg(null);
    startTransition(async () => {
      try {
        const res = await action();
        setMsg(res.ok ? { ok: true, text: labels.saved } : { ok: false, text: res.error });
        if (res.ok) {
          setConfirmBlock(false);
          router.refresh();
        }
      } catch {
        setMsg({ ok: false, text: labels.networkError });
      }
    });
  }

  const setBlocked = (value: boolean) =>
    run(() => setSellerBlockedAction({ workspaceId, sellerSlug, blocked: value }));

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-base font-semibold text-slate-900">{labels.title}</h2>
      <div className="mt-2 space-y-0.5 text-sm text-slate-700">
        <p className={blocked ? "font-semibold text-red-700" : "font-medium"}>
          {labels.statusText}
        </p>
        <p>{labels.usageText}</p>
        {labels.ownerText ? <p>{labels.ownerText}</p> : null}
        {labels.overLimitText ? (
          <p className="font-medium text-amber-800">{labels.overLimitText}</p>
        ) : null}
      </div>

      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(() =>
            setSellerPlanAction({
              workspaceId,
              sellerSlug,
              plan: plan || null,
              lastDay: plan ? lastDay || null : null,
            }),
          );
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="seller-plan">{labels.planLabel}</Label>
          <select
            id="seller-plan"
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
          >
            <option value="">{labels.unlimited}</option>
            {plans.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        {plan ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="seller-last-day">{labels.lastDayLabel}</Label>
              <Input
                id="seller-last-day"
                type="date"
                required
                value={lastDay}
                onChange={(e) => setLastDay(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                // Muddati o'tgan bo'lsa bugundan, aks holda qolgan kunlar ustiga qo'shiladi
                setLastDay(addDays(lastDay && lastDay > today ? lastDay : today, 30))
              }
            >
              {labels.add30}
            </Button>
          </>
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? labels.saving : labels.save}
        </Button>
      </form>

      <div className="mt-4 border-t border-slate-100 pt-4">
        {blocked ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => setBlocked(false)}
          >
            {labels.unblock}
          </Button>
        ) : confirmBlock ? (
          <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <p>{labels.blockConfirm}</p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={() => setBlocked(true)}
              >
                {labels.confirmYes}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setConfirmBlock(false)}
              >
                {labels.cancel}
              </Button>
            </div>
          </div>
        ) : (
          <Button type="button" variant="outline" onClick={() => setConfirmBlock(true)}>
            {labels.block}
          </Button>
        )}
      </div>

      {msg ? (
        <p
          role="status"
          className={`mt-3 text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}
        >
          {msg.text}
        </p>
      ) : null}
    </section>
  );
}
