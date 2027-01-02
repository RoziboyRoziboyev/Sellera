import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { fromSoum } from "@/lib/money";
import type { OrderByTokenData } from "@/lib/orders/by-token";

const getOrderByTokenMock = vi.fn();
const rpcMock = vi.fn();

vi.mock("@/lib/orders/by-token", () => ({
  getOrderByToken: (...args: unknown[]) => getOrderByTokenMock(...args),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    rpc: rpcMock,
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      }),
    }),
  }),
}));

import { POST as checkoutOpenedPost } from "@/app/api/v1/orders/[token]/checkout-opened/route";
import { POST as payPost } from "@/app/api/v1/orders/[token]/pay/route";
import { GET as statusGet } from "@/app/api/v1/orders/[token]/status/route";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const TOKEN = "tok_test_1234567890abcdef";

function makeOrder(overrides: Partial<OrderByTokenData> = {}): OrderByTokenData {
  return {
    id: ORDER_ID,
    workspaceId: WORKSPACE_ID,
    number: 1042,
    publicToken: TOKEN,
    stage: "checkout_opened",
    paymentStatus: "unpaid",
    fulfillmentStatus: "new",
    paymentMethod: null,
    quantity: 1,
    subtotalTiyin: fromSoum(199_000),
    discountTiyin: 0n,
    deliveryFeeTiyin: fromSoum(25_000),
    totalTiyin: fromSoum(224_000),
    prepayTiyin: 0n,
    paidAt: null,
    paidTiyin: 0n,
    frozen: {
      subtotalTiyin: fromSoum(199_000),
      quantity: 1,
      deliveryFeeTiyin: fromSoum(25_000),
    },
    customerName: "Alisher",
    customerPhone: "998901234567",
    region: null,
    district: null,
    address: null,
    workspace: {
      id: WORKSPACE_ID,
      name: "TechMarket",
      metaPixelId: null,
      metaCurrency: { currency: "UZS" },
    },
    funnel: {
      id: "33333333-3333-4333-8333-333333333333",
      slug: "watch",
      shopName: "TechMarket",
      privacyUrl: "/maxfiylik",
      deliveryFeeTiyin: fromSoum(25_000),
      paymentSettings: {
        methods: ["atmos", "cod"],
        prepay: { enabled: true, type: "fixed", value: 5_000_000 },
        online_incentive: { type: "percent", value: 10 },
      },
    },
    product: {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Ultra Watch 9",
    },
    offer: {
      id: "55555555-5555-4555-8555-555555555555",
      title: "1 dona",
      quantity: 1,
      priceTiyin: fromSoum(199_000),
    },
    ...overrides,
  };
}

function makeParams(token = TOKEN) {
  return { params: Promise.resolve({ token }) };
}

describe("M3 checkout/pay/status API routes", () => {
  beforeEach(() => {
    getOrderByTokenMock.mockReset();
    rpcMock.mockReset();
    getOrderByTokenMock.mockResolvedValue(makeOrder());
    rpcMock.mockResolvedValue({ data: [], error: null });
  });

  describe("POST /api/v1/orders/[token]/checkout-opened", () => {
    it("transitions lead_captured -> checkout_opened and returns eventId", async () => {
      getOrderByTokenMock.mockResolvedValueOnce(
        makeOrder({ stage: "lead_captured" }),
      );

      const res = await checkoutOpenedPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/checkout-opened`, {
          method: "POST",
        }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        data: { eventId: `${ORDER_ID}:InitiateCheckout` },
      });
      expect(rpcMock).toHaveBeenCalledWith("mark_checkout_opened", {
        p_workspace_id: WORKSPACE_ID,
        p_order_id: ORDER_ID,
      });
    });

    it("is idempotent when order is already checkout_opened or placed", async () => {
      getOrderByTokenMock.mockResolvedValueOnce(makeOrder({ stage: "placed" }));

      const res = await checkoutOpenedPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/checkout-opened`, {
          method: "POST",
        }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("returns 404 for unknown token", async () => {
      getOrderByTokenMock.mockRejectedValueOnce(
        new AppError("NOT_FOUND", "Sahifa topilmadi"),
      );

      const res = await checkoutOpenedPost(
        new Request("http://localhost/api/v1/orders/bad/checkout-opened", {
          method: "POST",
        }),
        makeParams("bad"),
      );

      expect(res.status).toBe(404);
    });
  });

  describe("POST /api/v1/orders/[token]/pay", () => {
    it("places COD order using server-calculated pricing (ignores browser amounts)", async () => {
      const res = await payPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/pay`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            method: "cod",
            totalTiyin: 1,
            discountTiyin: 99999999,
            address: {
              region: "Toshkent shahri",
              district: "Chilonzor tumani",
              address: "Bunyodkor 12",
              comment: "2-pod'ezd",
            },
          }),
        }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, data: { placed: true } });
      expect(rpcMock).toHaveBeenCalledWith("place_cod_order", {
        p_workspace_id: WORKSPACE_ID,
        p_order_id: ORDER_ID,
        p_region: "Toshkent shahri",
        p_district: "Chilonzor tumani",
        p_address: "Bunyodkor 12",
        p_comment: "2-pod'ezd",
        p_discount_tiyin: "0",
        p_delivery_fee_tiyin: "2500000",
        p_total_tiyin: "22400000",
      });
    });

    it("allows COD with only region and district (street address and comment omitted)", async () => {
      const res = await payPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/pay`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            method: "cod",
            address: {
              region: "Toshkent shahri",
              district: "Chilonzor tumani",
            },
          }),
        }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, data: { placed: true } });
      expect(rpcMock).toHaveBeenCalledWith("place_cod_order", {
        p_workspace_id: WORKSPACE_ID,
        p_order_id: ORDER_ID,
        p_region: "Toshkent shahri",
        p_district: "Chilonzor tumani",
        p_address: null,
        p_comment: null,
        p_discount_tiyin: "0",
        p_delivery_fee_tiyin: "2500000",
        p_total_tiyin: "22400000",
      });
    });

    it("allows COD on abandoned orders (abandoned -> checkout_opened -> placed)", async () => {
      getOrderByTokenMock.mockResolvedValueOnce(
        makeOrder({ stage: "abandoned" }),
      );

      const res = await payPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/pay`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            method: "cod",
            address: {
              region: "Samarqand viloyati",
              district: "Samarqand shahri",
              address: "Registon 5",
            },
          }),
        }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(rpcMock).toHaveBeenCalledWith(
        "place_cod_order",
        expect.objectContaining({
          p_order_id: ORDER_ID,
          p_total_tiyin: "22400000",
        }),
      );
    });

    it("is idempotent when order is already placed with cod", async () => {
      getOrderByTokenMock.mockResolvedValueOnce(
        makeOrder({ stage: "placed", paymentMethod: "cod" }),
      );

      const res = await payPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/pay`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            method: "cod",
            address: {
              region: "Toshkent shahri",
              district: "Chilonzor tumani",
              address: "Bunyodkor 12",
            },
          }),
        }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("returns 422 PAYMENT_METHOD_DISABLED for atmos_* and disabled COD", async () => {
      const atmosRes = await payPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/pay`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ method: "atmos_full" }),
        }),
        makeParams(),
      );
      expect(atmosRes.status).toBe(422);
      expect((await atmosRes.json()).error.code).toBe("PAYMENT_METHOD_DISABLED");

      const base = makeOrder();
      getOrderByTokenMock.mockResolvedValueOnce({
        ...base,
        funnel: {
          ...base.funnel,
          paymentSettings: {
            ...base.funnel.paymentSettings,
            methods: ["atmos"],
          },
        },
      });

      const disabledCodRes = await payPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/pay`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            method: "cod",
            address: {
              region: "Toshkent shahri",
              district: "Chilonzor tumani",
              address: "Bunyodkor 12",
            },
          }),
        }),
        makeParams(),
      );
      expect(disabledCodRes.status).toBe(422);
      expect((await disabledCodRes.json()).error.code).toBe(
        "PAYMENT_METHOD_DISABLED",
      );
    });

    it("returns 400 VALIDATION when COD address is missing", async () => {
      const res = await payPost(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/pay`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ method: "cod" }),
        }),
        makeParams(),
      );

      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("VALIDATION");
    });
  });

  describe("GET /api/v1/orders/[token]/status", () => {
    it("returns stringified tiyin fields and Cache-Control: no-store", async () => {
      getOrderByTokenMock.mockResolvedValueOnce(
        makeOrder({
          stage: "placed",
          paymentStatus: "unpaid",
          paidTiyin: 0n,
          totalTiyin: 22_400_000n,
          number: 1042,
        }),
      );

      const res = await statusGet(
        new Request(`http://localhost/api/v1/orders/${TOKEN}/status`),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({
        ok: true,
        data: {
          stage: "placed",
          paymentStatus: "unpaid",
          paidTiyin: "0",
          totalTiyin: "22400000",
          number: 1042,
        },
      });
    });
  });
});
