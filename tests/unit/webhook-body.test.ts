import { describe, expect, it } from "vitest";
import {
  limitLogHeaders,
  readWebhookBody,
  UNTRUSTED_LOG_BODY_BYTES,
  webhookLogBody,
} from "@/lib/webhooks/body";

function post(body: string): Request {
  return new Request("http://localhost/x", { method: "POST", body });
}

describe("webhook tanasi chegarasi", () => {
  it("kichik JSON o'zgarishsiz o'qiladi va yoziladi", async () => {
    const body = await readWebhookBody(post('{"a":1}'), 100);
    expect(body.kind).toBe("json");
    expect(webhookLogBody(body, 100)).toEqual({ a: 1 });
  });

  it("bo'sh va buzuq tana", async () => {
    expect(await readWebhookBody(post(""), 100)).toMatchObject({ kind: "json", value: {} });
    const invalid = await readWebhookBody(post("{oops"), 100);
    expect(webhookLogBody(invalid, 100)).toEqual({ raw_invalid: true });
  });

  it("4 MB tana logga qisqartirilib tushadi", async () => {
    const body = await readWebhookBody(
      post(JSON.stringify({ x: "\u0000a".repeat(2_000_000) })),
      UNTRUSTED_LOG_BODY_BYTES,
    );
    expect(body.kind).toBe("too_large");
    const logged = webhookLogBody(body, UNTRUSTED_LOG_BODY_BYTES);
    expect(logged).toMatchObject({ truncated: true });
    expect(JSON.stringify(logged).length).toBeLessThan(4096);
  });

  it("ko'p baytli belgilar bo'laklar orasida buzilmaydi", async () => {
    const value = { t: "o‘zbek 📦".repeat(500) };
    const body = await readWebhookBody(post(JSON.stringify(value)), 100_000);
    expect(body).toMatchObject({ kind: "json", value });
  });

  it("sarlavhalar soni va uzunligi cheklanadi", () => {
    const many = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`h${i}`, "v".repeat(5000)]),
    );
    const limited = limitLogHeaders(many);
    expect(Object.keys(limited)).toHaveLength(40);
    expect(limited.h0).toHaveLength(256);
  });
});
