import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetOrderByToken, mockRpc } = vi.hoisted(() => ({
  mockGetOrderByToken: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock("@/lib/orders/by-token", () => ({
  getOrderByToken: mockGetOrderByToken,
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({ rpc: mockRpc }),
}));

vi.mock("@/lib/outbox/worker", () => ({
  runOrderOutboxFastPath: vi.fn(async () => {}),
  scheduleAfter: vi.fn(),
}));

import { POST } from "@/app/api/v1/orders/[token]/pay/route";

describe("POST /api/v1/orders/[token]/pay PRICE_MISMATCH -> 409 PRICE_CHANGED", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("SELLERA_E2E_FIXTURES", "0");
    mockGetOrderByToken.mockResolvedValue({
      id: "ord-1",
      workspaceId: "ws-1",
      number: 101,
      publicToken: "tok_1234567890123456",
      stage: "checkout_opened",
      paymentStatus: "unpaid",
      fulfillmentStatus: "new",
      paymentMethod: null,
      quantity: 1,
      subtotalTiyin: 10_000_000n,
      discountTiyin: 0n,
      deliveryFeeTiyin: 2_000_000n,
      totalTiyin: 12_000_000n,
      prepayTiyin: 0n,
      paidTiyin: 0n,
      frozen: {
        subtotalTiyin: 10_000_000n,
        quantity: 1,
        deliveryFeeTiyin: 2_000_000n,
      },
      customerName: "Ali",
      customerPhone: "998901234567",
      region: null,
      district: null,
      address: null,
      workspace: {
        id: "ws-1",
        name: "Test",
        metaPixelId: null,
        metaCurrency: { currency: "UZS" },
      },
      funnel: {
        id: "fun-1",
        slug: "test",
        locale: "uz",
        shopName: "Test",
        privacyUrl: "/maxfiylik",
        deliveryFeeTiyin: 5_000_000n,
        paymentSettings: {
          methods: ["cod"],
          prepay: { enabled: false, type: "fixed", value: 0 },
          online_incentive: { type: "none", value: 0 },
        },
      },
      product: { id: "prod-1", name: "Soat", mxikCode: null },
      offer: {
        id: "off-1",
        title: "1 dona",
        quantity: 1,
        priceTiyin: 10_000_000n,
      },
    });
  });

  it("maps RPC PRICE_MISMATCH to HTTP 409 PRICE_CHANGED", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: "PRICE_MISMATCH" },
    });

    const req = new Request("http://localhost:3000/api/v1/orders/tok_1234567890123456/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method: "cod",
        address: { region: "Toshkent", district: "Chilonzor" },
      }),
    });

    const res = await POST(req, {
      params: Promise.resolve({ token: "tok_1234567890123456" }),
    });
    const json = (await res.json()) as {
      ok: boolean;
      error?: { code: string; message: string };
    };

    expect(res.status).toBe(409);
    expect(json.ok).toBe(false);
    expect(json.error?.code).toBe("PRICE_CHANGED");
    expect(json.error?.message).toBe("Narx yangilandi. Sahifani yangilang.");
  });
});
