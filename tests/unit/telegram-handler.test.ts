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
    created_at: new Date().toISOString(),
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
      lockCardSend: async () => async () => undefined,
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
      const { res, telegram, versions, setTelegramMessageId } = await run([at(0, none), at(0, none), at(1, none), at(1, none)], "telegram.send");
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

  describe("sekin yoki xato beruvchi Telegram (M69 audit)", () => {
    const gone = new TelegramApiError("permanent", 400, "Bad Request: message to edit not found");

    /** Haqiqiy tartibni takrorlaydi: bitta buyurtma, bitta qulf, umumiy soat. */
    function world(messageId: number | null) {
      const bundle = makeBundle({ telegramMessageId: messageId, sendOutboxStatus: "done" });
      const saves: number[] = [];
      let locked = false;
      const clock = { ms: 0 };
      const store: TelegramHandlerStore = {
        getOrderBundle: vi.fn(async () => structuredClone(bundle)),
        setTelegramMessageId: vi.fn(async (_ws: string, _order: string, id: number) => {
          saves.push(id);
          bundle.order.telegramMessageId = id;
        }),
        lockCardSend: async () => {
          if (locked) return null;
          locked = true;
          return async () => void (locked = false);
        },
      };
      const telegram = makeMockTelegram();
      const go = (left?: number, row: Partial<OutboxRow> = {}) =>
        handleTelegramOutbox(makeRow({ topic: "telegram.edit", created_at: new Date(0).toISOString(), ...row }), {
          store, telegram, now: () => clock.ms, deadlineMs: left === undefined ? undefined : clock.ms + left,
        });
      return { bundle, saves, clock, store, telegram, go };
    }

    it("yangi xabar faqat to'liq 15 soniya qolganda boshlanadi, tahrir qolgan vaqtga qisqaradi", async () => {
      const late = world(null);
      expect(await late.go(14_999)).toMatchObject({ outcome: "retry", countAttempt: false, retryAfterSec: 10 });
      expect(late.telegram.sendMessage).not.toHaveBeenCalled();
      expect(await late.go(15_000)).toEqual({ outcome: "done" });
      expect(late.telegram.sendMessage).toHaveBeenCalledTimes(1);

      const edit = world(5);
      expect(await edit.go(4_999)).toMatchObject({ outcome: "retry", countAttempt: false });
      expect(edit.telegram.editMessageText).not.toHaveBeenCalled();
      await edit.go(8_000);
      expect(edit.telegram.editMessageText).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 8_000 }));
    });

    it("qisqargan kutish tugasa urinish sanalmaydi, to'liq 15 soniya tugasa sanaladi", async () => {
      const w = world(5);
      w.telegram.editMessageText.mockImplementation(async ({ timeoutMs = 15_000 }: { timeoutMs?: number }) => {
        w.clock.ms += timeoutMs;
        throw new TelegramApiError("transient", 502, "timeout");
      });
      expect(await w.go(8_000)).toMatchObject({ outcome: "retry", countAttempt: false });
      expect(await w.go(50_000)).toMatchObject({ outcome: "retry", countAttempt: true });
    });

    it("buyurtma to'xtovsiz o'zgarsa ham bitta karta ishchini 30 soniyadan ko'p band qilmaydi", async () => {
      const w = world(5);
      w.telegram.editMessageText.mockImplementation(async () => {
        w.clock.ms += 14_000;
        w.bundle.order.statusVersion += 1;
      });
      expect(await w.go(50_000)).toMatchObject({ outcome: "retry", countAttempt: false });
      expect(w.clock.ms).toBeLessThanOrEqual(30_000);
      expect(w.telegram.sendMessage).not.toHaveBeenCalled();
    });

    it("24 soatdan eski xabar vaqt yetmagani uchun o'lik bo'lmaydi", async () => {
      const w = world(null);
      w.clock.ms = 25 * 3_600_000;
      expect(await w.go(1_000)).toMatchObject({ outcome: "retry", leaveLocked: true });
      // Oddiy qator 10 soniyadan keyin qaytadi, 429 esa eski qatorda ham haqiqiy urinish
      w.clock.ms = 3_600_000;
      expect(await w.go(1_000)).toEqual({ outcome: "retry", error: expect.any(String), countAttempt: false, retryAfterSec: 10 });
      w.clock.ms = 25 * 3_600_000;
      w.telegram.sendMessage.mockRejectedValueOnce(new TelegramApiError("rate_limit", 429, "Too Many Requests", 3));
      const limited = await w.go();
      expect(limited).toMatchObject({ outcome: "retry", countAttempt: true });
      expect(limited).not.toHaveProperty("leaveLocked", true);
    });

    it("429 ikkinchi yangilashda kelsa navbatga qaytadi, keyin o'sha karta tahrirlanadi", async () => {
      const w = world(5);
      w.telegram.editMessageText.mockImplementationOnce(async () => void (w.bundle.order.statusVersion = 1));
      w.telegram.editMessageText.mockRejectedValueOnce(new TelegramApiError("rate_limit", 429, "Too Many Requests", 14));
      expect(await w.go()).toMatchObject({ outcome: "retry", retryAfterSec: 14, countAttempt: false });
      expect(await w.go()).toEqual({ outcome: "done" });
      expect(JSON.stringify(w.telegram.editMessageText.mock.lastCall)).toContain(":v1");
      expect(w.telegram.sendMessage).not.toHaveBeenCalled();
    });

    it("o'chirilgan karta: 429 dan keyin qulf ochiladi va bitta yangi karta ketadi", async () => {
      const w = world(5);
      w.telegram.editMessageText.mockRejectedValue(gone);
      w.telegram.sendMessage.mockRejectedValueOnce(new TelegramApiError("rate_limit", 429, "Too Many Requests", 3));
      expect(await w.go()).toMatchObject({ outcome: "retry", retryAfterSec: 3, countAttempt: false });
      expect(await w.go()).toEqual({ outcome: "done" });
      expect(w.saves).toEqual([777]);
    });

    it("o'chirilgan kartani ikki ishchi parallel tahrirlasa bitta yangi karta ochiladi", async () => {
      const w = world(5);
      let deliver = () => {};
      w.telegram.editMessageText.mockImplementation(async ({ messageId }: { messageId: number }) => {
        if (messageId === 5) throw gone;
      });
      w.telegram.sendMessage.mockImplementation(async () => {
        await new Promise<void>((resolve) => (deliver = resolve));
        return { messageId: 777 };
      });
      const first = w.go();
      await vi.waitFor(() => expect(w.telegram.sendMessage).toHaveBeenCalledTimes(1));
      expect(await w.go()).toMatchObject({ outcome: "retry", countAttempt: false, retryAfterSec: 5 });
      deliver();
      expect(await first).toEqual({ outcome: "done" });
      expect(await w.go()).toEqual({ outcome: "done" });
      expect(w.telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(w.telegram.editMessageText.mock.lastCall![0]).toMatchObject({ messageId: 777 });
    });

    it("eski raqamni o'qib ulgurgan ishchi qulfdan keyin yangi kartani tahrirlaydi", async () => {
      const w = world(777);
      w.telegram.editMessageText.mockRejectedValueOnce(gone);
      const stale = structuredClone(w.bundle);
      stale.order.telegramMessageId = 5;
      vi.mocked(w.store.getOrderBundle).mockResolvedValueOnce(stale);
      expect(await w.go()).toEqual({ outcome: "done" });
      expect(w.telegram.sendMessage).not.toHaveBeenCalled();
      expect(w.telegram.editMessageText.mock.calls.map(([p]) => p.messageId)).toEqual([5, 777]);
    });

    it("xabar ketib raqamini saqlash bir marta uzilsa takror karta ochilmaydi", async () => {
      const w = world(null);
      vi.mocked(w.store.setTelegramMessageId).mockRejectedValueOnce(new Error("baza uzildi"));
      expect(await w.go()).toEqual({ outcome: "done" });
      expect(w.telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(w.saves).toEqual([777]);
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
      lockCardSend: async () => async () => undefined,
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
      lockCardSend: async () => async () => undefined,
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
      lockCardSend: async () => async () => undefined,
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
