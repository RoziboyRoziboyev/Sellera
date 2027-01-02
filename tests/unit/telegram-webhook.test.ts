import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const insertedWebhookLogs: Array<Record<string, unknown>> = [];
const updatedWebhookLogs: Array<{ id: number; patch: Record<string, unknown> }> = [];
const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

let workspaceSelectResult: { id: string; telegram_chat_id: number } | null = {
  id: "22222222-2222-4222-8222-222222222222",
  telegram_chat_id: -100999888,
};
let orderSelectResult: {
  id: string;
  stage?: string;
  fulfillment_status: string;
  status_version: number;
} | null = {
  id: "11111111-1111-4111-8111-111111111111",
  stage: "lead_captured",
  fulfillment_status: "new",
  status_version: 0,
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
      const entry = rpcResponseByFn[fn];
      if (entry && typeof entry === "object" && "__error" in entry) {
        return {
          data: null,
          error: { message: String((entry as { __error: string }).__error) },
        };
      }
      return { data: entry ?? [], error: null };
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
      stage: "lead_captured",
      fulfillment_status: "new",
      status_version: 0,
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

  it("imzosiz katta tanani to'liq yozmaydi va 401 qaytaradi", async () => {
    const res = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        body: JSON.stringify({ update_id: 1, junk: "x".repeat(1_000_000) }),
      }),
    );
    expect(res.status).toBe(401);
    expect(insertedWebhookLogs[0]?.body).toMatchObject({ truncated: true });
    expect(JSON.stringify(insertedWebhookLogs[0]).length).toBeLessThan(5000);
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
    rpcResponseByFn.apply_operator_action = [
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
            data: "confirm:11111111-1111-4111-8111-111111111111:v0",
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
      fn: "apply_operator_action",
      params: {
        p_workspace_id: "22222222-2222-4222-8222-222222222222",
        p_order_id: "11111111-1111-4111-8111-111111111111",
        p_action: "confirm",
        p_actor: "telegram:Dilshod",
        p_expected_version: 0,
        p_update_id: 3001,
      },
    });

    // Takroriy update_id
    rpcResponseByFn.apply_operator_action = [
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
            data: "confirm:11111111-1111-4111-8111-111111111111:v0",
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
      status_version: 0,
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
            data: "cancel:11111111-1111-4111-8111-111111111111:v0",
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

  it("eskirgan yoki versiyasiz karta: amal bajarilmaydi, karta yangilanadi", async () => {
    const { POST } = await import("@/app/api/webhooks/telegram/route");
    const orderId = "11111111-1111-4111-8111-111111111111";
    orderSelectResult = { id: orderId, stage: "placed", fulfillment_status: "new", status_version: 2 };
    rpcResponseByFn.apply_operator_action = [{ changed: false, duplicate: false, armed: false, stale: true }];
    const buttons = ["call", "confirm", "cancel", "back", "ship", "deliver", "return"];
    const stale = [
      ...buttons.flatMap((b) => [`${b}:${orderId}`, `${b}:${orderId}:v0`]),
      `cxr:${orderId}:other`,
      `cxr:${orderId}:other:v1`,
    ];
    for (const [i, data] of stale.entries()) {
      rpcCalls.length = 0;
      const res = await POST(
        new Request("https://sellera.uz/api/webhooks/telegram", {
          method: "POST",
          headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "wh-secret-test-123456" },
          body: JSON.stringify({
            update_id: 7100 + i,
            callback_query: { id: "cq-stale", from: { id: 1 }, message: { chat: { id: -100999888 } }, data },
          }),
        }),
      );
      expect(((await res.json()) as { text: string }).text, data).toContain("karta eskirgan");
      expect(rpcCalls, data).toHaveLength(1);
      expect(rpcCalls[0]).toMatchObject({
        fn: "apply_operator_action",
        params: { p_expected_version: data.includes(":v") ? Number(data.at(-1)) : null, p_update_id: 7100 + i },
      });
    }

    // Tekshiruvdan keyin o'zgargan: versiya mos ko'ringan, baza esa stale dedi
    rpcCalls.length = 0;
    const raced = await POST(
      new Request("https://sellera.uz/api/webhooks/telegram", {
        method: "POST",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "wh-secret-test-123456" },
        body: JSON.stringify({
          update_id: 7200,
          callback_query: { id: "cq-race", from: { id: 1 }, message: { chat: { id: -100999888 } }, data: `cxr:${orderId}:other:v2` },
        }),
      }),
    );
    expect(((await raced.json()) as { text: string }).text).toContain("karta eskirgan");
  });

  it("handles cancel -> cancel_ask, cxr -> cancel with reason, back -> cancel_back, invalid cxr, and INVALID_CANCEL_REASON as 200", async () => {
    const orderId = "11111111-1111-4111-8111-111111111111";
    rpcResponseByFn.apply_operator_action = [
      { changed: true, duplicate: false, from_status: "new", to_status: "new" },
    ];

    const askRes = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 5001,
          callback_query: {
            id: "cq-ask",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: `cancel:${orderId}:v0`,
          },
        }),
      }),
    );
    expect(askRes.status).toBe(200);
    expect(await askRes.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-ask",
      text: "Sababni tanlang",
    });
    expect(rpcCalls.at(-1)).toEqual({
      fn: "apply_operator_action",
      params: {
        p_workspace_id: "22222222-2222-4222-8222-222222222222",
        p_order_id: orderId,
        p_action: "cancel_ask",
        p_actor: "telegram:Dilshod",
        p_expected_version: 0,
        p_update_id: 5001,
      },
    });

    const backRes = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 5002,
          callback_query: {
            id: "cq-back",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: `back:${orderId}:v0`,
          },
        }),
      }),
    );
    expect(backRes.status).toBe(200);
    expect(await backRes.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-back",
      text: "Orqaga qaytildi",
    });
    expect(rpcCalls.at(-1)?.params.p_action).toBe("cancel_back");

    const badReasonRes = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 5003,
          callback_query: {
            id: "cq-bad",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: `cxr:${orderId}:bogus_reason:v0`,
          },
        }),
      }),
    );
    expect(badReasonRes.status).toBe(200);
    expect(await badReasonRes.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-bad",
      text: "Noto'g'ri tugma ma'lumoti",
    });
    expect(rpcCalls).toHaveLength(2);

    rpcResponseByFn.apply_operator_action = [
      { changed: true, duplicate: false, from_status: "new", to_status: "cancelled" },
    ];
    const reasonRes = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 5004,
          callback_query: {
            id: "cq-cxr",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: `cxr:${orderId}:no_answer:v0`,
          },
        }),
      }),
    );
    expect(reasonRes.status).toBe(200);
    expect(await reasonRes.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-cxr",
      text: "❌ Buyurtma bekor qilindi",
    });
    expect(rpcCalls.at(-1)).toEqual({
      fn: "apply_operator_action",
      params: {
        p_workspace_id: "22222222-2222-4222-8222-222222222222",
        p_order_id: orderId,
        p_action: "cancel",
        p_actor: "telegram:Dilshod",
        p_expected_version: 0,
        p_update_id: 5004,
        p_cancel_reason: "no_answer",
      },
    });

    rpcResponseByFn.apply_operator_action = {
      __error: "INVALID_CANCEL_REASON",
    };
    const errRes = await webhookPost(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
        },
        body: JSON.stringify({
          update_id: 5005,
          callback_query: {
            id: "cq-err",
            from: { id: 42, first_name: "Dilshod" },
            message: { message_id: 77, chat: { id: -100999888 } },
            data: `cxr:${orderId}:other:v0`,
          },
        }),
      }),
    );
    expect(errRes.status).toBe(200);
    expect(await errRes.json()).toEqual({
      method: "answerCallbackQuery",
      callback_query_id: "cq-err",
      text: "Bekor qilish sababi noto'g'ri",
    });
  });

  it("shaxsiy chatdagi kontakt raqamni tasdiqlaydi, jurnalga telefon yozilmaydi (M32)", async () => {
    rpcResponseByFn.verify_signup_contact = "ok";
    const send = (chat: Record<string, unknown>) =>
      webhookPost(
        new Request("http://localhost/api/webhooks/telegram", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": "wh-secret-test-123456",
          },
          body: JSON.stringify({
            update_id: 6001,
            message: {
              chat,
              from: { id: 42 },
              contact: { phone_number: "998901234567", user_id: 42 },
            },
          }),
        }),
      );

    const res = await send({ id: 42, type: "private" });
    expect(await res.json()).toMatchObject({ method: "sendMessage", chat_id: 42 });
    expect(rpcCalls.map((c) => c.fn)).toEqual(["verify_signup_contact"]);
    expect(JSON.stringify([insertedWebhookLogs, updatedWebhookLogs])).not.toContain(
      "998901234567",
    );

    // Guruhga tashlangan kontakt hech narsani tasdiqlamaydi
    await send({ id: -100999888, type: "supergroup" });
    expect(rpcCalls).toHaveLength(1);
  });
});
