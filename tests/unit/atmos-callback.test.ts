import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const insertedLogs: Array<Record<string, unknown>> = [];
const updatedLogs: Array<{ id: number; patch: Record<string, unknown> }> = [];
const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

let integrationState: {
  status: string;
  config: { store_id: number; test_mode: boolean };
  secret_id: string;
} | null = {
  status: "connected",
  config: { store_id: 10370, test_mode: true },
  secret_id: "sec-1",
};
let paymentRow: { id: string; order_id: string; state: string } | null = {
  id: "pay-uuid-1",
  order_id: "ord-uuid-1",
  state: "pending",
};
let orderRow: {
  id: string;
  stage: string;
  payment_status: string;
  total_tiyin: string;
  paid_tiyin: string;
} | null = {
  id: "ord-uuid-1",
  stage: "payment_started",
  payment_status: "unpaid",
  total_tiyin: "17910000",
  paid_tiyin: "0",
};
let rpcError: { message: string } | null = null;
let rpcResult: Record<string, unknown> = {
  result: "paid",
  message: "muvaffaqiyatli",
  order_id: "ord-uuid-1",
  changed: true,
};

vi.mock("@/lib/secrets/vault", () => ({
  readJsonSecret: vi.fn(async () => ({
    consumer_key: "ck",
    consumer_secret: "cs",
    api_key: "secret_api_key",
  })),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from: (table: string) => {
      if (table === "webhook_logs") {
        return {
          insert: (payload: Record<string, unknown>) => {
            insertedLogs.push(payload);
            return {
              select: () => ({
                single: async () => ({
                  data: { id: insertedLogs.length },
                  error: null,
                }),
              }),
            };
          },
          update: (patch: Record<string, unknown>) => ({
            eq: async (_col: string, id: number) => {
              updatedLogs.push({ id, patch });
              return { error: null };
            },
          }),
        };
      }
      if (table === "integrations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: integrationState,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "payments") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: paymentRow, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "orders") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: orderRow, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      return { data: rpcError ? null : [rpcResult], error: rpcError };
    },
  }),
}));

import { POST as atmosWebhookPost } from "@/app/api/webhooks/atmos/[workspaceId]/route";

const WS_ID = "22222222-2222-4222-8222-222222222222";

function makeSign(
  storeId: number,
  txnId: number,
  invoice: number,
  amount: number,
  algo: "md5" | "sha256" = "md5",
): string {
  const raw = `${storeId}${txnId}${invoice}${amount}secret_api_key`;
  return createHash(algo).update(raw).digest("hex");
}

describe("POST /api/webhooks/atmos/[workspaceId]", () => {
  beforeEach(() => {
    insertedLogs.length = 0;
    updatedLogs.length = 0;
    rpcCalls.length = 0;
    integrationState = {
      status: "connected",
      config: { store_id: 10370, test_mode: true },
      secret_id: "sec-1",
    };
    paymentRow = { id: "pay-uuid-1", order_id: "ord-uuid-1", state: "pending" };
    orderRow = {
      id: "ord-uuid-1",
      stage: "payment_started",
      payment_status: "unpaid",
      total_tiyin: "17910000",
      paid_tiyin: "0",
    };
    rpcError = null;
    rpcResult = {
      result: "paid",
      message: "muvaffaqiyatli",
      order_id: "ord-uuid-1",
      changed: true,
    };
  });

  it("accepts valid callback, records sign_algo in webhook_logs, returns status=1", async () => {
    const sign = makeSign(10370, 555001, 1, 17910000, "sha256");
    const res = await atmosWebhookPost(
      new Request(`http://localhost/api/webhooks/atmos/${WS_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          store_id: 10370,
          transaction_id: 555001,
          transaction_time: "2026-12-06 14:00:00",
          amount: 17910000,
          invoice: 1,
          sign,
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS_ID }) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 1, message: "muvaffaqiyatli" });
    expect(insertedLogs).toHaveLength(1);
    expect(updatedLogs[0]?.patch).toMatchObject({
      signature_ok: true,
      response: expect.objectContaining({ sign_algo: "sha256" }),
    });
    expect(rpcCalls[0]).toEqual({
      fn: "apply_payment_callback",
      params: {
        p_workspace_id: WS_ID,
        p_payment_id: "pay-uuid-1",
        p_provider_txn_id: "555001",
        p_amount_tiyin: "17910000",
      },
    });
  });

  it("rejects invalid signature with status=0 and does not mutate payment", async () => {
    const res = await atmosWebhookPost(
      new Request(`http://localhost/api/webhooks/atmos/${WS_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          store_id: 10370,
          transaction_id: 555001,
          amount: 17910000,
          invoice: 1,
          sign: "f".repeat(32),
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS_ID }) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 0, message: "Imzo noto'g'ri" });
    expect(rpcCalls).toHaveLength(0);
    expect(updatedLogs[0]?.patch).toMatchObject({ signature_ok: false });
  });

  it("rejects disallowed IP in prod mode", async () => {
    integrationState = {
      status: "connected",
      config: { store_id: 10370, test_mode: false },
      secret_id: "sec-1",
    };

    const sign = makeSign(10370, 555001, 1, 17910000);
    const res = await atmosWebhookPost(
      new Request(`http://localhost/api/webhooks/atmos/${WS_ID}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "185.10.20.30",
        },
        body: JSON.stringify({
          store_id: 10370,
          transaction_id: 555001,
          amount: 17910000,
          invoice: 1,
          sign,
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS_ID }) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 0,
      message: "Ruxsat etilmagan IP",
    });
    expect(rpcCalls).toHaveLength(0);
  });

  it("handles duplicate callback (already_paid) and wrong amount / cancelled payment", async () => {
    paymentRow = { id: "pay-uuid-1", order_id: "ord-uuid-1", state: "paid" };
    rpcError = null;
    rpcResult = {
      result: "already_paid",
      message: "muvaffaqiyatli",
      order_id: "ord-uuid-1",
      changed: false,
    };

    const sign = makeSign(10370, 555001, 1, 17910000);
    const dupRes = await atmosWebhookPost(
      new Request(`http://localhost/api/webhooks/atmos/${WS_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          store_id: 10370,
          transaction_id: 555001,
          amount: 17910000,
          invoice: 1,
          sign,
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS_ID }) },
    );
    expect(await dupRes.json()).toEqual({ status: 1, message: "muvaffaqiyatli" });

    paymentRow = { id: "pay-uuid-1", order_id: "ord-uuid-1", state: "cancelled" };
    rpcError = null;
    rpcResult = {
      result: "rejected",
      message: "To'lov bekor qilingan yoki yaroqsiz",
      order_id: "ord-uuid-1",
      changed: false,
    };
    const cancelRes = await atmosWebhookPost(
      new Request(`http://localhost/api/webhooks/atmos/${WS_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          store_id: 10370,
          transaction_id: 555001,
          amount: 17910000,
          invoice: 1,
          sign,
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS_ID }) },
    );
    expect(await cancelRes.json()).toEqual({
      status: 0,
      message: "To'lov bekor qilingan yoki yaroqsiz",
    });
  });

  it("accepts Atmos payment arriving after COD (stage=placed, payment_status=unpaid)", async () => {
    orderRow = {
      id: "ord-uuid-1",
      stage: "placed",
      payment_status: "unpaid",
      total_tiyin: "17910000",
      paid_tiyin: "0",
    };

    const sign = makeSign(10370, 555001, 1, 17910000);
    const res = await atmosWebhookPost(
      new Request(`http://localhost/api/webhooks/atmos/${WS_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          store_id: 10370,
          transaction_id: 555001,
          amount: 17910000,
          invoice: 1,
          sign,
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS_ID }) },
    );

    expect(await res.json()).toEqual({ status: 1, message: "muvaffaqiyatli" });
    expect(rpcCalls).toHaveLength(1);
  });

  it("returns HTTP 500 + status 0 on RPC internal error and keeps webhook_logs", async () => {
    rpcError = { message: "deadlock detected" };
    const sign = makeSign(10370, 555001, 1, 17910000);
    const res = await atmosWebhookPost(
      new Request(`http://localhost/api/webhooks/atmos/${WS_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          store_id: 10370,
          transaction_id: 555001,
          amount: 17910000,
          invoice: 1,
          sign,
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS_ID }) },
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: 0, message: "Ichki xatolik" });
    expect(insertedLogs).toHaveLength(1);
    expect(updatedLogs[0]?.patch).toMatchObject({
      signature_ok: true,
      error: "deadlock detected",
    });
  });
});
