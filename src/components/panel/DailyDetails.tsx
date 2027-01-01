"use client";

import { useState } from "react";
import { formatDayLabel, type DailyOrderPoint } from "@/lib/orders/daily-stats";

export function DailyDetails({ points, leadsLabel, placedLabel }: {
  points: DailyOrderPoint[];
  leadsLabel: string;
  placedLabel: string;
}) {
  const [day, setDay] = useState("");
  const point = points.find((p) => p.day === day) ?? points.at(-1);
  if (!point) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-3 py-2" data-testid="daily-details">
      <select
        aria-label={leadsLabel + " / " + placedLabel}
        value={point.day}
        onChange={(event) => setDay(event.target.value)}
        className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-base font-medium focus-visible:outline-2 focus-visible:outline-emerald-700"
      >
        {points.slice().reverse().map(({ day }) => (
          <option key={day} value={day}>{formatDayLabel(day)}.{day.slice(0, 4)}</option>
        ))}
      </select>
      <dl className="flex flex-wrap gap-4" aria-live="polite" aria-atomic="true">
        <div>
          <dt className="text-xs text-slate-600">{leadsLabel}</dt>
          <dd className="font-semibold tabular-nums">{point.leads}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-600">{placedLabel}</dt>
          <dd className="font-semibold text-emerald-800 tabular-nums">
            {point.placed}
            {point.leads > 0 && <span className="ml-2 text-xs">{Math.round(100 * point.placed / point.leads)}%</span>}
          </dd>
        </div>
      </dl>
    </div>
  );
}
