import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isVisibleOrderEvent } from "@/lib/orders/events";
import { renderOpsAlertMessage } from "@/lib/outbox/handlers/telegram";

const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
const updatedLogs: Array<{ id: number; patch: Record<string, unknown> }> = [];
const fastPathCalls: string[] = [];

let enqueueAlertImpl: () => Promise<{
  data: unknown;
  error: { message: string } | null;
}> = async () => ({ data: true, error: null });

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from: (table: string) => {
      if (table === "webhook_logs") {
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({ data: { id: 1 }, error: null }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: async (_col: string, id: number) => {
              updatedLogs.push({ id, patch });
              return { error: null };
            },
          }),
        };
      }
      if (table === "workspaces") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "22222222-2222-4222-8222-222222222222",
                  telegram_chat_id: -10017000,
                },
                error: null,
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
                maybeSingle: async () => ({
                  data: {
                    id: "11111111-1111-4111-8111-111111111111",
                    stage: "placed",
                    fulfillment_status: "shipped",
                    status_version: 0,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      if (fn === "apply_operator_action") {
        return { data: null, error: { message: "PRICE_MISMATCH" } };
      }
      if (fn === "enqueue_ops_alert") {
        return enqueueAlertImpl();
      }
      return { data: null, error: null };
    },
  }),
}));

vi.mock("@/lib/outbox/worker", () => ({
  runOrderOutboxFastPath: async (orderId: string) => {
    fastPathCalls.push(orderId);
  },
  scheduleAfter: (fn: () => Promise<void>) => {
    void fn();
  },
}));

describe("M17 — PRICE_MISMATCH alert, renderOpsAlertMessage va _arm filtri", () => {
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  beforeEach(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "test-secret";
    rpcCalls.length = 0;
    updatedLogs.length = 0;
    fastPathCalls.length = 0;
    enqueueAlertImpl = async () => ({ data: true, error: null });
  });

  afterEach(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
  });

  async function sendDeliverCallback(updateId = 9701) {
    const { POST } = await import("@/app/api/webhooks/telegram/route");
    const req = new Request("https://sellera.uz/api/webhooks/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "test-secret",
      },
      body: JSON.stringify({
        update_id: updateId,
        callback_query: {
          id: `cq-${updateId}`,
          from: { id: 888, first_name: "Op1" },
          message: { message_id: 20, chat: { id: -10017000 } },
          data: "deliver:11111111-1111-4111-8111-111111111111:v0",
        },
      }),
    });
    return POST(req);
  }

  it("webhook PRICE_MISMATCH da 200 + show_alert qaytaradi va enqueue_ops_alert chaqiradi", async () => {
    const res = await sendDeliverCallback(9701);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.method).toBe("answerCallbackQuery");
    expect(body.show_alert).toBe(true);
    expect(body.text).toContain("Buyurtma summasida nomuvofiqlik");

    expect(rpcCalls.map((c) => c.fn)).toEqual([
      "apply_operator_action",
      "enqueue_ops_alert",
    ]);
    expect(rpcCalls[1]?.params).toEqual({
      p_workspace_id: "22222222-2222-4222-8222-222222222222",
      p_order_id: "11111111-1111-4111-8111-111111111111",
      p_alert: "price_mismatch",
      p_action: "deliver",
    });
    expect(fastPathCalls).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(updatedLogs[0]?.patch.error).toBe("PRICE_MISMATCH");
  });

  it("enqueue_ops_alert { error } qaytarsa ham 200 + show_alert va webhook_logs.error saqlanadi", async () => {
    enqueueAlertImpl = async () => ({
      data: null,
      error: { message: "rpc failed" },
    });

    const res = await sendDeliverCallback(9702);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.show_alert).toBe(true);
    expect(updatedLogs[0]?.patch.error).toBe("PRICE_MISMATCH; alert: rpc failed");
  });

  it("enqueue_ops_alert istisno tashlasa ham 200 + show_alert qaytaradi", async () => {
    enqueueAlertImpl = async () => {
      throw new Error("network down");
    };

    const res = await sendDeliverCallback(9703);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.show_alert).toBe(true);
    expect(updatedLogs[0]?.patch.error).toBe(
      "PRICE_MISMATCH; alert: network down",
    );
  });

  it("renderOpsAlertMessage price_mismatch shablonini shaxsiy ma'lumotsiz chiqaradi", () => {
    const defaultMsg = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "price_mismatch",
        order_number: 1042,
        shop_slug: "namuna",
      },
      "https://sellera.uz",
    );
    expect(defaultMsg).toContain("#1042");
    expect(defaultMsg).toContain("(namuna)");
    expect(defaultMsg).toContain("Yetkazildi bosilganda");
    expect(defaultMsg).toContain("RUNBOOK: PRICE_MISMATCH");
    expect(defaultMsg).not.toContain("998");

    const deliverMsg = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "price_mismatch",
        action: "deliver",
        order_number: 1042,
        shop_slug: "namuna",
      },
      "https://sellera.uz",
    );
    expect(deliverMsg).toContain("Yetkazildi bosilganda");

    const confirmMsg = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "price_mismatch",
        action: "confirm",
        order_number: 1042,
        shop_slug: "namuna",
      },
      "https://sellera.uz",
    );
    expect(confirmMsg).toContain("Tasdiqlash bosilganda");
    expect(confirmMsg).not.toContain("Yetkazildi bosilganda");
    expect(confirmMsg).toContain("RUNBOOK: PRICE_MISMATCH");
  });

  it("isVisibleOrderEvent _arm hodisalarini yashiradi, null data va oddiy telegram_action ni qoldiradi", () => {
    expect(
      isVisibleOrderEvent({
        type: "telegram_action",
        data: { action: "deliver_arm", tg_id: 1001 },
      }),
    ).toBe(false);
    expect(
      isVisibleOrderEvent({
        type: "telegram_action",
        data: { action: "return_arm", tg_id: 1001 },
      }),
    ).toBe(false);
    expect(
      isVisibleOrderEvent({
        type: "telegram_action",
        data: { action: "call" },
      }),
    ).toBe(true);
    expect(
      isVisibleOrderEvent({
        type: "telegram_action",
        data: { action: "confirm" },
      }),
    ).toBe(true);
    expect(
      isVisibleOrderEvent({
        type: "fulfillment",
        data: null,
      }),
    ).toBe(true);
    expect(
      isVisibleOrderEvent({
        type: "stage",
        data: null,
      }),
    ).toBe(true);
  });
});
