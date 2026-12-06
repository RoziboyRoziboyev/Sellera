import { describe, expect, it } from "vitest";
import {
  buildSentryInitOptions,
  SENTRY_DATA_COLLECTION,
} from "@/lib/sentry/options";
import { sanitizeSentryEvent, sanitizeSentryString } from "@/lib/sentry/sanitize";

describe("Sentry PII tozalash va dataCollection", () => {
  it("SENTRY_DATA_COLLECTION va buildSentryInitOptions da barcha PII yig'ish o'chirilgan", () => {
    expect(SENTRY_DATA_COLLECTION).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    });

    const opts = buildSentryInitOptions("https://key@o1.ingest.sentry.io/1", "production");
    expect(opts.tracesSampleRate).toBe(0.1);
    expect(opts.dataCollection).toEqual(SENTRY_DATA_COLLECTION);
    expect(typeof opts.beforeSend).toBe("function");
    expect(typeof opts.beforeSendTransaction).toBe("function");
  });

  it("matndagi 998 telefon raqamlarini, Bearer tokenlarni, Telegram bot tokenini va query sirlarini o'chiradi", () => {
    expect(sanitizeSentryString("Mijoz +998 (90) 123-45-67 xatosi")).toBe(
      "Mijoz [REDACTED_PHONE] xatosi",
    );
    expect(sanitizeSentryString("phone=998901234567")).toBe(
      "phone=[REDACTED_PHONE]",
    );
    expect(sanitizeSentryString("Authorization: Bearer secret_abc_123")).toBe(
      "Authorization: Bearer [REDACTED]",
    );
    expect(
      sanitizeSentryString(
        "POST https://api.telegram.org/bot123456789:AAH_xyz-0987/sendMessage failed",
      ),
    ).toBe("POST https://api.telegram.org/bot[REDACTED]/sendMessage failed");
    expect(
      sanitizeSentryString(
        "https://graph.facebook.com/v27.0/123/events?access_token=EAABxyz123&api_key=k999",
      ),
    ).toBe(
      "https://graph.facebook.com/v27.0/123/events?access_token=[REDACTED]&api_key=[REDACTED]",
    );
  });

  it("beforeSend eventdan user, cookie, Authorization, ism, token, frame vars va breadcrumb URL'ni tozalaydi", () => {
    const rawEvent = {
      message: "Buyurtma xatosi: 998901234567",
      user: {
        id: "user-1",
        email: "ali@example.com",
        ip_address: "1.2.3.4",
        username: "ali",
      },
      request: {
        url: "https://sellera.uz/api/v1/orders?token=abc",
        cookies: { session: "secret-cookie" },
        headers: {
          authorization: "Bearer top-secret-token",
          cookie: "sb-access-token=xyz",
          "x-telegram-bot-api-secret-token": "tg-secret",
          "content-type": "application/json",
        },
        data: {
          customer_name: "Ali Valiyev",
          customer_phone: "998901234567",
          access_token: "meta-token-123",
          api_key: "atmos-key-123",
          note: "Oddiy izoh",
        },
      },
      extra: {
        phone: "+998 90 123 45 67",
        public_token: "pub-tok",
        orderId: "ord-123",
      },
      breadcrumbs: [
        {
          message: "POST 998901234567",
          data: {
            url: "https://api.telegram.org/bot987654:SecretBotToken_1/sendMessage?token=q123",
            status: 500,
          },
        },
      ],
      exception: {
        values: [
          {
            type: "Error",
            value:
              "Failed https://api.telegram.org/bot111222:TgTok/sendMessage for 998901234567",
            stacktrace: {
              frames: [
                {
                  filename: "src/lib/integrations/telegram.ts",
                  lineno: 115,
                  vars: { token: "111222:TgTok", phone: "998901234567" },
                },
              ],
            },
          },
        ],
      },
    };

    const cleaned = sanitizeSentryEvent(rawEvent);

    expect("user" in cleaned).toBe(false);
    expect(cleaned.message).toBe("Buyurtma xatosi: [REDACTED_PHONE]");
    expect("cookies" in (cleaned.request as Record<string, unknown>)).toBe(false);

    const headers = (cleaned.request as Record<string, unknown>).headers as Record<
      string,
      unknown
    >;
    expect(headers.authorization).toBe("[REDACTED]");
    expect(headers.cookie).toBe("[REDACTED]");
    expect(headers["x-telegram-bot-api-secret-token"]).toBe("[REDACTED]");
    expect(headers["content-type"]).toBe("application/json");

    const data = (cleaned.request as Record<string, unknown>).data as Record<
      string,
      unknown
    >;
    expect(data.customer_name).toBe("[REDACTED]");
    expect(data.customer_phone).toBe("[REDACTED]");
    expect(data.access_token).toBe("[REDACTED]");
    expect(data.api_key).toBe("[REDACTED]");
    expect(data.note).toBe("Oddiy izoh");

    const extra = cleaned.extra as Record<string, unknown>;
    expect(extra.phone).toBe("[REDACTED]");
    expect(extra.public_token).toBe("[REDACTED]");
    expect(extra.orderId).toBe("ord-123");

    const frame = (
      (cleaned.exception as { values: Array<{ stacktrace: { frames: Array<Record<string, unknown>> } }> })
        .values[0]?.stacktrace.frames[0]
    );
    expect("vars" in frame).toBe(false);

    const serialized = JSON.stringify(cleaned);
    expect(serialized).not.toContain("998901234567");
    expect(serialized).not.toContain("Ali Valiyev");
    expect(serialized).not.toContain("top-secret-token");
    expect(serialized).not.toContain("sb-access-token");
    expect(serialized).not.toContain("meta-token-123");
    expect(serialized).not.toContain("atmos-key-123");
    expect(serialized).not.toContain("SecretBotToken_1");
    expect(serialized).not.toContain("TgTok");
    expect(serialized).not.toContain("q123");
  });

  it("beforeSendTransaction span description va data ichidagi telefon va URL tokenlarni tozalaydi", () => {
    const opts = buildSentryInitOptions("https://key@o1.ingest.sentry.io/1", "production");
    const tx = {
      type: "transaction",
      spans: [
        {
          description:
            "POST https://api.telegram.org/bot555666:SpanBotTok/sendMessage 998901234567",
          data: {
            "http.url":
              "https://graph.facebook.com/v27.0/123/events?access_token=EAA_span_tok",
            phone: "998901234567",
          },
        },
      ],
    };

    const cleaned = opts.beforeSendTransaction(tx);
    const span = cleaned.spans[0];
    expect(span?.description).toBe(
      "POST https://api.telegram.org/bot[REDACTED]/sendMessage [REDACTED_PHONE]",
    );
    expect(span?.data["http.url"]).toBe(
      "https://graph.facebook.com/v27.0/123/events?access_token=[REDACTED]",
    );
    expect(span?.data.phone).toBe("[REDACTED]");
  });
});
