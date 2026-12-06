import { describe, expect, it } from "vitest";
import {
  assertTransition,
  canTransition,
  InvalidTransitionError,
  type FulfillmentStatus,
  type OrderStage,
  type PaymentStatus,
} from "@/lib/orders/transitions";

describe("order state machine (docs/MVP.md 5.1)", () => {
  it("allows every valid stage transition in Table 5.1", () => {
    const allowed: Array<[OrderStage, OrderStage]> = [
      ["lead_captured", "checkout_opened"],
      ["lead_captured", "payment_started"],
      ["checkout_opened", "payment_started"],
      ["lead_captured", "placed"],
      ["checkout_opened", "placed"],
      ["payment_started", "placed"],
      ["lead_captured", "abandoned"],
      ["checkout_opened", "abandoned"],
      ["payment_started", "abandoned"],
      ["abandoned", "placed"],
      ["abandoned", "checkout_opened"],
      ["payment_started", "checkout_opened"],
    ];

    for (const [from, to] of allowed) {
      expect(canTransition("stage", from, to)).toBe(true);
      expect(() => assertTransition("stage", from, to)).not.toThrow();
    }
  });

  it("allows every valid payment_status and fulfillment_status transition in Table 5.1", () => {
    const allowedPayment: Array<[PaymentStatus, PaymentStatus]> = [
      ["unpaid", "paid"],
      ["unpaid", "partially_paid"],
    ];
    for (const [from, to] of allowedPayment) {
      expect(canTransition("payment_status", from, to)).toBe(true);
      expect(() => assertTransition("payment_status", from, to)).not.toThrow();
    }

    const allowedFulfillment: Array<[FulfillmentStatus, FulfillmentStatus]> = [
      ["new", "confirmed"],
      ["new", "cancelled"],
      ["confirmed", "cancelled"],
    ];
    for (const [from, to] of allowedFulfillment) {
      expect(canTransition("fulfillment_status", from, to)).toBe(true);
      expect(() =>
        assertTransition("fulfillment_status", from, to),
      ).not.toThrow();
    }
  });

  it("throws InvalidTransitionError (409) for forbidden transitions", () => {
    const forbiddenStage: Array<[OrderStage, OrderStage]> = [
      ["placed", "lead_captured"],
      ["placed", "checkout_opened"],
      ["placed", "abandoned"],
      ["abandoned", "lead_captured"],
      ["checkout_opened", "lead_captured"],
    ];

    for (const [from, to] of forbiddenStage) {
      expect(canTransition("stage", from, to)).toBe(false);
      expect(() => assertTransition("stage", from, to)).toThrowError(
        InvalidTransitionError,
      );
      try {
        assertTransition("stage", from, to);
      } catch (err) {
        expect(err).toBeInstanceOf(InvalidTransitionError);
        expect((err as InvalidTransitionError).code).toBe("INVALID_TRANSITION");
        expect((err as InvalidTransitionError).status).toBe(409);
      }
    }

    const forbiddenPayment: Array<[PaymentStatus, PaymentStatus]> = [
      ["paid", "unpaid"],
      ["paid", "partially_paid"],
      ["partially_paid", "unpaid"],
      ["partially_paid", "paid"],
    ];
    for (const [from, to] of forbiddenPayment) {
      expect(canTransition("payment_status", from, to)).toBe(false);
      expect(() => assertTransition("payment_status", from, to)).toThrowError(
        InvalidTransitionError,
      );
    }

    const forbiddenFulfillment: Array<[FulfillmentStatus, FulfillmentStatus]> =
      [
        ["cancelled", "confirmed"],
        ["cancelled", "new"],
        ["confirmed", "new"],
        ["new", "delivered"],
      ];
    for (const [from, to] of forbiddenFulfillment) {
      expect(canTransition("fulfillment_status", from, to)).toBe(false);
      expect(() =>
        assertTransition("fulfillment_status", from, to),
      ).toThrowError(InvalidTransitionError);
    }
  });
});
