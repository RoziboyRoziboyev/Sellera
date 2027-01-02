import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOperatorCodCount } from "@/lib/admin/pilot";
import { assertTransition } from "@/lib/orders/transitions";
import { renderOrderMessage } from "@/lib/telegram/render";

const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
const updatedLogs: Array<{ id: number; patch: Record<string, unknown> }> = [];
const fastPathCalls: string[] = [];

let mockOrderStage = "abandoned";
let mockFulfillmentStatus = "new";
let applyActionImpl: () => Promise<{
  data: unknown;
  error: { message: string } | null;
}> = async () => ({
  data: [
    {
      changed: true,
      duplicate: false,
      from_status: "new",
      to_status: "confirmed",
      stage: "placed",
      payment_status: "unpaid",
    },
  ],
  error: null,
});

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from: (table: string) => {
      if (table === "webhook_logs") {
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({ data: { id: 10 }, error: null }),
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
                  telegram_chat_id: -10025000,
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
                    stage: mockOrderStage,
                    fulfillment_status: mockFulfillmentStatus,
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
        return applyActionImpl();
      }
      if (fn === "enqueue_ops_alert") {
        return { data: true, error: null };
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

describe("M25 — Operator COD tasdig'i", () => {
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  beforeEach(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "test-secret";
    rpcCalls.length = 0;
    updatedLogs.length = 0;
    fastPathCalls.length = 0;
    mockOrderStage = "abandoned";
    mockFulfillmentStatus = "new";
    applyActionImpl = async () => ({
      data: [
        {
          changed: true,
          duplicate: false,
          from_status: "new",
          to_status: "confirmed",
          stage: "placed",
          payment_status: "unpaid",
        },
      ],
      error: null,
    });
  });

  afterEach(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
  });

  async function sendConfirmCallback(updateId = 92501) {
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
          from: { id: 777, first_name: "Op1" },
          message: { message_id: 25, chat: { id: -10025000 } },
          data: "confirm:11111111-1111-4111-8111-111111111111:v0",
        },
      }),
    });
    return POST(req);
  }

  it("payment_started holatida confirm RPC chaqirmasdan 200 + show_alert qaytaradi", async () => {
    mockOrderStage = "payment_started";
    const res = await sendConfirmCallback(92501);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.method).toBe("answerCallbackQuery");
    expect(body.show_alert).toBe(true);
    expect(body.text).toContain("15 daqiqa kuting");
    expect(rpcCalls).toHaveLength(0);
  });

  it("poygada RPC PAYMENT_IN_PROGRESS qaytarsa 200 + show_alert qaytaradi (500 emas)", async () => {
    mockOrderStage = "abandoned";
    applyActionImpl = async () => ({
      data: null,
      error: { message: "PAYMENT_IN_PROGRESS" },
    });
    const res = await sendConfirmCallback(92502);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.show_alert).toBe(true);
    expect(body.text).toContain("15 daqiqa kuting");
    expect(rpcCalls.map((c) => c.fn)).toEqual(["apply_operator_action"]);
  });

  it("RPC ALREADY_PAID_PARTIAL qaytarsa 200 + umumiy xato va ops alert chaqirilmaydi", async () => {
    applyActionImpl = async () => ({
      data: null,
      error: { message: "ALREADY_PAID_PARTIAL" },
    });
    const res = await sendConfirmCallback(92503);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.show_alert).toBe(true);
    expect(body.text).toContain("to'lov holatini tekshiring");
    expect(rpcCalls.map((c) => c.fn)).toEqual(["apply_operator_action"]);
    expect(updatedLogs[0]?.patch.error).toBe("ALREADY_PAID_PARTIAL");
  });

  it("RPC PRICE_MISMATCH qaytarsa 200 + show_alert va enqueue_ops_alert(p_action: 'confirm') chaqiradi", async () => {
    applyActionImpl = async () => ({
      data: null,
      error: { message: "PRICE_MISMATCH" },
    });
    const res = await sendConfirmCallback(92504);
    expect(res.status).toBe(200);
    const body = await res.json();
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
      p_action: "confirm",
    });
    expect(updatedLogs[0]?.patch.error).toBe("PRICE_MISMATCH");
  });

  it("abandoned holatida confirm muvaffaqiyatli o'tadi va fast path ishga tushadi", async () => {
    mockOrderStage = "abandoned";
    const res = await sendConfirmCallback(92505);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toBe("✅ Buyurtma tasdiqlandi");
    expect(rpcCalls[0]?.fn).toBe("apply_operator_action");
    expect(fastPathCalls).toEqual(["11111111-1111-4111-8111-111111111111"]);
  });

  it("renderOrderMessage tasdiqdan keyin COD sarlavhasi, yangilangan summa va manzilsiz chiqaradi", () => {
    const rendered = renderOrderMessage({
      orderId: "11111111-1111-4111-8111-111111111111",
      orderNumber: 1055,
      stage: "placed",
      paymentMethod: "cod",
      paymentStatus: "unpaid",
      fulfillmentStatus: "confirmed",
      statusVersion: 0,
      customerName: "Ali",
      customerPhone: "998901234567",
      productTitle: "Aqlli soat",
      offerTitle: "1 dona",
      totalTiyin: "23000000",
      region: null,
      district: null,
      address: null,
      createdAt: "2026-12-19T10:00:00.000Z",
    });

    expect(rendered.text).toContain("📦 COD buyurtma #1055");
    expect(rendered.text).not.toContain("🔴");
    expect(rendered.text).toContain("💰 230 000 so'm");
    expect(rendered.text).toContain("📍 Manzil kiritilmagan");
    const buttons = rendered.replyMarkup.inline_keyboard.flat();
    expect(buttons.some((b) => b.text.includes("Jo'natildi"))).toBe(true);
  });

  it("transitions.ts lead_captured, checkout_opened, abandoned -> placed ruxsat beradi", () => {
    expect(() => assertTransition("stage", "lead_captured", "placed")).not.toThrow();
    expect(() => assertTransition("stage", "checkout_opened", "placed")).not.toThrow();
    expect(() => assertTransition("stage", "abandoned", "placed")).not.toThrow();
    expect(() => assertTransition("fulfillment_status", "new", "confirmed")).not.toThrow();
  });

  it("getOperatorCodCount order_events + orders!inner bo'yicha exact head count so'raydi", async () => {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const chain = {
      select: (...args: unknown[]) => {
        calls.push({ method: "select", args });
        return chain;
      },
      eq: (...args: unknown[]) => {
        calls.push({ method: "eq", args });
        return chain;
      },
      contains: (...args: unknown[]) => {
        calls.push({ method: "contains", args });
        return chain;
      },
      gte: (...args: unknown[]) => {
        calls.push({ method: "gte", args });
        return chain;
      },
      lt: async (...args: unknown[]) => {
        calls.push({ method: "lt", args });
        return { count: 4, error: null };
      },
    };
    const mockDb = {
      from: (table: string) => {
        calls.push({ method: "from", args: [table] });
        return chain;
      },
    };

    const count = await getOperatorCodCount(mockDb as never, {
      workspaceId: "ws-1",
      fromIso: "2026-12-01T00:00:00.000Z",
      toIso: "2026-12-19T00:00:00.000Z",
    });

    expect(count).toBe(4);
    expect(calls).toEqual([
      { method: "from", args: ["order_events"] },
      { method: "select", args: ["id, orders!inner(id)", { count: "exact", head: true }] },
      { method: "eq", args: ["workspace_id", "ws-1"] },
      { method: "eq", args: ["type", "stage"] },
      { method: "eq", args: ["to_value", "placed"] },
      { method: "contains", args: ["data", { via: "operator" }] },
      { method: "gte", args: ["orders.created_at", "2026-12-01T00:00:00.000Z"] },
      { method: "lt", args: ["orders.created_at", "2026-12-19T00:00:00.000Z"] },
    ]);
  });
});
