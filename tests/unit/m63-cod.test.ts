import { describe, expect, it } from "vitest";
import { fromSoum } from "@/lib/money";
import { getCashDueTiyin, getRefundDueTiyin } from "@/lib/orders/refund-due";
import { renderOrderMessage } from "@/lib/telegram/render";

const total = fromSoum(150_000);

describe("M63: undiriladigan va qaytariladigan summa", () => {
  it.each([
    ["COD, to'lov yo'q", "shipped", "unpaid", 0, 150_000],
    ["40 000 to'langan, faol", "shipped", "partially_paid", 40_000, 110_000],
    ["40 000 to'langan, bekor", "cancelled", "partially_paid", 40_000, 0],
    ["40 000 to'langan, qaytgan", "returned", "partially_paid", 40_000, 0],
    ["yetkazilgan", "delivered", "paid", 150_000, 0],
    ["to'lanmagan, bekor", "cancelled", "unpaid", 0, 0],
  ])("%s → undiriladi", (_name, fulfillmentStatus, paymentStatus, paid, due) => {
    expect(
      getCashDueTiyin({ fulfillmentStatus, paymentStatus, totalTiyin: total, paidTiyin: fromSoum(paid) }),
    ).toBe(fromSoum(due));
  });

  it("40 000 dan 15 000 qayd etilgan → 25 000 qoladi", () => {
    expect(
      getRefundDueTiyin({
        fulfillmentStatus: "returned",
        paymentStatus: "partially_paid",
        paidTiyin: fromSoum(40_000).toString(),
        manualRefundTiyin: fromSoum(15_000).toString(),
      }),
    ).toBe(fromSoum(25_000));
  });

  it("Telegram kartasi yopilgan buyurtmada undiriladigan qoldiq yozmaydi", () => {
    const card = (fulfillmentStatus: "shipped" | "returned") =>
      renderOrderMessage({
        orderId: "11111111-1111-4111-8111-111111111111", orderNumber: 1, stage: "placed",
        paymentStatus: "partially_paid", fulfillmentStatus, paymentMethod: "atmos_prepay",
        customerName: "A", customerPhone: "998901234567", productTitle: "Choynak", offerTitle: null,
        totalTiyin: total, paidTiyin: fromSoum(40_000), manualRefundTiyin: fromSoum(15_000),
        createdAt: "2027-01-02T05:00:00.000Z",
        // Tugma versiyasi (#109) bu testga aloqasiz
      } as Parameters<typeof renderOrderMessage>[0]).text;
    expect(card("shipped")).toContain("qoldiq 110 000 so'm");
    expect(card("returned")).not.toContain("110 000");
    expect(card("returned")).toContain("25 000 so'm");
  });
});
