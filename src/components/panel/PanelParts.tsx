import { DailyDetails } from "./DailyDetails";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { formatDayLabel, type DailyOrderPoint } from "@/lib/orders/daily-stats";

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export function PeriodTabs({
  items,
}: {
  items: Array<{ key: string; href: string; label: string; active: boolean }>;
}) {
  return (
    <div className="inline-flex self-start rounded-lg bg-slate-200/70 p-1">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.active ? "true" : undefined}
          className={`rounded-md px-3 py-1.5 text-sm font-medium ${
            item.active
              ? "bg-white text-slate-900 shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}

export function StatGrid({
  items,
}: {
  items: Array<{ label: string; value: string; icon: LucideIcon; hint?: string }>;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      {items.map(({ label, value, icon: Icon, hint }) => (
        <div
          key={label}
          className="rounded-xl border border-slate-200 bg-white p-4 lg:p-5"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm text-slate-600">{label}</p>
            <Icon aria-hidden="true" className="size-4 shrink-0 text-slate-400" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums text-slate-900">
            {value}
          </p>
          {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
        </div>
      ))}
    </div>
  );
}

export function Panel({
  title,
  description,
  action,
  flush = false,
  className = "",
  children,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  flush?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white ${className}`}
    >
      {title ? (
        <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 lg:px-5 lg:pt-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {description ? (
              <p className="mt-0.5 text-sm text-slate-500">{description}</p>
            ) : null}
          </div>
          {action}
        </div>
      ) : null}
      <div className={flush ? "" : `px-4 pb-4 lg:px-5 lg:pb-5 ${title ? "" : "pt-4 lg:pt-5"}`}>
        {children}
      </div>
    </section>
  );
}

/** Bosqichma-bosqich voronka: har qator birinchi qatorga nisbatan ulush bilan. */
export function FunnelBars({
  steps,
}: {
  steps: Array<{ label: string; value: number }>;
}) {
  const max = Math.max(1, ...steps.map((s) => s.value));
  return (
    <ol className="space-y-4">
      {steps.map((step) => (
        <li key={step.label}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="text-slate-600">{step.label}</span>
            <span className="font-semibold tabular-nums text-slate-900">
              {step.value}
            </span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-emerald-600"
              style={{ width: `${(step.value / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}

const W = 720;
const H = 240;
const PAD = { top: 14, right: 8, bottom: 38, left: 44 };

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 4, 5, 10]) {
    if (value <= m * pow && (m * pow) % 4 === 0) return m * pow;
  }
  return Math.ceil(value / 4) * 4;
}

/** Kunlik lidlar (och) va shulardan rasmiylashgan buyurtmalar (to'q). */
export function DailyOrdersChart({
  points,
  leadsLabel,
  placedLabel,
}: {
  points: DailyOrderPoint[];
  leadsLabel: string;
  placedLabel: string;
}) {
  const max = niceMax(Math.max(0, ...points.map((p) => p.leads)));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.min(36, slot * 0.6);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const labelEvery = Math.max(1, Math.ceil(points.length / 7));

  return (
    <div>
      <div className="mb-3 flex gap-4 text-xs text-slate-600">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-xs bg-emerald-200" />
          {leadsLabel}
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-xs bg-emerald-700" />
          {placedLabel}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${leadsLabel}, ${placedLabel}`}
        className="h-auto w-full"
      >
        {[0, 1, 2, 3, 4].map((i) => {
          const v = (max / 4) * i;
          return (
            <g key={i}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(v)}
                y2={y(v)}
                className="stroke-slate-200"
              />
              <text
                x={PAD.left - 8}
                y={y(v) + 4}
                textAnchor="end"
                className="fill-slate-500 text-[22px] tabular-nums sm:text-[12px]"
              >
                {v}
              </text>
            </g>
          );
        })}
        {points.map((p, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          return (
            <g key={p.day}>
              <title>{`${formatDayLabel(p.day)} — ${leadsLabel}: ${p.leads}, ${placedLabel}: ${p.placed}`}</title>
              <rect
                x={PAD.left + slot * i}
                y={PAD.top}
                width={slot}
                height={innerH}
                fill="transparent"
              />
              <rect
                x={cx - barW / 2}
                y={y(p.leads)}
                width={barW}
                height={y(0) - y(p.leads)}
                rx={3}
                className="fill-emerald-200"
              />
              <rect
                x={cx - barW / 2}
                y={y(p.placed)}
                width={barW}
                height={y(0) - y(p.placed)}
                rx={3}
                className="fill-emerald-700"
              />
              {(points.length - 1 - i) % labelEvery === 0 ? (
                <text
                  x={cx}
                  y={H - 12}
                  textAnchor="middle"
                  className="fill-slate-500 text-[22px] tabular-nums sm:text-[12px]"
                >
                  {formatDayLabel(p.day)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <DailyDetails points={points} leadsLabel={leadsLabel} placedLabel={placedLabel} />
    </div>
  );
}
