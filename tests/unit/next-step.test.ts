import { describe, expect, it } from "vitest";
import { formatWhen, getOrderStep } from "@/lib/orders/next-step";

describe("buyurtmaning keyingi qadami", () => {
  it.each([
    ["lead_captured", "new", "call"],
    ["checkout_opened", "new", "call"],
    ["abandoned", "new", "stopped"],
    ["payment_started", "new", "paying"],
    ["placed", "new", "confirm"],
    ["placed", "confirmed", "ship"],
    ["placed", "shipped", "shipped"],
    ["placed", "delivered", "delivered"],
    ["placed", "returned", "returned"],
    ["abandoned", "cancelled", "cancelled"],
  ])("%s + %s → %s", (stage, fulfillmentStatus, step) => {
    expect(getOrderStep({ stage, fulfillmentStatus }).step).toBe(step);
  });

  it("formats time by Tashkent day", () => {
    const now = Date.parse("2026-12-24T18:30:00Z"); // 23:30 Toshkent
    expect(formatWhen("2026-12-24T03:05:00Z", now)).toBe("bugun 08:05");
    expect(formatWhen("2026-12-23T18:59:00Z", now)).toBe("kecha 23:59");
    expect(formatWhen("2026-12-24T19:10:00Z", now)).toBe("ertaga 00:10");
    expect(formatWhen("2026-12-13T08:00:00Z", now)).toBe("13-dek 13:00");
  });
});
