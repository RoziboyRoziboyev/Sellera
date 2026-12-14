import { beforeEach, describe, expect, it, vi } from "vitest";
import { runPaymentPoll, type PaymentPollStore } from "@/lib/payments/poll";
import type { PaymentProvider, ProviderCtx } from "@/lib/payments/types";

const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
const mockOrder = {
  id: "ord-1",
  workspaceId: "ws-1",
  number: 1001,
  publicToken: "tok_12345678901234567890",
  stage: "checkout_opened" as const,
  paymentStatus: "unpaid" as const,
  fulfillmentStatus: "new" as const,
  paymentMethod: null,
  quantity: 1,
  subtotalTiyin: 19900000n,
  discountTiyin: 0n,
  deliveryFeeTiyin: 0n,
  totalTiyin: 19900000n,
  prepayTiyin: 0n,
  paidTiyin: 0n,
  customerName: "Alisher",
  customerPhone: "998901234567",
  region: null,
  district: null,
  address: null,
  workspace: {
    id: "ws-1",
    name: "Shop",
    metaPixelId: null,
    metaCurrency: { currency: "UZS" as const },
  },
  funnel: {
    id: "fun-1",
    slug: "test",
    locale: "uz" as const,
    shopName: "Shop",
    privacyUrl: "/maxfiylik",
    deliveryFeeTiyin: 0n,
    paymentSettings: {
      methods: ["atmos", "cod"],
      prepay: { enabled: true, type: "fixed", value: 5000000 },
      online_incentive: { type: "percent", value: 10 },
    },
  },
  product: { id: "prod-1", name: "Watch", mxikCode: "12345678" },
  offer: { id: "off-1", title: "1 dona", quantity: 1, priceTiyin: 19900000n },
  frozen: { subtotalTiyin: 19900000n, quantity: 1, deliveryFeeTiyin: 2500000n },
  isFixture: false,
};

let startPaymentError: { message: string } | null = null;
let startPaymentRow = {
  payment_id: "pay-1",
  account_no: 12,
  existing_pending: false,
  redirect_url: null as string | null,
};
const { createPaymentImpl } = vi.hoisted(() => ({
  createPaymentImpl: vi.fn(),
}));

vi.mock("@/lib/orders/by-token", () => ({
  getOrderByToken: vi.fn(async () => mockOrder),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    rpc: async (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      if (fn === "start_payment") {
        if (startPaymentError) {
          return { data: null, error: startPaymentError };
        }
        return { data: [startPaymentRow], error: null };
      }
      return { data: null, error: null };
    },
  }),
}));

vi.mock("@/lib/payments/atmos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payments/atmos")>();
  return {
    ...actual,
    loadAtmosProviderContext: vi.fn(async () => ({
      workspaceId: "ws-1",
      storeId: 10370,
      testMode: true,
      secrets: { consumerKey: "ck", consumerSecret: "cs", apiKey: "ak" },
    })),
    createAtmosProvider: () => ({
      createPayment: createPaymentImpl,
      handleCallback: vi.fn(),
      getStatus: vi.fn(async () => "unknown"),
    }),
  };
});

import { POST as payPost } from "@/app/api/v1/orders/[token]/pay/route";

describe("M5 pay route (Atmos) & payment-poll", () => {
  beforeEach(() => {
    rpcCalls.length = 0;
    startPaymentError = null;
    startPaymentRow = {
      payment_id: "pay-1",
      account_no: 12,
      existing_pending: false,
      redirect_url: null,
    };
    createPaymentImpl.mockReset();
    createPaymentImpl.mockImplementation(async () => ({
      providerTxnId: "998877",
      redirectUrl: "https://test-checkout.pays.uz/invoice/get?transactionId=998877",
      rawPayload: { transaction_id: 998877 },
    }));
  });

  it("requires address for atmos_prepay", async () => {
    const res = await payPost(
      new Request("http://localhost/api/v1/orders/tok/pay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "atmos_prepay" }),
      }),
      { params: Promise.resolve({ token: mockOrder.publicToken }) },
    );

    expect(res.status).toBe(400);
    expect(createPaymentImpl).not.toHaveBeenCalled();
  });

  it("returns saved redirectUrl on repeated click when existing_pending is true", async () => {
    startPaymentRow = {
      payment_id: "pay-existing",
      account_no: 9,
      existing_pending: true,
      redirect_url: "https://test-checkout.pays.uz/invoice/get?transactionId=111",
    };

    const res = await payPost(
      new Request("http://localhost/api/v1/orders/tok/pay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "atmos_full" }),
      }),
      { params: Promise.resolve({ token: mockOrder.publicToken }) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      data: {
        redirectUrl: "https://test-checkout.pays.uz/invoice/get?transactionId=111",
      },
    });
    expect(createPaymentImpl).not.toHaveBeenCalled();
  });

  it("marks payment failed and returns 502 PROVIDER_ERROR when Atmos createPayment fails", async () => {
    createPaymentImpl.mockRejectedValueOnce(new Error("Atmos 502"));

    const res = await payPost(
      new Request("http://localhost/api/v1/orders/tok/pay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "atmos_full" }),
      }),
      { params: Promise.resolve({ token: mockOrder.publicToken }) },
    );

    expect(res.status).toBe(502);
    expect(rpcCalls.map((c) => c.fn)).toEqual([
      "start_payment",
      "mark_payment_failed",
    ]);
  });

  it("returns 409 CONFLICT when start_payment raises PAYMENT_IN_PROGRESS", async () => {
    startPaymentError = { message: "PAYMENT_IN_PROGRESS" };

    const res = await payPost(
      new Request("http://localhost/api/v1/orders/tok/pay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "atmos_full" }),
      }),
      { params: Promise.resolve({ token: mockOrder.publicToken }) },
    );

    expect(res.status).toBe(409);
    const json = (await res.json()) as { ok: boolean; error: { code: string } };
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("CONFLICT");
    expect(createPaymentImpl).not.toHaveBeenCalled();
  });

  it("polls paid and expired (>24h) payments cleanly", async () => {
    const nowMs = Date.parse("2026-12-06T12:00:00.000Z");
    const applyPaid = vi
      .fn()
      .mockResolvedValue({ changed: true, orderId: "ord-paid" });
    const markFailed = vi.fn().mockResolvedValue(undefined);
    const triggerOutboxFastPath = vi.fn().mockResolvedValue(undefined);

    const store: PaymentPollStore = {
      listStalePending: vi.fn().mockResolvedValue([
        {
          id: "p-paid",
          workspace_id: "ws-1",
          order_id: "ord-paid",
          amount_tiyin: "100000",
          provider_txn_id: "txn-paid",
          created_at: "2026-12-06T11:30:00.000Z",
        },
        {
          id: "p-expired",
          workspace_id: "ws-1",
          order_id: "ord-exp",
          amount_tiyin: "100000",
          provider_txn_id: "txn-exp",
          created_at: "2026-12-05T11:00:00.000Z",
        },
        {
          id: "p-wait",
          workspace_id: "ws-1",
          order_id: "ord-wait",
          amount_tiyin: "100000",
          provider_txn_id: "txn-wait",
          created_at: "2026-12-06T11:00:00.000Z",
        },
      ]),
      getProviderContext: vi.fn().mockResolvedValue({
        workspaceId: "ws-1",
        storeId: 10370,
        testMode: true,
        secrets: { consumerKey: "ck", consumerSecret: "cs", apiKey: "ak" },
      } satisfies ProviderCtx),
      applyPaid,
      markFailed,
      triggerOutboxFastPath,
    };

    const provider: PaymentProvider = {
      createPayment: vi.fn(),
      handleCallback: vi.fn(),
      getStatus: vi.fn(async (_ctx, txnId) =>
        txnId === "txn-paid" ? "paid" : "unknown",
      ),
    };

    const stats = await runPaymentPoll({
      store,
      provider,
      now: () => nowMs,
    });

    expect(stats).toEqual({ checked: 3, paid: 1, failed: 0, expired: 1 });
    expect(applyPaid).toHaveBeenCalledWith("ws-1", "p-paid", "txn-paid", "100000");
    expect(triggerOutboxFastPath).toHaveBeenCalledWith("ord-paid");
    expect(markFailed).toHaveBeenCalledWith(
      "ws-1",
      "p-expired",
      "expired",
      "failed",
    );
  });
});
