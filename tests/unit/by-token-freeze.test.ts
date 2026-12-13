import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFrom } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({ from: mockFrom }),
}));

import { getOrderByToken } from "@/lib/orders/by-token";

function makeChain(result: { data: unknown; error: null | { message: string } }) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => result,
  };
  return chain;
}

describe("getOrderByToken frozen lead pricing (M13)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("SELLERA_E2E_FIXTURES", "0");
  });

  it("uses frozen order subtotal, quantity, and lead_delivery_fee_tiyin even after offer/funnel price change", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "orders") {
        return makeChain({
          data: {
            id: "ord-1",
            workspace_id: "ws-1",
            number: 101,
            public_token: "tok_1234567890123456",
            funnel_id: "fun-1",
            product_id: "prod-1",
            offer_id: "off-1",
            stage: "lead_captured",
            payment_status: "unpaid",
            fulfillment_status: "new",
            payment_method: null,
            quantity: 2,
            subtotal_tiyin: "20000000",
            discount_tiyin: "0",
            delivery_fee_tiyin: "0", // atmos_full bilan 0 ga o'zgargan bo'lishi mumkin
            lead_delivery_fee_tiyin: "2500000", // lid paytidagi yetkazish narxi
            total_tiyin: "22500000",
            prepay_tiyin: "0",
            paid_tiyin: "0",
            customer_name: "Ali",
            customer_phone: "998901234567",
            region: null,
            district: null,
            address: null,
          },
          error: null,
        });
      }
      if (table === "workspaces") {
        return makeChain({
          data: { id: "ws-1", name: "Test Shop", meta_pixel_id: null },
          error: null,
        });
      }
      if (table === "funnels") {
        return makeChain({
          data: {
            id: "fun-1",
            slug: "test-slug",
            locale: "uz",
            content: {},
            delivery_fee_tiyin: "5000000", // joriy voronka yetkazishi o'zgargan
            payment_settings: { methods: ["cod"] },
          },
          error: null,
        });
      }
      if (table === "products") {
        return makeChain({
          data: { id: "prod-1", name: "Soat", mxik_code: null },
          error: null,
        });
      }
      if (table === "funnel_offers") {
        return makeChain({
          data: {
            id: "off-1",
            title: "2 dona aksiya",
            quantity: 3, // joriy paket o'zgargan
            price_tiyin: "35000000", // joriy paket narxi o'zgargan
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const data = await getOrderByToken("tok_1234567890123456");

    expect(data.frozen).toEqual({
      subtotalTiyin: 20_000_000n,
      quantity: 2,
      deliveryFeeTiyin: 2_500_000n,
    });
    expect(data.offer.title).toBe("2 dona aksiya");
    expect(data.offer.priceTiyin).toBe(20_000_000n);
    expect(data.offer.quantity).toBe(2);
  });

  it("still works when offer_id row no longer exists", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "orders") {
        return makeChain({
          data: {
            id: "ord-2",
            workspace_id: "ws-1",
            number: 102,
            public_token: "tok_9999999999999999",
            funnel_id: "fun-1",
            product_id: "prod-1",
            offer_id: "off-deleted",
            stage: "lead_captured",
            payment_status: "unpaid",
            fulfillment_status: "new",
            payment_method: null,
            quantity: 1,
            subtotal_tiyin: "15000000",
            discount_tiyin: "0",
            delivery_fee_tiyin: "2000000",
            lead_delivery_fee_tiyin: "2000000",
            total_tiyin: "17000000",
            prepay_tiyin: "0",
            paid_tiyin: "0",
            customer_name: "Vali",
            customer_phone: "998901234568",
            region: null,
            district: null,
            address: null,
          },
          error: null,
        });
      }
      if (table === "workspaces") {
        return makeChain({
          data: { id: "ws-1", name: "Test Shop", meta_pixel_id: null },
          error: null,
        });
      }
      if (table === "funnels") {
        return makeChain({
          data: {
            id: "fun-1",
            slug: "test-slug",
            locale: "uz",
            content: {},
            delivery_fee_tiyin: "4000000",
            payment_settings: { methods: ["cod"] },
          },
          error: null,
        });
      }
      if (table === "products") {
        return makeChain({
          data: { id: "prod-1", name: "Soat", mxik_code: null },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const data = await getOrderByToken("tok_9999999999999999");
    expect(data.frozen.subtotalTiyin).toBe(15_000_000n);
    expect(data.frozen.deliveryFeeTiyin).toBe(2_000_000n);
    expect(data.offer.id).toBeNull();
  });
});
