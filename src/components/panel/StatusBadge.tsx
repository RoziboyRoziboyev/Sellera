export type BadgeTone = "neutral" | "emerald" | "amber" | "red" | "blue";

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: "bg-slate-100 text-slate-700",
  emerald: "bg-emerald-50 text-emerald-800",
  amber: "bg-amber-50 text-amber-800",
  red: "bg-red-50 text-red-700",
  blue: "bg-sky-50 text-sky-800",
};

const DOT_CLASS: Record<BadgeTone, string> = {
  neutral: "bg-slate-400",
  emerald: "bg-emerald-600",
  amber: "bg-amber-500",
  red: "bg-red-600",
  blue: "bg-sky-600",
};

export const STAGE_TONE: Record<string, BadgeTone> = {
  lead_captured: "amber",
  checkout_opened: "blue",
  payment_started: "blue",
  placed: "emerald",
  abandoned: "red",
};

export const PAYMENT_TONE: Record<string, BadgeTone> = {
  unpaid: "neutral",
  partially_paid: "amber",
  paid: "emerald",
  refunded: "red",
};

export const FULFILLMENT_TONE: Record<string, BadgeTone> = {
  new: "neutral",
  confirmed: "blue",
  shipped: "blue",
  delivered: "emerald",
  returned: "amber",
  cancelled: "red",
};

export const GENERIC_STATUS_TONE: Record<string, BadgeTone> = {
  active: "emerald",
  connected: "emerald",
  done: "emerald",
  sent: "emerald",
  paid: "emerald",
  pending: "amber",
  processing: "blue",
  created: "neutral",
  draft: "neutral",
  paused: "amber",
  archived: "neutral",
  skipped: "neutral",
  disabled: "neutral",
  dead: "red",
  failed: "red",
  error: "red",
  cancelled: "red",
};

export function StatusBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: BadgeTone;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${TONE_CLASS[tone]}`}
    >
      <span
        aria-hidden="true"
        className={`size-1.5 rounded-full ${DOT_CLASS[tone]}`}
      />
      {label}
    </span>
  );
}
