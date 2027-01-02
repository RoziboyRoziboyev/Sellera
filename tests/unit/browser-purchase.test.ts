import { describe, expect, it } from "vitest";
import { shouldTrackBrowserPurchase } from "@/lib/integrations/browser-purchase";

const now = Date.parse("2027-01-02T12:00:00Z");
const order = (paidAt: string | null, over = {}) =>
  ({ paymentMethod: "atmos_full", paymentStatus: "paid", paidAt, ...over }) as Parameters<typeof shouldTrackBrowserPurchase>[0];

describe("brauzer Purchase'i serverdagi to'lov vaqtiga bog'liq", () => {
  it("24 soat ichida yuboriladi, keyin yo'q", () => {
    expect(shouldTrackBrowserPurchase(order("2027-01-02T11:59:00Z"), now)).toBe(true);
    expect(shouldTrackBrowserPurchase(order("2027-01-01T12:00:01Z"), now)).toBe(true);
    expect(shouldTrackBrowserPurchase(order("2027-01-01T12:00:00Z"), now)).toBe(false);
    expect(shouldTrackBrowserPurchase(order(null), now)).toBe(false);
  });
  it("to'lov kutilayotgan sahifada yoqilgan, COD va predoplatada hech qachon", () => {
    expect(shouldTrackBrowserPurchase(order(null, { paymentStatus: "unpaid" }), now)).toBe(true);
    for (const paymentMethod of ["cod", "atmos_prepay", null]) {
      expect(shouldTrackBrowserPurchase(order("2027-01-02T11:59:00Z", { paymentMethod }), now)).toBe(false);
    }
  });
});
