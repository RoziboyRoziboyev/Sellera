import {
  FULFILLMENT_TONE,
  GENERIC_STATUS_TONE,
  PAYMENT_TONE,
  STAGE_TONE,
  StatusBadge as Badge,
} from "@/components/panel/StatusBadge";
import { tAdmin } from "@/lib/admin/i18n";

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
