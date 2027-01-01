"use client";

import { useState } from "react";
import { calculateCosts, readCost } from "@/lib/analytics/costs";
import { format } from "@/lib/money";
import type { AdReportCounts } from "@/lib/analytics/ad-report";

type Labels = Record<"title" | "hint" | "scope" | "spend" | "goods" | "shipping" |
  "lead" | "confirmation" | "delivery" | "roas" | "balance" | "invalid" | "clear", string>;

export function AdCosts({ rows, labels }: {
  rows: (AdReportCounts & { key: string; name: string })[];
  labels: Labels;
}) {
  const [scope, setScope] = useState("total");
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const row = rows.find((item) => item.key === scope) ?? rows[0];
  const values = drafts[row.key] ?? {};
  const cost = (field: string) => readCost(values[field] ?? "");
  const result = calculateCosts(row, cost("spend"), cost("goods"), cost("shipping"));
  const ratio = result.roasHundredths;
  const money = (amount: bigint | null) => amount === null ? "—" : format(amount);
  const control = "mt-1 block w-full min-w-0 rounded-lg border bg-white p-2 text-base";
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold">{labels.title}</summary>
      <p className="my-3 text-slate-600">{labels.hint}</p>
      <label>{labels.scope}
        <select className={control} value={row.key} onChange={(e) => setScope(e.target.value)}>
          {rows.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
        </select>
      </label>
      <div className="my-4 grid gap-3 sm:grid-cols-3">
        {(["spend", "goods", "shipping"] as const).map((key) => {
          const value = values[key] ?? "";
          const invalid = !!value && cost(key) === null;
          return <label key={key} className="min-w-0">{labels[key]}
            <input className={control} inputMode="numeric" value={value} maxLength={24}
              aria-invalid={invalid}
              onChange={(e) => setDrafts({ ...drafts, [row.key]: { ...values, [key]: e.target.value } })} />
            {invalid && <span className="text-red-700">{labels.invalid}</span>}
          </label>;
        })}
      </div>
      <dl aria-live="polite" className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-3">
        {(["lead", "confirmation", "delivery", "roas", "balance"] as const).map((key) =>
          <div key={key}>
            <dt className="text-slate-600">{labels[key]}</dt>
            <dd className="font-semibold tabular-nums break-words">{key === "roas"
              ? ratio === null ? "—" : String(ratio / 100n) + "," + String(ratio % 100n).padStart(2, "0") + "×"
              : money(result[key])}</dd>
          </div>)}
      </dl>
      <button type="button" className="mt-3 font-medium text-blue-700"
        onClick={() => setDrafts({ ...drafts, [row.key]: {} })}>{labels.clear}</button>
    </details>
  );
}
