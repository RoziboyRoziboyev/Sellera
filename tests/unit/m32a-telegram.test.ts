import { describe, expect, it, vi } from "vitest";
import { TelegramApiError } from "@/lib/integrations/telegram";
import {
  handleTelegramOutbox,
  type AccessReminderTarget,
  type OutboxRow,
} from "@/lib/outbox/handlers/telegram";
import { handleSignupMessage } from "@/lib/signup/telegram";
import { hashSignupToken } from "@/lib/signup/tokens";
import { telegramLogBody, type WebhookBody } from "@/lib/webhooks/body";

const TOKEN = "A".repeat(32);

function fakeDb(response: unknown) {
  const rpc = vi.fn(async (fn: string, params: Record<string, unknown>) => {
    void fn;
    void params;
    return { data: response, error: null };
  });
  return { rpc, db: { rpc } as never };
}

describe("bot: ro'yxatdan o'tish", () => {
  it("/start reg_<token> → raqam so'rash tugmasi, bazaga xesh boradi", async () => {
    const { rpc, db } = fakeDb([{ result: "ok", shop_name: "Dilshod Shop" }]);
    const reply = await handleSignupMessage(db, 10, {
      chat: { id: 5 },
      from: { id: 5 },
      text: `/start reg_${TOKEN}`,
    });
    expect(rpc).toHaveBeenCalledWith("bind_signup_telegram", {
      p_token_hash: hashSignupToken(TOKEN),
      p_telegram_user_id: 5,
      p_update_id: 10,
    });
    expect(reply).toMatchObject({
      method: "sendMessage",
      chat_id: 5,
      reply_markup: { keyboard: [[{ request_contact: true }]] },
    });
    expect(String(reply?.text)).toContain("Dilshod Shop");
  });

  it("o'z kontakti tasdiqlanadi, raqam bir xil ko'rinishga keltiriladi", async () => {
    const { rpc, db } = fakeDb("ok");
    const reply = await handleSignupMessage(db, 11, {
      chat: { id: 5 },
      from: { id: 5 },
      contact: { phone_number: "+998 90 123 45 67", user_id: 5 },
    });
    expect(rpc).toHaveBeenCalledWith("verify_signup_contact", {
      p_telegram_user_id: 5,
      p_phone: "998901234567",
      p_update_id: 11,
    });
    expect(reply).toMatchObject({ reply_markup: { remove_keyboard: true } });
  });

  it.each([
    ["birovning kontakti", { phone_number: "+998901234567", user_id: 6 }],
    ["egasi ko'rsatilmagan kontakt", { phone_number: "+998901234567" }],
    ["chet el raqami", { phone_number: "+79001234567", user_id: 5 }],
  ])("%s bazaga bormaydi", async (_name, contact) => {
    const { rpc, db } = fakeDb("ok");
    const reply = await handleSignupMessage(db, 12, { chat: { id: 5 }, from: { id: 5 }, contact });
    expect(rpc).not.toHaveBeenCalled();
    expect(reply?.method).toBe("sendMessage");
  });

  it("oddiy xabar va begona /start e'tiborsiz qoladi", async () => {
    const { rpc, db } = fakeDb("ok");
    for (const text of ["salom", "/start", "/start abcd1234", `/start reg_${TOKEN}x`]) {
      expect(
        await handleSignupMessage(db, 13, { chat: { id: 5 }, from: { id: 5 }, text }),
      ).toBeNull();
    }
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("webhook_logs: telefon va kod yozilmaydi", () => {
  const PHONE = "998901234567";
  const json = (value: unknown): WebhookBody => {
    const text = JSON.stringify(value);
    return { kind: "json", value, bytes: text.length, text };
  };

  it("kontakt (javob ichidagisi ham) va reg_ kodi yashiriladi, qolgani saqlanadi", () => {
    const logged = telegramLogBody(
      json({
        update_id: 1,
        message: {
          chat: { id: 5, type: "private" },
          contact: { phone_number: PHONE, vcard: PHONE },
          reply_to_message: { contact: { phone_number: PHONE }, text: `/start reg_${TOKEN}` },
          text: `/start@Sellera_uzbot reg_${TOKEN}`,
        },
      }),
      10_000,
    );
    const text = JSON.stringify(logged);
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain(TOKEN);
    expect(logged).toMatchObject({ update_id: 1, message: { contact: { redacted: true } } });
  });

  it("guruh kodi va tugma ma'lumoti o'zgarmaydi", () => {
    const value = { message: { text: "/start abcd1234" }, callback_query: { data: "confirm:1" } };
    expect(telegramLogBody(json(value), 10_000)).toEqual(value);
  });

  it("katta yoki buzuq tanada ham telefon qolmaydi", () => {
    const text = `{"message":{"contact":{"phone_number":"${PHONE}"}}`;
    for (const body of [
      { kind: "too_large", bytes: 999_999, text },
      { kind: "invalid", bytes: text.length, text },
      { ...json({ contact: { phone_number: PHONE } }), bytes: 999_999 },
    ] as WebhookBody[]) {
      expect(JSON.stringify(telegramLogBody(body, 100))).not.toContain(PHONE);
    }
  });
});

describe("muddat eslatmasi", () => {
  const until = "2026-12-31T19:00:00.500+00:00";
  const epoch = Math.floor(Date.parse(until) / 1000);
  const base: AccessReminderTarget = {
    shopName: "A & <B>",
    isTrial: true,
    accessUntil: until,
    blocked: false,
    ownerTelegramId: 5,
    groupChatId: -100,
  };
  const run = async (
    target: Partial<AccessReminderTarget>,
    sendMessage: (p: { chatId: number; text: string }) => Promise<unknown>,
    payload: Record<string, unknown> = {},
  ) =>
    handleTelegramOutbox(
      {
        id: 1,
        workspace_id: "w",
        topic: "telegram.send",
        order_id: null,
        payload: { kind: "access_reminder", days: 3, until: epoch, ...payload },
        created_at: new Date().toISOString(),
      } as unknown as OutboxRow,
      {
        store: {
          getAccessReminderTarget: async () => ({ ...base, ...target }),
          getOrderBundle: async () => null,
          lockCardSend: async () => async () => undefined,
          setTelegramMessageId: async () => {},
        },
        telegram: { sendMessage } as never,
      },
    );

  it("egasiga boradi, do'kon nomi HTML'dan himoyalangan", async () => {
    const send = vi.fn(async () => ({ messageId: 1 }));
    expect(await run({}, send)).toEqual({ outcome: "done" });
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: 5, text: expect.stringContaining("A &amp; &lt;B&gt;") }),
    );
  });

  it("egasi botni bloklagan bo'lsa guruhga boradi", async () => {
    const send = vi.fn(async ({ chatId }: { chatId: number }) => {
      if (chatId === 5) {
        throw new TelegramApiError("permanent", 403, "Forbidden: bot was blocked by the user");
      }
      return { messageId: 1 };
    });
    expect(await run({}, send)).toEqual({ outcome: "done" });
    expect(send.mock.calls.map(([p]) => p.chatId)).toEqual([5, -100]);
  });

  it("vaqtinchalik xatoda guruhga ketmaydi, qayta uriniladi", async () => {
    const send = vi.fn(async () => {
      throw new TelegramApiError("transient", 0, "timeout");
    });
    expect((await run({}, send)).outcome).toBe("retry");
    expect(send).toHaveBeenCalledOnce();
  });

  it("muddat uzaytirilgan yoki do'kon bloklangan bo'lsa yuborilmaydi", async () => {
    const send = vi.fn(async () => ({ messageId: 1 }));
    expect(await run({}, send, { until: epoch - 100 })).toEqual({
      outcome: "done",
      note: "skipped",
    });
    expect(await run({ blocked: true }, send)).toEqual({ outcome: "done", note: "skipped" });
    expect(send).not.toHaveBeenCalled();
  });
});
