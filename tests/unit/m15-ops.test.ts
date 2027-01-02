import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleTelegramOutbox,
  renderOpsAlertMessage,
  type OutboxRow,
  type TelegramOrderBundle,
} from "@/lib/outbox/handlers/telegram";
import { generateTelegramConnectCode } from "@/lib/telegram/connect-code";

function makeRow(overrides: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: 1,
    workspace_id: "ws-1",
    topic: "telegram.send",
    order_id: "ord-1",
    payload: {},
    dedupe_key: "tg:new:ord-1",
    status: "pending",
    attempts: 0,
    next_attempt_at: new Date().toISOString(),
    locked_until: null,
    last_error: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeBundle(telegramChatId: number | null): TelegramOrderBundle {
  return {
    workspace: { id: "ws-1", telegramChatId },
    order: {
      id: "ord-1",
      workspaceId: "ws-1",
      number: 1007,
      stage: "lead_captured",
      paymentStatus: "unpaid",
      fulfillmentStatus: "new",
      statusVersion: 0,
      paymentMethod: null,
      totalTiyin: 19900000n,
      paidTiyin: 0n,
      prepayTiyin: 0n,
      discountTiyin: 0n,
      customerName: "Ali",
      customerPhone: "998901234567",
      region: null,
      district: null,
      address: null,
      customerComment: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      utmContent: null,
      utmTerm: null,
      telegramMessageId: null,
      createdAt: new Date().toISOString(),
    },
    productTitle: "Soat",
    offerTitle: "1 dona",
    auditEvents: [],
    sendOutboxStatus: "pending",
  };
}

describe("M15 — Telegram retry on missing chat, ops alerts & connect code", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("closes the row as no_chat when workspace chat_id is null (M33)", async () => {
    const res = await handleTelegramOutbox(makeRow(), {
      store: {
        getOrderBundle: async () => makeBundle(null),
        lockCardSend: async () => async () => undefined,
        setTelegramMessageId: async () => {},
      },
      now: () => Date.now(),
    });

    expect(res).toEqual({ outcome: "done", note: "no_chat" });
  });

  it("sends ops_alert to ops_chat_id and skips when ops_chat_id is null", async () => {
    const sendMessage = vi.fn(async () => ({ messageId: 1 }));
    const tgClient = {
      sendMessage,
      editMessageText: vi.fn(),
      answerCallbackQuery: vi.fn(),
    };

    const skipped = await handleTelegramOutbox(
      makeRow({
        order_id: null,
        payload: {
          kind: "ops_alert",
          alert: "lost_lead",
          order_number: 1012,
          shop_slug: "namuna",
        },
      }),
      {
        store: {
          getOpsChatId: async () => null,
          getOrderBundle: async () => null,
          lockCardSend: async () => async () => undefined,
          setTelegramMessageId: async () => {},
        },
        telegram: tgClient,
      },
    );
    expect(skipped).toEqual({ outcome: "done", note: "skipped" });
    expect(sendMessage).not.toHaveBeenCalled();

    const sent = await handleTelegramOutbox(
      makeRow({
        order_id: null,
        payload: {
          kind: "ops_alert",
          alert: "lost_lead",
          order_number: 1012,
          shop_slug: "namuna",
        },
      }),
      {
        store: {
          getOpsChatId: async () => -100999888,
          getOrderBundle: async () => null,
          lockCardSend: async () => async () => undefined,
          setTelegramMessageId: async () => {},
        },
        telegram: tgClient,
      },
    );
    expect(sent).toEqual({ outcome: "done" });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: -100999888,
        text: expect.stringContaining("#1012"),
      }),
    );
  });

  it("renders ops alert messages without personal data", () => {
    const msg = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "abandon_slow",
        order_number: 1015,
        shop_slug: "test-mahsulot",
        delay_sec: 370,
      },
      "https://sellera.uz",
    );
    expect(msg).toContain("#1015");
    expect(msg).toContain("6 daq 10 s");
    expect(msg).toContain("https://sellera.uz/admin/orders/1015");
  });

  it("regenerates workspace connect code if random generator returns ops_ prefix", () => {
    let calls = 0;
    const code = generateTelegramConnectCode(() => {
      calls += 1;
      return calls === 1 ? "ops_collision12" : "valid_ws_code1";
    });
    expect(calls).toBe(2);
    expect(code).toBe("valid_ws_code1");
    expect(code.startsWith("ops_")).toBe(false);
  });
});
