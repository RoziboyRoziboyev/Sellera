import { AppError } from "@/lib/errors";

export type OrderStage =
  | "lead_captured"
  | "checkout_opened"
  | "payment_started"
  | "placed"
  | "abandoned";

export type PaymentStatus =
  | "unpaid"
  | "partially_paid"
  | "paid"
  | "refunded";

export type FulfillmentStatus =
  | "new"
  | "confirmed"
  | "shipped"
  | "delivered"
  | "returned"
  | "cancelled";

export type TransitionField = "stage" | "payment_status" | "fulfillment_status";

export class InvalidTransitionError extends AppError {
  readonly field: TransitionField;
  readonly fromValue: string;
  readonly toValue: string;

  constructor(field: TransitionField, fromValue: string, toValue: string) {
    super(
      "INVALID_TRANSITION",
      `Ruxsat etilmagan holat o'tishi (${field}): ${fromValue} -> ${toValue}`,
    );
    this.name = "InvalidTransitionError";
    this.field = field;
    this.fromValue = fromValue;
    this.toValue = toValue;
  }
}

/**
 * docs/MVP.md 5.1-jadval: ruxsat etilgan o'tishlar.
 * Boshqa barcha o'tishlar InvalidTransitionError beradi.
 */
export const ALLOWED_STAGE_TRANSITIONS: Readonly<
  Record<OrderStage, readonly OrderStage[]>
> = {
  lead_captured: ["checkout_opened", "payment_started", "placed", "abandoned"],
  checkout_opened: ["payment_started", "placed", "abandoned"],
  payment_started: ["placed", "abandoned", "checkout_opened"],
  abandoned: ["placed", "checkout_opened"],
  placed: [],
};

export const ALLOWED_PAYMENT_TRANSITIONS: Readonly<
  Record<PaymentStatus, readonly PaymentStatus[]>
> = {
  unpaid: ["paid", "partially_paid"],
  partially_paid: [],
  paid: [],
  refunded: [],
};

export const ALLOWED_FULFILLMENT_TRANSITIONS: Readonly<
  Record<FulfillmentStatus, readonly FulfillmentStatus[]>
> = {
  new: ["confirmed", "cancelled"],
  confirmed: ["shipped", "cancelled"],
  shipped: ["delivered", "returned"],
  delivered: [],
  returned: [],
  // Faqat xaridor o'zi rasmiylashtirsa yoki to'lasa (0022 trigger), operator emas.
  cancelled: ["new"],
};

export function canTransition(
  field: "stage",
  from: OrderStage,
  to: OrderStage,
): boolean;
export function canTransition(
  field: "payment_status",
  from: PaymentStatus,
  to: PaymentStatus,
): boolean;
export function canTransition(
  field: "fulfillment_status",
  from: FulfillmentStatus,
  to: FulfillmentStatus,
): boolean;
export function canTransition(
  field: TransitionField,
  from: string,
  to: string,
): boolean {
  if (field === "stage") {
    const allowed = ALLOWED_STAGE_TRANSITIONS[from as OrderStage];
    return Boolean(allowed?.includes(to as OrderStage));
  }
  if (field === "payment_status") {
    const allowed = ALLOWED_PAYMENT_TRANSITIONS[from as PaymentStatus];
    return Boolean(allowed?.includes(to as PaymentStatus));
  }
  const allowed = ALLOWED_FULFILLMENT_TRANSITIONS[from as FulfillmentStatus];
  return Boolean(allowed?.includes(to as FulfillmentStatus));
}

export function assertTransition(
  field: "stage",
  from: OrderStage,
  to: OrderStage,
): void;
export function assertTransition(
  field: "payment_status",
  from: PaymentStatus,
  to: PaymentStatus,
): void;
export function assertTransition(
  field: "fulfillment_status",
  from: FulfillmentStatus,
  to: FulfillmentStatus,
): void;
export function assertTransition(
  field: TransitionField,
  from: string,
  to: string,
): void {
  if (field === "stage") {
    if (!canTransition("stage", from as OrderStage, to as OrderStage)) {
      throw new InvalidTransitionError(field, from, to);
    }
    return;
  }
  if (field === "payment_status") {
    if (
      !canTransition(
        "payment_status",
        from as PaymentStatus,
        to as PaymentStatus,
      )
    ) {
      throw new InvalidTransitionError(field, from, to);
    }
    return;
  }
  if (
    !canTransition(
      "fulfillment_status",
      from as FulfillmentStatus,
      to as FulfillmentStatus,
    )
  ) {
    throw new InvalidTransitionError(field, from, to);
  }
}
