import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { fromSoum } from "@/lib/money";
import {
  calculateOrderPricing,
  computeCheckoutOptions,
} from "@/lib/orders/pricing";

const BASE_SETTINGS = {
  methods: ["atmos", "cod"],
  prepay: { enabled: true, type: "fixed", value: 5_000_000 },
  online_incentive: { type: "percent", value: 10 },
};

describe("pricing.ts (docs/MVP.md 4-bo'lim)", () => {
  it("1) 1 dona COD", () => {
    const res = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: BASE_SETTINGS,
      method: "cod",
    });

    expect(res).toEqual({
      subtotal: 19_900_000n,
      discount: 0n,
      delivery: 2_500_000n,
      total: 22_400_000n,
      prepay: 0n,
      dueNow: 0n,
    });
  });

  it("2) 2+1 paket to'liq onlayn -10% (yaxlitlash 100 tiyinga)", () => {
    const res = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(398_000), quantity: 3 },
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: BASE_SETTINGS,
      method: "atmos_full",
    });

    expect(res).toEqual({
      subtotal: 39_800_000n,
      discount: 3_980_000n,
      delivery: 2_500_000n,
      total: 38_320_000n,
      prepay: 0n,
      dueNow: 38_320_000n,
    });

    // 15 550 so'm * 5% = 777.5 so'm -> 778 so'm (77 800 tiyin)
    const rounded = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(15_550), quantity: 1 },
      deliveryFeeTiyin: 0n,
      paymentSettings: {
        ...BASE_SETTINGS,
        online_incentive: { type: "percent", value: 5 },
      },
      method: "atmos_full",
    });
    expect(rounded.discount).toBe(77_800n);
  });

  it("3) Qat'iy predoplata 50 000 so'm", () => {
    const res = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: BASE_SETTINGS,
      method: "atmos_prepay",
    });

    expect(res).toEqual({
      subtotal: 19_900_000n,
      discount: 0n,
      delivery: 2_500_000n,
      total: 22_400_000n,
      prepay: 5_000_000n,
      dueNow: 5_000_000n,
    });
  });

  it("4) Foizli predoplata 20%", () => {
    const res = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(300_000), quantity: 2 },
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: {
        methods: ["atmos", "cod"],
        prepay: { enabled: true, type: "percent", value: 20 },
        online_incentive: { type: "percent", value: 10 },
      },
      method: "atmos_prepay",
    });

    expect(res).toEqual({
      subtotal: 30_000_000n,
      discount: 0n,
      delivery: 2_500_000n,
      total: 32_500_000n,
      prepay: 6_500_000n,
      dueNow: 6_500_000n,
    });
  });

  it("5) Bepul yetkazish rag'bati (faqat to'liq onlaynda)", () => {
    const settings = {
      methods: ["atmos", "cod"],
      prepay: { enabled: true, type: "fixed", value: 5_000_000 },
      online_incentive: { type: "free_delivery", value: 0 },
    };

    const full = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: settings,
      method: "atmos_full",
    });
    expect(full.delivery).toBe(0n);
    expect(full.discount).toBe(0n);
    expect(full.total).toBe(19_900_000n);
    expect(full.dueNow).toBe(19_900_000n);

    const cod = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: settings,
      method: "cod",
    });
    expect(cod.delivery).toBe(2_500_000n);
    expect(cod.total).toBe(22_400_000n);
  });

  it("6) Predoplata jamidan katta bo'lsa jamiga tenglashadi", () => {
    const res = calculateOrderPricing({
      offer: { priceTiyin: fromSoum(30_000), quantity: 1 },
      deliveryFeeTiyin: 0n,
      paymentSettings: {
        methods: ["atmos"],
        prepay: { enabled: true, type: "fixed", value: 5_000_000 },
        online_incentive: { type: "none", value: 0 },
      },
      method: "atmos_prepay",
    });

    expect(res.total).toBe(3_000_000n);
    expect(res.prepay).toBe(3_000_000n);
    expect(res.dueNow).toBe(3_000_000n);
  });

  it("rejects disabled payment methods with PAYMENT_METHOD_DISABLED (422)", () => {
    expect(() =>
      calculateOrderPricing({
        offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
        deliveryFeeTiyin: 0n,
        paymentSettings: {
          methods: ["atmos"],
          prepay: { enabled: false, type: "fixed", value: 5_000_000 },
          online_incentive: { type: "none", value: 0 },
        },
        method: "cod",
      }),
    ).toThrowError(AppError);

    try {
      calculateOrderPricing({
        offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
        deliveryFeeTiyin: 0n,
        paymentSettings: {
          methods: ["atmos"],
          prepay: { enabled: false, type: "fixed", value: 5_000_000 },
          online_incentive: { type: "none", value: 0 },
        },
        method: "atmos_prepay",
      });
    } catch (err) {
      expect((err as AppError).code).toBe("PAYMENT_METHOD_DISABLED");
      expect((err as AppError).status).toBe(422);
    }

    expect(() =>
      calculateOrderPricing({
        offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
        deliveryFeeTiyin: 0n,
        paymentSettings: {
          methods: ["cod"],
          prepay: { enabled: true, type: "fixed", value: 5_000_000 },
          online_incentive: { type: "percent", value: 10 },
        },
        method: "atmos_full",
      }),
    ).toThrowError(AppError);
  });

  it("computeCheckoutOptions hides disabled methods and validates payment_settings", () => {
    const codOnly = computeCheckoutOptions({
      offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: {
        methods: ["cod"],
        prepay: { enabled: false, type: "fixed", value: 0 },
        online_incentive: { type: "none", value: 0 },
      },
    });
    expect(codOnly.atmosFull).toBeNull();
    expect(codOnly.atmosPrepay).toBeNull();
    expect(codOnly.cod?.totalTiyin).toBe("22400000");

    expect(() =>
      calculateOrderPricing({
        offer: { priceTiyin: fromSoum(199_000), quantity: 1 },
        deliveryFeeTiyin: 0n,
        paymentSettings: {
          methods: ["atmos"],
          prepay: { enabled: true, type: "percent", value: 150 },
          online_incentive: { type: "none", value: 0 },
        },
        method: "atmos_prepay",
      }),
    ).toThrowError(AppError);
  });
});
