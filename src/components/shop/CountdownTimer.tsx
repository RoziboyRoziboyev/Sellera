"use client";

import { useSyncExternalStore } from "react";
import { Clock } from "lucide-react";
import { t } from "@/lib/i18n";

interface CountdownTimerProps {
  enabled: boolean;
  endsAt: string | null;
}

interface RemainingTime {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

function computeRemaining(targetMs: number, nowMs: number): RemainingTime | null {
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    return null;
  }
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return { days, hours, minutes, seconds };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

const emptySubscribe = () => () => {};

function subscribeSeconds(callback: () => void): () => void {
  const id = window.setInterval(callback, 1000);
  return () => window.clearInterval(id);
}

function getNowSecSnapshot(): number {
  return Math.floor(Date.now() / 1000);
}

function getServerSnapshot(): null {
  return null;
}

/**
 * docs/MVP.md 3.1-bo'lim: countdown.endsAt haqiqiy sana bo'lishi kerak.
 * Soxta qayta boshlanadigan taymer YO'Q — muddat tugaganda blok ko'rinmaydi.
 */
export function CountdownTimer({ enabled, endsAt }: CountdownTimerProps) {
  const targetMs = enabled && endsAt ? Date.parse(endsAt) : Number.NaN;
  const isValidTarget = Number.isFinite(targetMs);

  const nowSec = useSyncExternalStore(
    isValidTarget ? subscribeSeconds : emptySubscribe,
    getNowSecSnapshot,
    getServerSnapshot,
  );

  if (!isValidTarget) {
    return null;
  }

  // SSR da joyni ushlab turamiz — hydration vaqtida layout shift (CLS) bo'lmasin
  if (nowSec === null) {
    return (
      <div
        aria-hidden="true"
        className="min-h-[54px] rounded-xl border border-amber-200/60 bg-amber-50/50"
      />
    );
  }

  const remaining = computeRemaining(targetMs, nowSec * 1000);
  if (!remaining) {
    return null;
  }

  const units = [
    ...(remaining.days > 0
      ? [{ value: String(remaining.days), label: t("landing.days") }]
      : []),
    { value: pad2(remaining.hours), label: t("landing.hours") },
    { value: pad2(remaining.minutes), label: t("landing.minutes") },
    { value: pad2(remaining.seconds), label: t("landing.seconds") },
  ];

  return (
    <div
      data-testid="countdown-timer"
      className="flex min-h-[54px] items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950"
    >
      <div className="flex items-center gap-2 text-xs font-semibold">
        <Clock className="size-4 shrink-0 text-urgent" aria-hidden="true" />
        <span>{t("landing.countdownLabel")}</span>
      </div>
      <div className="flex items-center gap-1.5 tabular-nums">
        {units.map((unit) => (
          <div
            key={unit.label}
            className="flex min-w-[40px] flex-col items-center rounded-md bg-white px-1.5 py-1 text-center shadow-2xs ring-1 ring-amber-200"
          >
            <span className="text-sm leading-none font-bold text-slate-900">
              {unit.value}
            </span>
            <span className="mt-0.5 text-[10px] leading-none text-slate-500">
              {unit.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
