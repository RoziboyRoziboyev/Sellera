import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { calculateOrderPricing } from "@/lib/orders/pricing";
import {
  buildAtmosOfdItems,
  createAtmosProvider,
  isAtmosIpAllowed,
  resetAtmosTokenCache,
  verifyAtmosSignature,
} from "@/lib/payments/atmos";
import type { ProviderCtx } from "@/lib/payments/types";

const BASE_CTX: ProviderCtx = {
  workspaceId: "22222222-2222-4222-8222-222222222222",
  storeId: 10370,
  testMode: true,
  deliveryMxik: "99990000111100000",
  secrets: {
    consumerKey: "ck_test_1",
    consumerSecret: "cs_test_1",
    apiKey: "ak_secret_1",
  },
};

describe("Atmos provider", () => {
  beforeEach(() => {
    resetAtmosTokenCache();
  });

  it("verifies MD5 (32 hex) and SHA-256 (64 hex) callback signatures timing-safely", () => {
    const raw = "103707778884235820000ak_secret_1";
    const md5 = createHash("md5").update(raw).digest("hex");
    const sha256 = createHash("sha256").update(raw).digest("hex");

    expect(
      verifyAtmosSignature({
        storeId: 10370,
        transactionId: 777888,
        invoice: 42,
        amount: 35820000,
        apiKey: "ak_secret_1",
        sign: md5.toUpperCase(),
      }),
    ).toEqual({ valid: true, algo: "md5" });

    expect(
      verifyAtmosSignature({
        storeId: "10370",
        transactionId: "777888",
        invoice: "42",
        amount: "35820000",
        apiKey: "ak_secret_1",
        sign: sha256,
      }),
    ).toEqual({ valid: true, algo: "sha256" });

    expect(
      verifyAtmosSignature({
        storeId: 10370,
        transactionId: 777888,
        invoice: 42,
        amount: 35820000,
        apiKey: "ak_secret_1",
        sign: "0".repeat(32),
      }),
    ).toEqual({ valid: false, algo: null });
  });

  it("caches tokens per consumer_key and refreshes 60s before expires_in", async () => {
    let nowMs = 1_000_000;
    let tokenCall = 0;

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/token")) {
        tokenCall += 1;
        return new Response(
          JSON.stringify({
            access_token: `tok_${tokenCall}`,
            expires_in: 120,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          transaction_id: 555000 + tokenCall,
          result: { code: "OK", description: "OK" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const provider = createAtmosProvider({
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => nowMs,
    });

    const input = {
      paymentId: "pay-1",
      accountNo: 1,
      amountTiyin: 19900000n,
      locale: "uz" as const,
      returnUrl: "https://sellera.uz/shop/test/result?t=abc",
      ofdItems: [{ ofd_code: "12345", name: "Watch", amount: 19900000 }],
    };

    await provider.createPayment(BASE_CTX, input);
    nowMs += 30_000; // 90s qoldi (> 60s buffer) -> kesh ishlatiladi
    await provider.createPayment(BASE_CTX, input);
    expect(tokenCall).toBe(1);

    nowMs += 35_000; // 55s qoldi (< 60s buffer) -> yangilanadi
    await provider.createPayment(BASE_CTX, input);
    expect(tokenCall).toBe(2);

    // Boshqa consumer_key uchun alohida kesh
    await provider.createPayment(
      {
        ...BASE_CTX,
        secrets: { ...BASE_CTX.secrets, consumerKey: "ck_other" },
      },
      input,
    );
    expect(tokenCall).toBe(3);
  });

  it("sends numeric account, tiyin amount, and ofd_items without quantity; picks sandbox vs prod redirectUrl", async () => {
    const sentBodies: unknown[] = [];
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("/token")) {
        return new Response(
          JSON.stringify({ access_token: "tok_1", expires_in: 3600 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      sentBodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ transaction_id: 987654, result: { code: "OK" } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const provider = createAtmosProvider({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const resTest = await provider.createPayment(BASE_CTX, {
      paymentId: "pay-1",
      accountNo: 42,
      amountTiyin: 17910000n,
      locale: "uz",
      returnUrl: "https://sellera.uz/shop/test/result?t=tok",
      ofdItems: [{ ofd_code: "101010", name: "Watch", amount: 17910000 }],
    });

    expect(sentBodies[0]).toEqual({
      store_id: 10370,
      amount: 17910000,
      account: 42,
      lang: "uz",
      ofd_items: [{ ofd_code: "101010", name: "Watch", amount: 17910000 }],
    });
    expect(resTest.redirectUrl).toContain("https://test-checkout.pays.uz/invoice/get");
    expect(resTest.redirectUrl).toContain("transactionId=987654");

    const resProd = await provider.createPayment(
      { ...BASE_CTX, testMode: false },
      {
        paymentId: "pay-2",
        accountNo: 43,
        amountTiyin: 17910000n,
        locale: "uz",
        returnUrl: "https://sellera.uz/shop/test/result?t=tok",
        ofdItems: [{ ofd_code: "101010", name: "Watch", amount: 17910000 }],
      },
    );
    expect(resProd.redirectUrl).toContain("https://checkout.pays.uz/invoice/get");
    expect(await provider.getStatus(BASE_CTX, "987654")).toBe("unknown");
  });

  it("builds ofd_items with sum invariant and enforces MXIK in prod mode", () => {
    const settings = {
      methods: ["atmos", "cod"],
      prepay: { enabled: true, type: "fixed", value: 5000000 },
      online_incentive: { type: "percent", value: 10 },
    };

    const fullPricing = calculateOrderPricing({
      offer: { priceTiyin: 20000000n, quantity: 1 },
      deliveryFeeTiyin: 3000000n,
      paymentSettings: settings,
      method: "atmos_full",
    });

    const fullItems = buildAtmosOfdItems({
      method: "atmos_full",
      productName: "Watch",
      productMxikCode: "11112222",
      deliveryMxikCode: "99998888",
      pricing: fullPricing,
      testMode: false,
    });
    expect(fullItems).toEqual([
      { ofd_code: "11112222", name: "Watch", amount: 18000000 },
      { ofd_code: "99998888", name: "Yetkazib berish", amount: 3000000 },
    ]);
    expect(fullItems.reduce((s, i) => s + i.amount, 0)).toBe(
      Number(fullPricing.dueNow),
    );

    const prepayPricing = calculateOrderPricing({
      offer: { priceTiyin: 20000000n, quantity: 1 },
      deliveryFeeTiyin: 3000000n,
      paymentSettings: settings,
      method: "atmos_prepay",
    });
    const prepayItems = buildAtmosOfdItems({
      method: "atmos_prepay",
      productName: "Watch",
      productMxikCode: "11112222",
      pricing: prepayPricing,
      testMode: false,
    });
    expect(prepayItems).toEqual([
      { ofd_code: "11112222", name: "Watch", amount: 5000000 },
    ]);

    expect(() =>
      buildAtmosOfdItems({
        method: "atmos_full",
        productName: "Watch",
        productMxikCode: null,
        pricing: fullPricing,
        testMode: false,
      }),
    ).toThrowError(AppError);
  });

  it("checks CIDR IP allowlist in prod mode and bypasses in test_mode", () => {
    expect(isAtmosIpAllowed("1.2.3.4", true, "92.63.207.0/24")).toBe(true);
    expect(isAtmosIpAllowed("92.63.207.44", false, "92.63.207.0/24")).toBe(true);
    expect(isAtmosIpAllowed("::ffff:92.63.207.44", false, "92.63.207.0/24")).toBe(
      true,
    );
    expect(isAtmosIpAllowed("185.10.20.30", false, "92.63.207.0/24")).toBe(false);
    expect(isAtmosIpAllowed(null, false, "92.63.207.0/24")).toBe(false);
  });
});
