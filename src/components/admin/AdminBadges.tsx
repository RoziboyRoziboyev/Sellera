import { tAdmin } from "@/lib/admin/i18n";

function badgeClass(tone: "neutral" | "emerald" | "amber" | "red" | "blue") {
  switch (tone) {
    case "emerald":
      return "bg-emerald-50 text-emerald-700 ring-emerald-600/20";
    case "amber":
      return "bg-amber-50 text-amber-800 ring-amber-600/20";
    case "red":
      return "bg-red-50 text-red-700 ring-red-600/20";
    case "blue":
      return "bg-sky-50 text-sky-700 ring-sky-600/20";
    default:
      return "bg-slate-100 text-slate-700 ring-slate-600/15";
  }
}

function Badge({
  label,
  tone,
}: {
  label: string;
  tone: "neutral" | "emerald" | "amber" | "red" | "blue";
}) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${badgeClass(tone)}`}
    >
      {label}
    </span>
  );
}

const STAGE_TONE: Record<
  string,
  "neutral" | "emerald" | "amber" | "red" | "blue"
> = {
  lead_captured: "amber",
  checkout_opened: "blue",
  payment_started: "blue",
  placed: "emerald",
  abandoned: "red",
};

const PAYMENT_TONE: Record<
  string,
  "neutral" | "emerald" | "amber" | "red" | "blue"
> = {
  unpaid: "neutral",
  partially_paid: "amber",
  paid: "emerald",
  refunded: "red",
};

const FULFILLMENT_TONE: Record<
  string,
  "neutral" | "emerald" | "amber" | "red" | "blue"
> = {
  new: "neutral",
  confirmed: "blue",
  shipped: "blue",
  delivered: "emerald",
  returned: "amber",
  cancelled: "red",
};

const GENERIC_STATUS_TONE: Record<
  string,
  "neutral" | "emerald" | "amber" | "red" | "blue"
> = {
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

export function StageBadge({ value }: { value: string }) {
  const known =
    value === "lead_captured" ||
    value === "checkout_opened" ||
    value === "payment_started" ||
    value === "placed" ||
    value === "abandoned";
  const label = known ? tAdmin(`admin.stages.${value}`) : value;
  return <Badge label={label} tone={STAGE_TONE[value] ?? "neutral"} />;
}

export function PaymentStatusBadge({ value }: { value: string }) {
  const known =
    value === "unpaid" ||
    value === "partially_paid" ||
    value === "paid" ||
    value === "refunded";
  const label = known ? tAdmin(`admin.paymentStatuses.${value}`) : value;
  return <Badge label={label} tone={PAYMENT_TONE[value] ?? "neutral"} />;
}

export function FulfillmentStatusBadge({ value }: { value: string }) {
  const known =
    value === "new" ||
    value === "confirmed" ||
    value === "shipped" ||
    value === "delivered" ||
    value === "returned" ||
    value === "cancelled";
  const label = known ? tAdmin(`admin.fulfillmentStatuses.${value}`) : value;
  return <Badge label={label} tone={FULFILLMENT_TONE[value] ?? "neutral"} />;
}

export function PaymentMethodLabel({ value }: { value: string | null }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const known =
    value === "atmos_full" || value === "atmos_prepay" || value === "cod";
  return <span>{known ? tAdmin(`admin.paymentMethods.${value}`) : value}</span>;
}

export function GenericStatusBadge({ value }: { value: string | null }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const known =
    value === "active" ||
    value === "draft" ||
    value === "paused" ||
    value === "archived" ||
    value === "connected" ||
    value === "error" ||
    value === "disabled" ||
    value === "pending" ||
    value === "processing" ||
    value === "done" ||
    value === "dead" ||
    value === "sent" ||
    value === "failed" ||
    value === "skipped";
  const label = known ? tAdmin(`admin.statuses.${value}`) : value;
  return (
    <Badge label={label} tone={GENERIC_STATUS_TONE[value] ?? "neutral"} />
  );
}
