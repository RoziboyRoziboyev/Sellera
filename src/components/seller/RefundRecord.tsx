"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format, fromSoum } from "@/lib/money";
import { recordRefund } from "@/lib/seller/refund-action";

export function RefundRecord({ id, number, revision, max, labels }: {
  id: string; number: number; revision: number; max: bigint;
  labels: Record<"edit" | "total" | "save" | "error" | "note" | "confirm", string>;
}) {
  const [value, setValue] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const sum = /^\d{1,16}$/.test(value) ? fromSoum(value) : null;
  const valid = sum !== null && sum <= max;
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-semibold underline">{labels.edit}</summary>
      <p className="mt-2">{labels.note}</p>
      <label className="mt-3 block">{labels.total}
        <input inputMode="numeric" maxLength={16} value={value} disabled={pending}
          aria-invalid={!!value && !valid}
          onChange={(e) => {
            setValue(e.target.value);
            setConfirmed(false);
            setFailed(false);
          }}
          className="mt-1 block min-h-11 w-full rounded-lg border bg-white px-3 text-base text-slate-950" />
      </label>
      {valid && <label className="my-3 flex items-center gap-2">
        <input type="checkbox" checked={confirmed} disabled={pending}
          onChange={(e) => setConfirmed(e.target.checked)} />
        {labels.confirm} {format(sum)}
      </label>}
      <button type="button" disabled={!valid || !confirmed || pending}
        className="mt-2 min-h-11 rounded-lg bg-emerald-800 px-4 text-white disabled:opacity-50"
        onClick={() => start(async () => {
          try {
            const ok = await recordRefund({ id, number, revision, amount: value });
            setFailed(!ok);
            if (ok) router.refresh();
          } catch {
            setFailed(true);
          }
          setConfirmed(false);
        })}>{labels.save}</button>
      {(failed || (value && !valid)) && <p role="alert">{labels.error}</p>}
    </details>
  );
}
