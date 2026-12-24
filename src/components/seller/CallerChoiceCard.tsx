"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { setSellerAgentChoiceAction } from "@/lib/seller/actions";

type Caller = "seller" | "agent";

export interface CallerChoiceLabels {
  title: string;
  hint: string;
  seller: string;
  sellerHint: string;
  agent: string;
  agentHint: string;
  saved: string;
  saving: string;
  contact: string;
  networkError: string;
}

/** Mijoz bilan sotuvchi gaplashadimi yoki AI agent. */
export function CallerChoiceCard({
  current,
  blockedText,
  lineText,
  contactUrl,
  labels,
}: {
  current: Caller;
  blockedText: string | null;
  lineText: string | null;
  contactUrl: string;
  labels: CallerChoiceLabels;
}) {
  const router = useRouter();
  const [value, setValue] = useState<Caller>(current);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function choose(next: Caller) {
    if (busy || next === value) return;
    const previous = value;
    setValue(next);
    setBusy(true);
    setMsg(null);
    try {
      const res = await setSellerAgentChoiceAction({ caller: next });
      if (!res.ok) setValue(previous);
      setMsg(res.ok ? { ok: true, text: labels.saved } : { ok: false, text: res.error });
      if (res.ok) router.refresh();
    } catch {
      setValue(previous);
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(false);
    }
  }

  const options: { id: Caller; title: string; hint: string; disabled: boolean }[] = [
    { id: "seller", title: labels.seller, hint: labels.sellerHint, disabled: false },
    { id: "agent", title: labels.agent, hint: labels.agentHint, disabled: blockedText !== null },
  ];

  return (
    <section
      data-testid="caller-choice-card"
      className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
    >
      <h2 className="text-base font-semibold text-slate-900">{labels.title}</h2>
      <p className="mt-1 text-sm text-slate-500">{labels.hint}</p>
      <fieldset className="mt-4 grid gap-3 sm:grid-cols-2" disabled={busy}>
        <legend className="sr-only">{labels.title}</legend>
        {options.map((option) => (
          <label
            key={option.id}
            className={`flex min-w-0 items-start gap-3 rounded-lg border p-3 ${
              value === option.id ? "border-emerald-500 bg-emerald-50" : "border-slate-200"
            } ${option.disabled ? "opacity-60" : "cursor-pointer"}`}
          >
            <input
              type="radio"
              name="caller-choice"
              checked={value === option.id}
              disabled={option.disabled}
              onChange={() => choose(option.id)}
              className="mt-1 h-4 w-4 shrink-0 accent-emerald-700"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900">{option.title}</span>
              <span className="mt-0.5 block text-sm text-slate-600">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {blockedText ? (
        <p className="mt-3 text-sm text-slate-700">
          {blockedText}{" "}
          <a href={contactUrl} target="_blank" rel="noreferrer" className="font-medium underline">
            {labels.contact}
          </a>
        </p>
      ) : null}
      {lineText ? <p className="mt-3 text-sm text-slate-600">{lineText}</p> : null}
      <p aria-live="polite" className={`mt-2 text-sm ${msg?.ok ? "text-emerald-700" : "text-rose-700"}`}>
        {busy ? labels.saving : (msg?.text ?? "")}
      </p>
    </section>
  );
}
