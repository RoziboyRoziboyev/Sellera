import { describe, expect, it } from "vitest";
import { fromSoum } from "@/lib/money";
import { calculateOrderPricing, parsePaymentSettings } from "@/lib/orders/pricing";
import {
  buildPaymentSettingsFromForm,
  checkFunnelActivationReadiness,
  funnelSettingsInputSchema,
  RESERVED_SLUGS,
  tashkentLocalInputToUtcIso,
  utcIsoToTashkentLocalInput,
  validateSlug,
} from "@/lib/admin/validation";

describe("admin validation & pricing integration", () => {
  it("converts soum to bigint tiyin accurately via money.ts", () => {
    expect(fromSoum(199000)).toBe(19_900_000n);
  });

  it("rejects oldPriceSoum <= priceSoum, duplicate quantities, and invalid default offer counts", () => {
    const baseValid = {
      productName: "Aqlli soat",
      mxikCode: "12345678001000000",
      slug: "aqlli-soat",
      priceSoum: 199000,
      oldPriceSoum: 350000,
      deliveryFeeSoum: 0,
      abandonAfterSec: 180,
      codEnabled: true,
      atmosEnabled: false,
      prepayEnabled: false,
      prepayAmountSoum: 0,
      onlineIncentivePercent: 0,
      offers: [
        { title: "1 dona", quantity: 1, priceSoum: 199000, badge: "", isDefault: true },
        { title: "2 dona", quantity: 2, priceSoum: 349000, badge: "Top", isDefault: false },
      ],
    };

    expect(funnelSettingsInputSchema.safeParse(baseValid).success).toBe(true);

    // oldPrice <= price
    expect(
      funnelSettingsInputSchema.safeParse({ ...baseValid, oldPriceSoum: 199000 }).success,
    ).toBe(false);
    expect(
      funnelSettingsInputSchema.safeParse({ ...baseValid, oldPriceSoum: 150000 }).success,
    ).toBe(false);

    // 0 defaults
    expect(
      funnelSettingsInputSchema.safeParse({
        ...baseValid,
        offers: baseValid.offers.map((o) => ({ ...o, isDefault: false })),
      }).success,
    ).toBe(false);

    // 2 defaults
    expect(
      funnelSettingsInputSchema.safeParse({
        ...baseValid,
        offers: baseValid.offers.map((o) => ({ ...o, isDefault: true })),
      }).success,
    ).toBe(false);

    // duplicate quantity
    expect(
      funnelSettingsInputSchema.safeParse({
        ...baseValid,
        offers: [
          { title: "A", quantity: 1, priceSoum: 199000, badge: "", isDefault: true },
          { title: "B", quantity: 1, priceSoum: 200000, badge: "", isDefault: false },
        ],
      }).success,
    ).toBe(false);

    // abandon_after_sec bounds (60..3600)
    expect(
      funnelSettingsInputSchema.safeParse({ ...baseValid, abandonAfterSec: 59 }).success,
    ).toBe(false);
    expect(
      funnelSettingsInputSchema.safeParse({ ...baseValid, abandonAfterSec: 3601 }).success,
    ).toBe(false);
    expect(
      funnelSettingsInputSchema.safeParse({ ...baseValid, abandonAfterSec: 60 }).success,
    ).toBe(true);
    expect(
      funnelSettingsInputSchema.safeParse({ ...baseValid, abandonAfterSec: 3600 }).success,
    ).toBe(true);
  });

  it("builds payment_settings readable by parsePaymentSettings and pricing.ts", () => {
    const rawSettings = buildPaymentSettingsFromForm({
      codEnabled: true,
      atmosEnabled: true,
      prepayEnabled: true,
      prepayAmountSoum: 50000,
      onlineIncentivePercent: 10,
    });

    const parsed = parsePaymentSettings(rawSettings);
    expect(parsed.methods).toEqual(["atmos", "cod"]);
    expect(parsed.prepay).toEqual({ enabled: true, type: "fixed", value: 5_000_000 });
    expect(parsed.online_incentive).toEqual({ type: "percent", value: 10 });

    const offer = { quantity: 1, priceTiyin: fromSoum(200000) };
    const fullOnline = calculateOrderPricing({
      offer,
      deliveryFeeTiyin: 0n,
      paymentSettings: parsed,
      method: "atmos_full",
    });
    expect(fullOnline.discount).toBe(2_000_000n);
    expect(fullOnline.total).toBe(18_000_000n);
    expect(fullOnline.dueNow).toBe(18_000_000n);

    const prepay = calculateOrderPricing({
      offer,
      deliveryFeeTiyin: 0n,
      paymentSettings: parsed,
      method: "atmos_prepay",
    });
    expect(prepay.prepay).toBe(5_000_000n);
    expect(prepay.dueNow).toBe(5_000_000n);

    const cod = calculateOrderPricing({
      offer,
      deliveryFeeTiyin: 0n,
      paymentSettings: parsed,
      method: "cod",
    });
    expect(cod.total).toBe(20_000_000n);
    expect(cod.dueNow).toBe(0n);
  });

  it("validates slug format and rejects reserved words", () => {
    expect(validateSlug("tech-market-2").ok).toBe(true);
    expect(validateSlug("TechMarket").ok).toBe(false);
    expect(validateSlug("a").ok).toBe(false);
    expect(validateSlug("-bad").ok).toBe(false);

    for (const reserved of ["admin", "api", "shop", "www", "sellera", "namuna", "test"]) {
      expect(RESERVED_SLUGS.has(reserved)).toBe(true);
      expect(validateSlug(reserved).ok).toBe(false);
    }
    expect(validateSlug("namuna", { allowReserved: true }).ok).toBe(true);
  });

  it("converts Toshkent local datetime (UTC+5) to UTC ISO and back without host TZ drift", () => {
    const utcIso = tashkentLocalInputToUtcIso("2026-12-13T15:30");
    expect(utcIso).toBe("2026-12-13T10:30:00.000Z");
    expect(utcIsoToTashkentLocalInput(utcIso)).toBe("2026-12-13T15:30");
    expect(() => tashkentLocalInputToUtcIso("2026-02-30T10:00")).toThrow();
  });

  it("blocks activation when headline, image, offer, or price is missing, but warns on missing Telegram", () => {
    const missingImg = checkFunnelActivationReadiness({
      content: { headline: "Sarlavha", images: [] },
      priceTiyin: "19900000",
      offers: [{ is_default: true }],
      paymentSettings: buildPaymentSettingsFromForm({
        codEnabled: true,
        atmosEnabled: false,
        prepayEnabled: false,
        prepayAmountSoum: 0,
        onlineIncentivePercent: 0,
      }),
      atmosConnected: false,
      telegramConnected: false,
    });
    expect(missingImg.ok).toBe(false);
    expect(missingImg.errors).toContain("Kamida 1 ta rasm yuklanishi kerak");

    const readyWithoutTelegram = checkFunnelActivationReadiness({
      content: { headline: "Sarlavha", images: ["https://cdn.example/1.jpg"] },
      priceTiyin: "19900000",
      offers: [{ is_default: true }],
      paymentSettings: buildPaymentSettingsFromForm({
        codEnabled: true,
        atmosEnabled: false,
        prepayEnabled: false,
        prepayAmountSoum: 0,
        onlineIncentivePercent: 0,
      }),
      atmosConnected: false,
      telegramConnected: false,
    });
    expect(readyWithoutTelegram.ok).toBe(true);
    expect(readyWithoutTelegram.warnings).toContain(
      "Telegram guruh ulanmagan — lidlar Telegram'ga bormaydi",
    );
  });
});
