import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const insertedWebhookLogs: Array<Record<string, unknown>> = [];
const updatedWebhookLogs: Array<{ id: number; patch: Record<string, unknown> }> = [];
const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

let workspaceSelectResult: { id: string; telegram_chat_id: number } | null = {
  id: "22222222-2222-4222-8222-222222222222",
  telegram_chat_id: -100999888,
};
let orderSelectResult: { id: string; fulfillment_status: string } | null = {
  id: "11111111-1111-4111-8111-111111111111",
  fulfillment_status: "new",
};
let rpcResponseByFn: Record<string, unknown> = {};

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from: (table: string) => {
      if (table === "webhook_logs") {
        return {
          insert: (payload: Record<string, unknown>) => {
            insertedWebhookLogs.push(payload);
            return {
              select: () => ({
                single: async () => ({
                  data: { id: insertedWebhookLogs.length },
                  error: null,
                }),
              }),
            };
          },
          update: (patch: Record<string, unknown>) => ({
            eq: async (_col: string, id: number) => {
              updatedWebhookLogs.push({ id, patch });
              return { error: null };
            },
          }),
        };
      }
      if (table === "workspaces") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: workspaceSelectResult, error: null }),
            }),
          }),
        };
      }
      if (table === "orders") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: orderSelectResult, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      return { data: rpcResponseByFn[fn] ?? [], error: null };
    },
  }),
}));

import { POST as webhookPost } from "@/app/api/webhooks/telegram/route";

describe("POST /api/webhooks/telegram", () => {
  beforeEach(() => {
    insertedWebhookLogs.length = 0;
    updatedWebhookLogs.length = 0;
    rpcCalls.length = 0;
    workspaceSelectResult = {
      id: "22222222-2222-4222-8222-222222222222",
      telegram_chat_id: -100999888,
    };
    orderSelectResult = {
      id: "11111111-1111-4111-8111-111111111111",
      fulfillment_status: "new",
    };
    rpcResponseByFn = {};
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "wh-secret-test-123456");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("logs raw webhook without secret headers and returns 401 on invalid secret", async () => {
    const res = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "invalid-secret",
          authorization: "Bearer should-strip",
        },
        body: JSON.stringify({ update_id: 100 }),
      }),
    );

    expect(res.status).toBe(401);
    expect(insertedWebhookLogs).toHaveLength(1);
    expect(insertedWebhookLogs[0]?.signature_ok).toBe(false);
    const loggedHeaders = insertedWebhookLogs[0]?.headers as Record<string, string>;
    expect(loggedHeaders["x-telegram-bot-api-secret-token"]).toBeUndefined();
    expect(loggedHeaders.authorization).toBeUndefined();
    expect(rpcCalls).toHaveLength(0);
  });

  it("connects workspace group on /start <code> atomically with update_id", async () => {
    rpcResponseByFn.telegram_connect = [
      {
        workspace_id: "22222222-2222-4222-8222-222222222222",
        workspace_name: "Test do'kon",
        changed: true,
        duplicate: false,
      },
    ];

    const res = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 2001,
          message: {
            message_id: 5,
            chat: { id: -100999888, type: "supergroup" },
            text: "/start abcdef1234",
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { method?: string; text?: string };
    expect(json.method).toBe("sendMessage");
    expect(json.text).toContain("Test do'kon");
    expect(rpcCalls).toEqual([
      {
        fn: "telegram_connect",
        params: {
          p_code: "abcdef1234",
          p_chat_id: -100999888,
          p_update_id: 2001,
        },
      },
    ]);
  });

  it("applies callback_query action atomically and handles duplicate update_id", async () => {
    rpcResponseByFn.apply_telegram_action = [
      {
        changed: true,
        duplicate: false,
        from_status: "new",
        to_status: "confirmed",
        stage: "lead_captured",
        payment_status: "unpaid",
      },
    ];

    const res = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 3001,
          callback_query: {
            id: "cq-1",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: "confirm:11111111-1111-4111-8111-111111111111",
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-1",
      text: "✅ Buyurtma tasdiqlandi",
    });
    expect(rpcCalls).toContainEqual({
      fn: "apply_telegram_action",
      params: {
        p_workspace_id: "22222222-2222-4222-8222-222222222222",
        p_order_id: "11111111-1111-4111-8111-111111111111",
        p_action: "confirm",
        p_actor: "telegram:Dilshod",
        p_update_id: 3001,
      },
    });

    // Takroriy update_id
    rpcResponseByFn.apply_telegram_action = [
      { changed: false, duplicate: true },
    ];
    const dupRes = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 3001,
          callback_query: {
            id: "cq-1",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: "confirm:11111111-1111-4111-8111-111111111111",
          },
        }),
      }),
    );
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-1",
    });
  });

  it("handles group migration to supergroup", async () => {
    rpcResponseByFn.telegram_migrate_chat = [
      {
        workspace_id: "22222222-2222-4222-8222-222222222222",
        changed: true,
        duplicate: false,
      },
    ];

    const res = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 4001,
          message: {
            chat: { id: -555111, type: "group" },
            migrate_to_chat_id: -100555111,
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, migrated: true });
  });

  it("rejects connecting a Telegram group that is already linked to another workspace", async () => {
    rpcResponseByFn.telegram_connect = [
      {
        workspace_id: null,
        workspace_name: null,
        changed: false,
        duplicate: false,
        already_connected: true,
      },
    ];

    const res = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 4002,
          message: {
            message_id: 9,
            chat: { id: -100999888, type: "supergroup" },
            text: "/start somecode123",
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      method: "sendMessage",
      chat_id: -100999888,
      text: "❌ Bu guruh boshqa do'konga ulangan.",
    });
  });

  it("blocks cancelling a shipped order and returns friendly answerCallbackQuery", async () => {
    orderSelectResult = {
      id: "11111111-1111-4111-8111-111111111111",
      fulfillment_status: "shipped",
    };

    const res = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 4003,
          callback_query: {
            id: "cq-shipped",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: "cancel:11111111-1111-4111-8111-111111111111",
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-shipped",
      text: "Buyurtmaning joriy holatida bu amalni bajarib bo'lmaydi.",
    });
    expect(rpcCalls).toHaveLength(0);
  });
});
