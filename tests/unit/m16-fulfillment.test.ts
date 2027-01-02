import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertTransition,
  canTransition,
  InvalidTransitionError,
} from "@/lib/orders/transitions";
import {
  buildOrderKeyboard,
  renderOrderMessage,
  type RenderOrderMessageInput,
} from "@/lib/telegram/render";
import {
  handleCapiOutbox,
  type CapiHandlerStore,
  type CapiOrderBundle,
} from "@/lib/outbox/handlers/capi";
import type { OutboxRow } from "@/lib/outbox/handlers/telegram";
import { applyAdminFulfillmentAction } from "@/lib/admin/mutations";

const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
const fastPathCalls: string[] = [];

let orderSelectResult: {
  id: string;
  stage: string;
  fulfillment_status: string;
  status_version: number;
} | null = {
  id: "11111111-1111-4111-8111-111111111111",
  stage: "placed",
  fulfillment_status: "confirmed",
  status_version: 0,
};

let rpcHandler: (
  fn: string,
  params: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }> = async () => ({
  data: [],
  error: null,
});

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
          update: () => ({
            eq: async () => ({ error: null }),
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
                  telegram_chat_id: -10016000,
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
                  data: orderSelectResult,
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
      return rpcHandler(fn, params);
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

function baseRenderInput(
  overrides: Partial<RenderOrderMessageInput> = {},
): RenderOrderMessageInput {
  return {
    orderId: "11111111-1111-4111-8111-111111111111",
    orderNumber: 1042,
    stage: "placed",
    paymentStatus: "unpaid",
    fulfillmentStatus: "confirmed",
    statusVersion: 0,
    paymentMethod: "cod",
    customerName: "Alisher",
    customerPhone: "998901234567",
    productTitle: "Aqlli soat",
    offerTitle: "1 dona",
    totalTiyin: "22900000",
    createdAt: "2026-12-14T09:00:00.000Z",
    ...overrides,
  };
}

describe("M16 — COD fulfillment yakuni", () => {
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  beforeEach(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "test-secret";
    rpcCalls.length = 0;
    fastPathCalls.length = 0;
    orderSelectResult = {
      id: "11111111-1111-4111-8111-111111111111",
      stage: "placed",
      fulfillment_status: "confirmed",
      status_version: 0,
    };
  });

  afterEach(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
  });

  it("transitions.ts allows confirmed->shipped, shipped->delivered/returned, rejects invalid", () => {
    expect(canTransition("fulfillment_status", "confirmed", "shipped")).toBe(true);
    expect(canTransition("fulfillment_status", "confirmed", "cancelled")).toBe(true);
    expect(canTransition("fulfillment_status", "shipped", "delivered")).toBe(true);
    expect(canTransition("fulfillment_status", "shipped", "returned")).toBe(true);

    expect(canTransition("fulfillment_status", "shipped", "cancelled")).toBe(false);
    expect(canTransition("fulfillment_status", "new", "shipped")).toBe(false);
    expect(canTransition("fulfillment_status", "delivered", "returned")).toBe(false);
    expect(canTransition("fulfillment_status", "returned", "delivered")).toBe(false);

    expect(() =>
      assertTransition("fulfillment_status", "shipped", "cancelled"),
    ).toThrow(InvalidTransitionError);
  });

  it("buildOrderKeyboard and renderOrderMessage handle confirmed, shipped, delivered, returned and hide _arm events", () => {
    const id = "11111111-1111-4111-8111-111111111111";

    expect(buildOrderKeyboard(id, "confirmed", 0).inline_keyboard).toEqual([
      [
        { text: "🚚 Jo'natildi", callback_data: `ship:${id}:v0` },
        { text: "❌ Bekor", callback_data: `cancel:${id}:v0` },
      ],
    ]);
    expect(buildOrderKeyboard(id, "shipped", 0).inline_keyboard).toEqual([
      [
        { text: "📬 Yetkazildi", callback_data: `deliver:${id}:v0` },
        { text: "↩️ Qaytdi", callback_data: `return:${id}:v0` },
      ],
    ]);
    expect(buildOrderKeyboard(id, "delivered", 0).inline_keyboard).toEqual([]);
    expect(buildOrderKeyboard(id, "returned", 0).inline_keyboard).toEqual([]);

    const shippedMsg = renderOrderMessage(
      baseRenderInput({
        fulfillmentStatus: "shipped",
        auditEvents: [
          {
            type: "telegram_action",
            toValue: "shipped",
            actor: "telegram:Op1",
            createdAt: "2026-12-14T10:00:00.000Z",
            data: { action: "deliver_arm", tg_id: 1001 },
          },
          {
            type: "fulfillment",
            toValue: "shipped",
            actor: "telegram:Op1",
            createdAt: "2026-12-14T09:30:00.000Z",
          },
        ],
      }),
    );
    expect(shippedMsg.text).toContain("<b>🚚 Jo'natildi #1042</b>");
    expect(shippedMsg.text).toContain("🚚 Jo'natdi: Op1");
    expect(shippedMsg.text).not.toContain("Qo'ng'iroq qildi");

    const deliveredMsg = renderOrderMessage(
      baseRenderInput({
        paymentStatus: "paid",
        fulfillmentStatus: "delivered",
      }),
    );
    expect(deliveredMsg.text).toContain("<b>📬 Yetkazildi, pul olindi #1042</b>");

    const returnedMsg = renderOrderMessage(
      baseRenderInput({ fulfillmentStatus: "returned" }),
    );
    expect(returnedMsg.text).toContain("<b>↩️ Qaytdi #1042</b>");
  });

  it("webhook handles ship, deliver(arm), deliver(confirmed), return(arm), PAYMENT_IN_PROGRESS, and invalid stage", async () => {
    const { POST } = await import("@/app/api/webhooks/telegram/route");

    async function sendCallback(data: string, updateId = 9001) {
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
            message: { message_id: 10, chat: { id: -10016000 } },
            data,
          },
        }),
      });
      return POST(req);
    }

    const orderId = "11111111-1111-4111-8111-111111111111";

    // 1) ship
    rpcHandler = async () => ({
      data: [{ changed: true, duplicate: false, armed: false }],
      error: null,
    });
    const shipRes = await sendCallback(`ship:${orderId}:v0`, 9001);
    const shipJson = await shipRes.json();
    expect(shipJson.text).toContain("jo'natildi");
    expect(rpcCalls[0]?.fn).toBe("apply_operator_action");
    expect(rpcCalls[0]?.params.p_actor_tg_id).toBe(777);
    expect(fastPathCalls).toEqual([orderId]);

    // 2) deliver arm -> show_alert: true, no fastPath
    orderSelectResult = {
      id: orderId,
      stage: "placed",
      fulfillment_status: "shipped",
      status_version: 0,
    };
    fastPathCalls.length = 0;
    rpcHandler = async () => ({
      data: [{ changed: false, duplicate: false, armed: true }],
      error: null,
    });
    const armRes = await sendCallback(`deliver:${orderId}:v0`, 9002);
    const armJson = await armRes.json();
    expect(armJson.show_alert).toBe(true);
    expect(armJson.text).toContain("30 soniya");
    expect(fastPathCalls).toEqual([]);

    // 3) PAYMENT_IN_PROGRESS -> show_alert: true
    rpcHandler = async () => ({
      data: null,
      error: { message: "PAYMENT_IN_PROGRESS" },
    });
    const busyRes = await sendCallback(`deliver:${orderId}:v0`, 9003);
    const busyJson = await busyRes.json();
    expect(busyJson.show_alert).toBe(true);
    expect(busyJson.text).toContain("Onlayn to'lov");

    // 4) Non-placed stage -> invalidTransition
    orderSelectResult = {
      id: orderId,
      stage: "lead_captured",
      fulfillment_status: "confirmed",
      status_version: 0,
    };
    const badRes = await sendCallback(`ship:${orderId}:v0`, 9004);
    const badJson = await badRes.json();
    expect(badJson.text).toContain("joriy holatida");
  });

  it("CAPI Purchase sends payment_method='cod' only when payload has payment_method='cod' and uses delivered_at event_time", async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    const upserts: Array<{ status: string; eventTimeIso: string }> = [];

    const makeBundle = (paymentStatus: "paid" | "unpaid"): CapiOrderBundle => ({
      workspace: { id: "ws-1", metaPixelId: "123456789012345" },
      integration: {
        config: { currency: "USD", usd_rate_uzs: 12500 },
        accessToken: "token-123",
      },
      order: {
        id: "11111111-1111-4111-8111-111111111111",
        workspaceId: "ws-1",
        customerId: "cust-1",
        productId: "prod-1",
        paymentStatus,
        subtotalTiyin: "20000000",
        prepayTiyin: "0",
        paidTiyin: paymentStatus === "paid" ? "22900000" : "0",
        totalTiyin: "22900000",
        customerName: "Ali",
        customerPhone: "998901234567",
        clientIp: null,
        clientUserAgent: null,
        landingUrl: null,
        fbclid: null,
        fbc: null,
        fbp: null,
        createdAt: "2026-12-01T10:00:00.000Z", // 13 kun oldin, lekin event_time = delivered_at
      },
    });

    const deliveredSec = Math.floor(
      Date.parse("2026-12-14T10:00:00.000Z") / 1000,
    );

    const storePaid: CapiHandlerStore = {
      getCapiOrderBundle: async () => makeBundle("paid"),
      getExistingCapiEvent: async () => null,
      upsertCapiEvent: async (input) => {
        upserts.push({ status: input.status, eventTimeIso: input.eventTimeIso });
      },
    };

    const rowCod: OutboxRow = {
      id: 1,
      workspace_id: "ws-1",
      topic: "capi.send",
      order_id: "11111111-1111-4111-8111-111111111111",
      dedupe_key: "capi:Purchase:11111111-1111-4111-8111-111111111111",
      status: "processing",
      next_attempt_at: "2026-12-14T10:00:00.000Z",
      locked_until: null,
      last_error: null,
      payload: {
        order_id: "11111111-1111-4111-8111-111111111111",
        event_name: "Purchase",
        event_time: deliveredSec,
        payment_method: "cod",
      },
      attempts: 0,
      created_at: "2026-12-14T10:00:00.000Z",
    };

    const resCod = await handleCapiOutbox(rowCod, {
      store: storePaid,
      now: () => Date.parse("2026-12-14T10:01:00.000Z"),
      fetchImpl: (async (_url, init) => {
        sentPayloads.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ events_received: 1, fbtrace_id: "fb-1" }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    expect(resCod).toEqual({ outcome: "done" });
    const eventSent = (sentPayloads[0]?.data as Array<Record<string, unknown>>)[0];
    expect(eventSent?.event_time).toBe(deliveredSec);
    expect((eventSent?.custom_data as Record<string, unknown>)?.payment_method).toBe("cod");
    expect(upserts[0]?.status).toBe("sent");

    // Online Purchase (without payment_method in payload) should NOT include payment_method
    sentPayloads.length = 0;
    const rowOnline: OutboxRow = {
      ...rowCod,
      payload: {
        order_id: rowCod.order_id,
        event_name: "Purchase",
        event_time: deliveredSec,
      },
    };
    await handleCapiOutbox(rowOnline, {
      store: storePaid,
      now: () => Date.parse("2026-12-14T10:01:00.000Z"),
      fetchImpl: (async (_url, init) => {
        sentPayloads.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ events_received: 1, fbtrace_id: "fb-2" }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    const onlineEvent = (sentPayloads[0]?.data as Array<Record<string, unknown>>)[0];
    expect((onlineEvent?.custom_data as Record<string, unknown>)?.payment_method).toBeUndefined();

    // Unpaid COD Purchase -> skipped:unpaid_purchase
    const storeUnpaid: CapiHandlerStore = {
      ...storePaid,
      getCapiOrderBundle: async () => makeBundle("unpaid"),
    };
    const resUnpaid = await handleCapiOutbox(rowCod, {
      store: storeUnpaid,
      now: () => Date.parse("2026-12-14T10:01:00.000Z"),
    });
    expect(resUnpaid).toEqual({ outcome: "done", note: "skipped:unpaid_purchase" });
  });

  it("applyAdminFulfillmentAction calls RPC with admin:<email>, null tg_id, and writes audit log", async () => {
    const auditLogs: Array<Record<string, unknown>> = [];
    const mockDb = {
      rpc: async () => ({
        data: [
          {
            changed: true,
            duplicate: false,
            armed: false,
            from_status: "shipped",
            to_status: "delivered",
            payment_status: "paid",
          },
        ],
        error: null,
      }),
      from: (table: string) => {
        if (table === "admin_audit_log") {
          return {
            insert: async (row: Record<string, unknown>) => {
              auditLogs.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    } as never;

    const res = await applyAdminFulfillmentAction(mockDb, {
      workspaceId: "22222222-2222-4222-8222-222222222222",
      orderId: "11111111-1111-4111-8111-111111111111",
      action: "deliver",
      adminEmail: "founder@sellera.uz",
    });

    expect(res).toEqual({
      ok: true,
      changed: true,
      fromStatus: "shipped",
      toStatus: "delivered",
      paymentStatus: "paid",
    });
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]?.action).toBe("order.fulfillment.deliver");
    expect(auditLogs[0]?.actor_email).toBe("founder@sellera.uz");
  });
});
