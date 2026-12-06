import { describe, expect, it } from "vitest";
import { sanitizeSentryEvent, sanitizeSentryString } from "@/lib/sentry/sanitize";

describe("Sentry PII tozalash", () => {
  it("matndagi 998 telefon raqamlarini va Bearer tokenlarni o'chiradi", () => {
    expect(sanitizeSentryString("Mijoz +998 (90) 123-45-67 xatosi")).toBe(
      "Mijoz [REDACTED_PHONE] xatosi",
    );
    expect(sanitizeSentryString("phone=998901234567")).toBe(
      "phone=[REDACTED_PHONE]",
    );
    expect(sanitizeSentryString("Authorization: Bearer secret_abc_123")).toBe(
      "Authorization: Bearer [REDACTED]",
    );
  });

  it("beforeSend eventdan user, cookie, Authorization, ism va tokenlarni tozalaydi", () => {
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
          data: { token: "t123", status: 500 },
        },
      ],
      exception: {
        values: [{ type: "Error", value: "Failed for 998901234567" }],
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

    const serialized = JSON.stringify(cleaned);
    expect(serialized).not.toContain("998901234567");
    expect(serialized).not.toContain("Ali Valiyev");
    expect(serialized).not.toContain("top-secret-token");
    expect(serialized).not.toContain("sb-access-token");
    expect(serialized).not.toContain("meta-token-123");
    expect(serialized).not.toContain("atmos-key-123");
  });
});
