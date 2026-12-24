import { describe, expect, it, vi } from "vitest";
import { handleResetComplete, handleResetStart, type ResetDeps } from "@/lib/reset/handlers";
import type { ResetStore } from "@/lib/reset/store";
import { handleResetMessage } from "@/lib/reset/telegram";
import { hashSignupToken } from "@/lib/signup/tokens";
import { telegramLogBody, type WebhookBody } from "@/lib/webhooks/body";

const TOKEN = "B".repeat(32);
const SITE = "https://sellera.uz";

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { origin: SITE, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function fakeStore(consume: Awaited<ReturnType<ResetStore["consume"]>>) {
  return {
    create: vi.fn<ResetStore["create"]>(async () => {}),
    consume: vi.fn<ResetStore["consume"]>(async () => consume),
    setPassword: vi.fn<ResetStore["setPassword"]>(async () => ({ email: "a@b.uz" })),
  };
}

function deps(store: ResetStore, extra: Partial<ResetDeps> = {}): ResetDeps {
  return {
    store,
    siteUrlEnv: SITE,
    botUsername: "Sellera_uzbot",
    hitRateLimit: async () => true,
    signIn: async () => true,
    ...extra,
  };
}

describe("bot: parolni tiklash", () => {
  const run = async (result: string) => {
    const rpc = vi.fn(async (fn: string, params: Record<string, unknown>) => {
      void fn;
      void params;
      return { data: result, error: null };
    });
    const out = await handleResetMessage(
      { rpc } as never,
      7,
      { chat: { id: 5 }, from: { id: 5 }, text: `/start rst_${TOKEN}` },
      () => "004217",
    );
    return { rpc, out };
  };

  it("egasiga kod boradi, jurnalga kod yozilmaydi", async () => {
    const { rpc, out } = await run("ok");
    expect(rpc).toHaveBeenCalledWith("bind_password_reset", {
      p_telegram_hash: hashSignupToken(TOKEN),
      p_telegram_user_id: 5,
      p_code: "004217",
      p_update_id: 7,
    });
    expect(String(out?.reply?.text)).toContain("004217");
    expect(JSON.stringify(out?.log)).not.toContain("004217");
  });

  it("begona akkaunt va eski havolaga kod chiqmaydi", async () => {
    for (const result of ["not_owner", "expired"]) {
      const { out } = await run(result);
      expect(out?.reply?.method).toBe("sendMessage");
      expect(String(out?.reply?.text)).not.toContain("004217");
    }
    expect((await run("duplicate")).out?.reply).toBeNull();
  });

  it("boshqa xabarlarga tegmaydi, jurnalda rst_ kodi yashirin", async () => {
    const rpc = vi.fn();
    for (const text of ["salom", "/start", `/start reg_${TOKEN}`]) {
      expect(
        await handleResetMessage({ rpc } as never, 8, { chat: { id: 5 }, from: { id: 5 }, text }),
      ).toBeUndefined();
    }
    expect(rpc).not.toHaveBeenCalled();
    const value = { message: { text: `/start rst_${TOKEN}` } };
    const text = JSON.stringify(value);
    const body: WebhookBody = { kind: "json", value, bytes: text.length, text };
    expect(JSON.stringify(telegramLogBody(body, 10_000))).not.toContain(TOKEN);
  });
});

describe("sayt: parolni tiklash", () => {
  it("bazaga token emas, xeshi boradi; cookie httpOnly", async () => {
    const store = fakeStore({ result: "wrong" });
    const res = await handleResetStart(
      post("/api/kabinet/reset", { email: " Ali@Example.com " }),
      deps(store),
    );
    const body = (await res.json()) as { telegramUrl: string };
    const token = body.telegramUrl.split("rst_")[1];
    const saved = store.create.mock.calls[0][0];
    expect(saved.telegramHash).toBe(hashSignupToken(token));
    expect(saved.email).toBe("ali@example.com");
    expect(res.headers.get("set-cookie")).toMatch(/sellera_reset=.*HttpOnly/i);
  });

  it("begona manba 403, limitda 429", async () => {
    const store = fakeStore({ result: "wrong" });
    const foreign = post("/api/kabinet/reset", { email: "a@b.uz" }, { origin: "https://evil.uz" });
    expect((await handleResetStart(foreign, deps(store))).status).toBe(403);
    const limited = await handleResetStart(
      post("/api/kabinet/reset", { email: "a@b.uz" }),
      deps(store, { hitRateLimit: async () => false }),
    );
    expect(limited.status).toBe(429);
    expect(store.create).not.toHaveBeenCalled();
  });

  const complete = (store: ResetStore, body: unknown, cookie = "sellera_reset=tok") =>
    handleResetComplete(post("/api/kabinet/reset/complete", body, { cookie }), deps(store));

  it("noto'g'ri, muddati o'tgan yoki qulflangan kodda parol o'zgarmaydi", async () => {
    for (const [result, status] of [["wrong", 400], ["expired", 410], ["locked", 410]] as const) {
      const store = fakeStore({ result });
      const res = await complete(store, { code: "123456", password: "juda-maxfiy-parol" });
      expect(res.status).toBe(status);
      expect(store.setPassword).not.toHaveBeenCalled();
    }
  });

  it("cookie yo'q yoki parol qisqa bo'lsa kod sarflanmaydi", async () => {
    const store = fakeStore({ result: "ok", userId: "u" });
    expect((await complete(store, { code: "123456", password: "juda-maxfiy-parol" }, "x=1")).status).toBe(410);
    expect((await complete(store, { code: "123456", password: "qisqa" })).status).toBe(400);
    expect(store.consume).not.toHaveBeenCalled();
  });

  it("to'g'ri kod: parol yoziladi, kabinet ochiladi, cookie o'chadi", async () => {
    const store = fakeStore({ result: "ok", userId: "u" });
    const res = await complete(store, { code: "123456", password: "juda-maxfiy-parol" });
    expect(await res.json()).toEqual({ ok: true, redirectTo: "/kabinet" });
    expect(store.consume).toHaveBeenCalledWith(hashSignupToken("tok"), "123456");
    expect(store.setPassword).toHaveBeenCalledWith("u", "juda-maxfiy-parol");
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
