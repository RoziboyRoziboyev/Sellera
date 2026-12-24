"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { setSignupEnabledAction } from "@/lib/admin/actions";

export function SignupToggleCard({
  enabled,
  labels,
}: {
  enabled: boolean;
  labels: {
    title: string;
    statusText: string;
    statsText: string;
    open: string;
    close: string;
    networkError: string;
  };
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5 text-sm text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">{labels.title}</h2>
          <p className={enabled ? "font-medium text-emerald-700" : "font-medium"}>
            {labels.statusText}
          </p>
          <p>{labels.statsText}</p>
        </div>
        <Button
          type="button"
          variant={enabled ? "outline" : "default"}
          disabled={pending}
          onClick={() => {
            setError(null);
            startTransition(async () => {
              try {
                const res = await setSignupEnabledAction({ enabled: !enabled });
                if (!res.ok) setError(res.error);
                else router.refresh();
              } catch {
                setError(labels.networkError);
              }
            });
          }}
        >
          {enabled ? labels.close : labels.open}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </section>
  );
}
