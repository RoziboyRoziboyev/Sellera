import { describe, expect, it, vi } from "vitest";
import {
  createTelegramClient,
  TelegramApiError,
  type TelegramClient,
} from "@/lib/integrations/telegram";
import {
  handleTelegramOutbox,
  type OutboxRow,
  type TelegramHandlerStore,
  type TelegramOrderBundle,
} from "@/lib/outbox/handlers/telegram";

function makeBundle(
  overrides: {
    chatId?: number | null;
    telegramMessageId?: number | null;
    sendOutboxStatus?: string | null;
  } = {},
): TelegramOrderBundle {
  return {
    workspace: {
      id: "22222222-2222-4222-8222-222222222222",
      telegramChatId: "chatId" in overrides ? (overrides.chatId ?? null) : -100123456,
    },
    order: {
      id: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      number: 1042,
      stage: "lead_captured",
      paymentStatus: "unpaid",
      fulfillmentStatus: "new",
      statusVersion: 0,
      paymentMethod: null,
      totalTiyin: "19900000",
      paidTiyin: "0",
      prepayTiyin: "0",
      discountTiyin: "0",
      customerName: "Alisher",
      customerPhone: "998901234567",
      region: null,
      district: null,
      address: null,
      customerComment: null,
      utmSource: "fb",
      utmMedium: null,
      utmCampaign: "Watch",
      utmContent: null,
      utmTerm: null,
      telegramMessageId:
        "telegramMessageId" in overrides
          ? (overrides.telegramMessageId ?? null)
          : null,
      createdAt: "2026-12-06T09:35:00.000Z",
    },
    productTitle: "Ultra Watch 9",
    offerTitle: "1 dona",
    auditEvents: [],
    sendOutboxStatus:
      "sendOutboxStatus" in overrides
        ? (overrides.sendOutboxStatus ?? null)
        : "pending",
  };
}

function makeRow(overrides: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: 1,
    workspace_id: "22222222-2222-4222-8222-222222222222",
    topic: "telegram.send",
    order_id: "11111111-1111-4111-8111-111111111111",
    payload: { order_id: "11111111-1111-4111-8111-111111111111" },
    dedupe_key: "tg:new:11111111-1111-4111-8111-111111111111",
    status: "processing",
    attempts: 0,
    next_attempt_at: "2026-12-06T09:35:00.000Z",
    locked_until: "2026-12-06T09:36:00.000Z",
    last_error: null,
    created_at: "2026-12-06T09:35:00.000Z",
    ...overrides,
  };
}

function makeStore(bundle: TelegramOrderBundle | null): {
  store: TelegramHandlerStore;
  setTelegramMessageId: ReturnType<typeof vi.fn>;
} {
  const setTelegramMessageId = vi.fn().mockResolvedValue(undefined);
  return {
    store: {
      getOrderBundle: vi.fn().mockResolvedValue(bundle),
      setTelegramMessageId,
    },
    setTelegramMessageId,
  };
}

function makeMockTelegram(): TelegramClient & {
  sendMessage: ReturnType<typeof vi.fn>;
  editMessageText: ReturnType<typeof vi.fn>;
  answerCallbackQuery: ReturnType<typeof vi.fn>;
} {
  return {
    sendMessage: vi.fn().mockResolvedValue({ messageId: 777 }),
    editMessageText: vi.fn().mockResolvedValue({ edited: true, notModified: false }),
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
  };
}

describe("handleTelegramOutbox", () => {
  describe("karta yuborilayotganda buyurtma o'zgarsa (M69)", () => {
    const at = (version: number, over: Parameters<typeof makeBundle>[0] = { telegramMessageId: 5 }) => {
      const bundle = makeBundle(over);
      bundle.order.statusVersion = version;
      return bundle;
    };
    const run = (bundles: TelegramOrderBundle[], topic = "telegram.edit") => {
      const { store, setTelegramMessageId } = makeStore(null);
      const read = vi.mocked(store.getOrderBundle);
      bundles.forEach((b, i) => (i < bundles.length - 1 ? read.mockResolvedValueOnce(b) : read.mockResolvedValue(b)));
      const telegram = makeMockTelegram();
      const versions = (fn: ReturnType<typeof vi.fn>) =>
        fn.mock.calls.map(([arg]) => Number(/:v(\d+)"/.exec(JSON.stringify(arg.replyMarkup))![1]));
      return handleTelegramOutbox(makeRow({ topic }), { store, telegram }).then((res) => ({ res, telegram, versions, setTelegramMessageId }));
    };

    it("yangi holat bilan darhol qayta tahrirlaydi, o'zgarmagan bo'lsa bitta so'rov", async () => {
      const changed = await run([at(1), at(2), at(2)]);
      expect(changed.res).toEqual({ outcome: "done" });
      expect(changed.versions(changed.telegram.editMessageText)).toEqual([1, 2]);
      const same = await run([at(1), at(1)]);
      expect(same.telegram.editMessageText).toHaveBeenCalledTimes(1);
    });

    it("birinchi xabar paytida o'zgarsa yangi xabar emas, o'sha karta tahrirlanadi", async () => {
      const none = { telegramMessageId: null };
      const { res, telegram, versions, setTelegramMessageId } = await run([at(0, none), at(1, none), at(1, none)], "telegram.send");
      expect(res).toEqual({ outcome: "done" });
      expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(setTelegramMessageId).toHaveBeenCalledTimes(1);
      expect(telegram.editMessageText).toHaveBeenCalledWith(expect.objectContaining({ messageId: 777 }));
      expect(versions(telegram.editMessageText)).toEqual([1]);
    });

    it("to'xtovsiz o'zgarsa navbatga qaytadi, guruh almashsa to'xtaydi", async () => {
      const busy = await run([at(1), at(2), at(3), at(4)]);
      expect(busy.res).toMatchObject({ outcome: "retry", countAttempt: false });
      expect(busy.telegram.editMessageText).toHaveBeenCalledTimes(3);
      const moved = await run([at(1), at(2, { telegramMessageId: 5, chatId: -999 })]);
      expect(moved.res).toEqual({ outcome: "done" });
      expect(moved.telegram.editMessageText).toHaveBeenCalledTimes(1);
    });
  });

  it("closes the row without HTTP when workspace has no telegram_chat_id (M33)", async () => {
    for (const topic of ["telegram.send", "telegram.edit", "telegram.reply"] as const) {
      const { store } = makeStore(makeBundle({ chatId: null }));
      const telegram = makeMockTelegram();
      const res = await handleTelegramOutbox(makeRow({ topic }), { store, telegram });
      expect(res).toEqual({ outcome: "done", note: "no_chat" });
      expect(telegram.sendMessage).not.toHaveBeenCalled();
      expect(telegram.editMessageText).not.toHaveBeenCalled();
    }
  });

  it("sends message and saves telegram_message_id on telegram.send", async () => {
    const { store, setTelegramMessageId } = makeStore(makeBundle());
    const telegram = makeMockTelegram();

    const res = await handleTelegramOutbox(makeRow({ topic: "telegram.send" }), {
      store,
      telegram,
    });

    expect(res).toEqual({ outcome: "done" });
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(setTelegramMessageId).toHaveBeenCalledWith(
      "22222222-2222-4222-8222-222222222222",
      "11111111-1111-4111-8111-111111111111",
      777,
    );
  });

  it("does NOT defer edit/reply when telegram_message_id is null and send is done/dead/missing", async () => {
    for (const sendStatus of ["done", "dead", null] as const) {
      const { store, setTelegramMessageId } = makeStore(
        makeBundle({ telegramMessageId: null, sendOutboxStatus: sendStatus }),
      );
      const telegram = makeMockTelegram();

      const editRes = await handleTelegramOutbox(makeRow({ topic: "telegram.edit" }), {
        store,
        telegram,
      });
      expect(editRes).toEqual({ outcome: "done" });
      expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(setTelegramMessageId).toHaveBeenCalledTimes(1);

      const telegramReplyMock = makeMockTelegram();
      const replyRes = await handleTelegramOutbox(
        makeRow({
          topic: "telegram.reply",
          payload: { text: "🚨 Kech COD" },
        }),
        { store, telegram: telegramReplyMock },
      );
      expect(replyRes).toEqual({ outcome: "done" });
      expect(telegramReplyMock.sendMessage).toHaveBeenCalledWith({
        chatId: -100123456,
        text: "<b>#1042</b> — 🚨 Kech COD",
        parseMode: "HTML",
      });
    }
  });

  it("defers edit/reply while telegram.send is pending within 24h, then marks dead after 24h", async () => {
    const createdAt = "2026-12-06T00:00:00.000Z";
    const { store } = makeStore(
      makeBundle({ telegramMessageId: null, sendOutboxStatus: "pending" }),
    );
    const telegram = makeMockTelegram();

    const within24h = Date.parse("2026-12-06T12:00:00.000Z");
    const deferred = await handleTelegramOutbox(
      makeRow({ topic: "telegram.edit", created_at: createdAt }),
      { store, telegram, now: () => within24h },
    );
    expect(deferred).toEqual({
      outcome: "retry",
      error: "telegram_message_id kutilmoqda",
      retryAfterSec: 5,
      countAttempt: false,
    });

    const after24h = Date.parse("2026-12-07T00:00:01.000Z");
    const expiredEdit = await handleTelegramOutbox(
      makeRow({ topic: "telegram.edit", created_at: createdAt }),
      { store, telegram, now: () => after24h },
    );
    expect(expiredEdit).toEqual({
      outcome: "retry",
      error: "message_id kutish muddati tugadi",
      countAttempt: false,
      forceDead: true,
    });

    const expiredReply = await handleTelegramOutbox(
      makeRow({ topic: "telegram.reply", created_at: createdAt }),
      { store, telegram, now: () => after24h },
    );
    expect(expiredReply).toEqual({
      outcome: "retry",
      error: "message_id kutish muddati tugadi",
      countAttempt: false,
      forceDead: true,
    });
  });

  it("karta o'chirilgan yoki boshqa guruhda qolgan bo'lsa yangisini yuboradi", async () => {
    for (const topic of ["telegram.send", "telegram.edit"] as const) {
      const { store, setTelegramMessageId } = makeStore(makeBundle({ telegramMessageId: 555 }));
      const telegram = makeMockTelegram();
      telegram.editMessageText.mockRejectedValue(
        new TelegramApiError("permanent", 400, "Bad Request: message to edit not found"),
      );
      const res = await handleTelegramOutbox(makeRow({ topic }), { store, telegram });
      expect(res).toEqual({ outcome: "done" });
      expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(setTelegramMessageId).toHaveBeenCalledWith(
        "22222222-2222-4222-8222-222222222222",
        "11111111-1111-4111-8111-111111111111",
        777,
      );
    }
  });

  it("guruh supergroup'ga aylansa lid o'lik bo'lmaydi, javob esa o'chirilgan kartasiz ham ketadi", async () => {
    const { store } = makeStore(makeBundle());
    const upgraded = createTelegramClient({
      token: "t",
      fetchImpl: vi.fn().mockResolvedValue(
        Response.json(
          {
            ok: false,
            error_code: 400,
            description: "Bad Request: group chat was upgraded to a supergroup chat",
            parameters: { migrate_to_chat_id: -1001 },
          },
          { status: 400 },
        ),
      ),
    });
    const res = await handleTelegramOutbox(makeRow(), { store, telegram: upgraded });
    expect(res).toMatchObject({ outcome: "retry", countAttempt: true });
    expect(res).not.toHaveProperty("forceDead");

    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ ok: true, result: { message_id: 9 } }));
    await createTelegramClient({ token: "t", fetchImpl }).sendMessage({
      chatId: 1,
      text: "x",
      replyToMessageId: 555,
    });
    expect(JSON.parse(fetchImpl.mock.calls[0]![1].body)).toMatchObject({
      reply_parameters: { message_id: 555, allow_sending_without_reply: true },
    });
  });

  it("handles 429 rate limit without counting attempts, 400 permanent as dead, 500 as transient retry", async () => {
    const { store } = makeStore(makeBundle({ telegramMessageId: 555 }));
    const telegram = makeMockTelegram();

    telegram.editMessageText.mockRejectedValueOnce(
      new TelegramApiError("rate_limit", 429, "Too Many Requests: retry after 14", 14),
    );
    const res429 = await handleTelegramOutbox(makeRow({ topic: "telegram.edit" }), {
      store,
      telegram,
    });
    expect(res429).toEqual({
      outcome: "retry",
      error: "Too Many Requests: retry after 14",
      retryAfterSec: 14,
      countAttempt: false,
    });

    telegram.editMessageText.mockRejectedValueOnce(
      new TelegramApiError("permanent", 403, "Forbidden: bot was kicked"),
    );
    const res403 = await handleTelegramOutbox(makeRow({ topic: "telegram.edit" }), {
      store,
      telegram,
    });
    expect(res403).toEqual({
      outcome: "retry",
      error: "Forbidden: bot was kicked",
      countAttempt: true,
      forceDead: true,
    });

    telegram.editMessageText.mockRejectedValueOnce(
      new TelegramApiError("transient", 502, "Bad Gateway"),
    );
    const res502 = await handleTelegramOutbox(makeRow({ topic: "telegram.edit" }), {
      store,
      telegram,
    });
    expect(res502).toEqual({
      outcome: "retry",
      error: "Bad Gateway",
      countAttempt: true,
    });
  });

  it("treats Telegram 400 message is not modified as done and never leaks token in errors", async () => {
    const fakeToken = "test-bot-token-000";
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          error_code: 400,
          description: "Bad Request: message is not modified",
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
    );

    const client = createTelegramClient({ token: fakeToken, fetchImpl: fetchMock });
    const editRes = await client.editMessageText({
      chatId: -100123456,
      messageId: 777,
      text: "Same text",
      parseMode: "HTML",
    });
    expect(editRes).toEqual({ edited: false, notModified: true });

    const networkErrFetch = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(`request to https://api.telegram.org/bot${fakeToken}/sendMessage failed`),
      );
    const errClient = createTelegramClient({
      token: fakeToken,
      fetchImpl: networkErrFetch,
    });

    await expect(
      errClient.sendMessage({ chatId: -100123456, text: "Hi" }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof TelegramApiError &&
        err.kind === "transient" &&
        !err.message.includes(fakeToken)
      );
    });
  });

  it("handles payload.kind='test' without order_id (sends test message or skips if no chatId, never dead)", async () => {
    const telegram = makeMockTelegram();
    const storeConnected = {
      getWorkspaceChatId: vi.fn().mockResolvedValue(-100777888),
      getOrderBundle: vi.fn(),
      setTelegramMessageId: vi.fn(),
    };

    const sentRes = await handleTelegramOutbox(
      {
        id: 901,
        workspace_id: "ws-1",
        topic: "telegram.send",
        order_id: null,
        payload: { kind: "test" },
        dedupe_key: "tg:test:ws-1:100",
        status: "processing",
        attempts: 1,
        next_attempt_at: "2026-12-13T00:00:00.000Z",
        locked_until: null,
        last_error: null,
        created_at: "2026-12-13T00:00:00.000Z",
      },
      { store: storeConnected, telegram },
    );

    expect(sentRes).toEqual({ outcome: "done" });
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: -100777888 }),
    );
    expect(storeConnected.getOrderBundle).not.toHaveBeenCalled();

    const storeDisconnected = {
      getWorkspaceChatId: vi.fn().mockResolvedValue(null),
      getOrderBundle: vi.fn(),
      setTelegramMessageId: vi.fn(),
    };

    const skippedRes = await handleTelegramOutbox(
      {
        id: 902,
        workspace_id: "ws-2",
        topic: "telegram.send",
        order_id: null,
        payload: { kind: "test" },
        dedupe_key: "tg:test:ws-2:100",
        status: "processing",
        attempts: 1,
        next_attempt_at: "2026-12-13T00:00:00.000Z",
        locked_until: null,
        last_error: null,
        created_at: "2026-12-13T00:00:00.000Z",
      },
      { store: storeDisconnected, telegram },
    );

    expect(skippedRes).toEqual({ outcome: "done", note: "skipped" });

    // DB xato berganda retry qaytaradi (done/skipped emas)
    const storeDbErr = {
      getWorkspaceChatId: vi.fn().mockRejectedValue(new Error("DB connection failed")),
      getOrderBundle: vi.fn(),
      setTelegramMessageId: vi.fn(),
    };
    const dbErrRes = await handleTelegramOutbox(
      {
        id: 903,
        workspace_id: "ws-3",
        topic: "telegram.send",
        order_id: null,
        payload: { kind: "test" },
        dedupe_key: "tg:test:ws-3:100",
        status: "processing",
        attempts: 1,
        next_attempt_at: "2026-12-13T00:00:00.000Z",
        locked_until: null,
        last_error: null,
        created_at: "2026-12-13T00:00:00.000Z",
      },
      { store: storeDbErr, telegram },
    );
    expect(dbErrRes).toEqual({
      outcome: "retry",
      error: "DB connection failed",
      countAttempt: true,
    });
  });
});
