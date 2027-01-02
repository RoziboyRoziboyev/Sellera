import { describe, expect, it } from "vitest";
import { getRefundDueTiyin } from "@/lib/orders/refund-due";
import { renderOrderMessage, type RenderOrderMessageInput } from "@/lib/telegram/render";

describe("getRefundDueTiyin", () => {
  it.each([
    ["cancelled", "paid", "19900000", 19900000n],
    ["cancelled", "partially_paid", "5000000", 5000000n],
    ["returned", "partially_paid", 5000000, 5000000n],
    ["cancelled", "unpaid", "0", 0n],
    ["cancelled", "unpaid", null, 0n],
    ["cancelled", "refunded", "19900000", 0n],
    ["new", "paid", "19900000", 0n],
    ["confirmed", "paid", "19900000", 0n],
    ["shipped", "partially_paid", "5000000", 0n],
    ["delivered", "paid", "19900000", 0n],
  ])("%s + %s + %s → %s", (fulfillmentStatus, paymentStatus, paidTiyin, expected) => {
    expect(getRefundDueTiyin({ fulfillmentStatus, paymentStatus, paidTiyin })).toBe(expected);
  });
});

describe("Telegram kartasida pul qaytarish ogohlantirishi", () => {
  const order = (o: Partial<RenderOrderMessageInput>): RenderOrderMessageInput => ({
    orderId: "11111111-1111-4111-8111-111111111111",
    orderNumber: 1046,
    stage: "placed",
    paymentStatus: "paid",
    fulfillmentStatus: "cancelled",
    statusVersion: 0,
    paymentMethod: "atmos_full",
    customerName: "Alisher Karimov",
    customerPhone: "998901234567",
    productTitle: "Soat",
    offerTitle: null,
    totalTiyin: "19900000",
    paidTiyin: "19900000",
    createdAt: "2026-12-27T09:35:00.000Z",
    ...o,
  });

  it("to'langan buyurtma bekor bo'lsa summani aytadi", () => {
    expect(renderOrderMessage(order({})).text).toContain(
      "⚠️ Mijoz 199 000 so'm to'lagan. Pulni qaytaring",
    );
  });

  it("predoplatada to'langan qismni aytadi, jami narxni emas", () => {
    const { text } = renderOrderMessage(
      order({ paymentStatus: "partially_paid", paidTiyin: "5000000" }),
    );
    expect(text).toContain("⚠️ Mijoz 50 000 so'm to'lagan. Pulni qaytaring");
  });

  it("qaytgan buyurtmada shartlarga ko'ra hal qilishni aytadi", () => {
    const { text } = renderOrderMessage(
      order({ fulfillmentStatus: "returned", paymentStatus: "partially_paid", paidTiyin: "5000000" }),
    );
    expect(text).toContain("⚠️ Mijoz 50 000 so'm to'lagan. Qaytarish shartlaringizni tekshiring");
  });

  it("to'lanmagan yoki ochiq buyurtmada chiqmaydi", () => {
    expect(
      renderOrderMessage(order({ paymentStatus: "unpaid", paidTiyin: "0" })).text,
    ).not.toContain("⚠️");
    expect(renderOrderMessage(order({ fulfillmentStatus: "confirmed" })).text).not.toContain("⚠️");
  });
});

it("subtracts only recorded refunds, without negative balances", () => {
  const order = { fulfillmentStatus: "cancelled", paymentStatus: "paid", paidTiyin: "10000" };
  expect(getRefundDueTiyin({ ...order, manualRefundTiyin: 2000n })).toBe(8000n);
  expect(getRefundDueTiyin({ ...order, manualRefundTiyin: "10000" })).toBe(0n);
  expect(getRefundDueTiyin({ ...order, manualRefundTiyin: 12000 })).toBe(0n);
});
