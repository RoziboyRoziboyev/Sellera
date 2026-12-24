import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/admin", () => ({ adminDb: () => ({}) }));

import {
  handleSignupComplete,
  handleSignupStart,
  handleSignupStatus,
  type SignupAuthAdapter,
  type SignupDeps,
} from "@/lib/signup/handlers";
import type {
  CompleteSignupResult,
  SignupRequest,
  SignupStore,
} from "@/lib/signup/store";
import { hashSignupToken, SIGNUP_COOKIE } from "@/lib/signup/tokens";

const SITE = "https://sellera.test";
const BROWSER_TOKEN = "browser-token-aaaaaaaaaaaaaaaaaa";
const PASSWORD = "juda-maxfiy-parol-1";

class FakeStore implements SignupStore {
  inserted: Parameters<SignupStore["insertRequest"]>[0][] = [];
  requests = new Map<string, SignupRequest>();
  users = new Map<string, { id: string; password: string }>();
  members = new Set<string>();
  deleted: string[] = [];
  completeCalls: Parameters<SignupStore["complete"]>[0][] = [];
  completeResults: (CompleteSignupResult | Error)[] = ["ok"];

  async insertRequest(input: Parameters<SignupStore["insertRequest"]>[0]) {
    this.inserted.push(input);
  }
  async getRequest(hash: string) {
    return this.requests.get(hash) ?? null;
  }
  async createUser(email: string, password: string) {
    if (this.users.has(email)) return { ok: false as const, alreadyExists: true };
    const id = `new-${email}`;
    this.users.set(email, { id, password });
    return { ok: true as const, userId: id };
  }
  async deleteUser(userId: string) {
    this.deleted.push(userId);
  }
  async hasMembership(userId: string) {
    return this.members.has(userId);
  }
  async complete(input: Parameters<SignupStore["complete"]>[0]) {
    this.completeCalls.push(input);
    const next = this.completeResults.shift() ?? "ok";
    if (next instanceof Error) throw next;
    return next;
  }
}

function setup(status: SignupRequest["status"] = "verified") {
  const store = new FakeStore();
  store.requests.set(hashSignupToken(BROWSER_TOKEN), {
    status,
    shopName: "Dilshod Shop",
    email: "d@example.com",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const signOut = vi.fn(async () => {});
  const auth: SignupAuthAdapter = {
    async signIn(email, password) {
      const user = store.users.get(email);
      return user && user.password === password ? { userId: user.id } : null;
    },
    signOut,
  };
  const deps: SignupDeps = {
    store,
    siteUrlEnv: SITE,
    adminEmailsEnv: "boss@example.com",
    botUsername: "Sellera_uzbot",
    isEnabled: async () => true,
    verifyTurnstile: async () => ({}),
    hitRateLimit: async () => true,
    createAuth: () => auth,
  };
  return { store, deps, signOut };
}

function post(path: string, body: unknown, cookie?: string, origin = SITE): Request {
  return new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

const browserCookie = `${SIGNUP_COOKIE}=${BROWSER_TOKEN}`;
const form = {
  name: "Dilshod",
  shopName: "Dilshod Shop",
  email: "D@Example.com",
  accepted: true,
};

describe("1-qadam: forma", () => {
  it("havolada Telegram tokeni, cookie'da boshqa token; bazaga faqat xeshlar", async () => {
    const { store, deps } = setup();
    const res = await handleSignupStart(post("/api/kabinet/signup", form), deps);
    expect(res.status).toBe(200);
    const { telegramUrl } = (await res.json()) as { telegramUrl: string };
    const telegramToken = /^https:\/\/t\.me\/Sellera_uzbot\?start=reg_([\w-]{32})$/.exec(
      telegramUrl,
    )![1];
    const setCookie = res.headers.get("set-cookie")!;
    const cookieToken = /sellera_signup=([^;]+)/.exec(setCookie)![1];
    expect(cookieToken).not.toBe(telegramToken);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(store.inserted).toEqual([
      {
        browserHash: hashSignupToken(cookieToken),
        telegramHash: hashSignupToken(telegramToken),
        fullName: "Dilshod",
        shopName: "Dilshod Shop",
        email: "d@example.com",
      },
    ]);
  });

  it("yopiq bo'lsa, begona manbadan, robot tekshiruvisiz yoki limitda rad etiladi", async () => {
    const { store, deps } = setup();
    const send = (extra: SignupDeps, origin?: string) =>
      handleSignupStart(post("/api/kabinet/signup", form, undefined, origin), {
        ...deps,
        ...extra,
      });
    expect((await send({ isEnabled: async () => false })).status).toBe(403);
    expect((await send({}, "https://evil.test")).status).toBe(403);
    expect(
      (
        await send({
          verifyTurnstile: async () => {
            throw new Error("no");
          },
        })
      ).status,
    ).toBe(403);
    expect((await send({ hitRateLimit: async () => false })).status).toBe(429);
    expect(store.inserted).toHaveLength(0);
  });

  it("asoschi emaili va shartsiz forma rad etiladi", async () => {
    const { store, deps } = setup();
    const admin = await handleSignupStart(
      post("/api/kabinet/signup", { ...form, email: "boss@example.com" }),
      deps,
    );
    expect(admin.status).toBe(409);
    const noTerms = await handleSignupStart(
      post("/api/kabinet/signup", { ...form, accepted: false }),
      deps,
    );
    expect(noTerms.status).toBe(400);
    expect(store.inserted).toHaveLength(0);
  });
});

describe("2-qadam: holat", () => {
  it("cookie'siz yoki Telegram tokeni bilan so'ragan hech narsa ko'rmaydi", async () => {
    const { deps } = setup();
    const ask = async (cookie?: string) =>
      (
        await handleSignupStatus(
          new Request(`${SITE}/api/kabinet/signup/status`, {
            headers: cookie ? { cookie } : {},
          }),
          deps,
        )
      ).json();
    expect(await ask()).toEqual({ status: "none" });
    expect(await ask(`${SIGNUP_COOKIE}=telegram-token-ni-bilgan-odam`)).toEqual({
      status: "none",
    });
    expect(await ask(browserCookie)).toEqual({
      status: "verified",
      shopName: "Dilshod Shop",
      email: "d@example.com",
    });
  });
});

describe("3-qadam: yakunlash", () => {
  let ctx: ReturnType<typeof setup>;
  const finish = (body: unknown = { password: PASSWORD }, cookie = browserCookie) =>
    handleSignupComplete(post("/api/kabinet/signup/complete", body, cookie), ctx.deps);

  beforeEach(() => {
    ctx = setup();
  });

  it("do'kon ochiladi va kabinetga kiradi", async () => {
    const res = await finish();
    expect(await res.json()).toEqual({ ok: true, redirectTo: "/kabinet" });
    expect(ctx.store.completeCalls[0]).toMatchObject({
      userId: "new-d@example.com",
      email: "d@example.com",
      slug: "dilshod-shop",
    });
    expect(ctx.store.deleted).toEqual([]);
  });

  it("cookie yo'q yoki begona bo'lsa yakunlab bo'lmaydi", async () => {
    expect((await finish(undefined, "x=1")).status).toBe(410);
    expect((await finish(undefined, `${SIGNUP_COOKIE}=begona`)).status).toBe(410);
    expect(ctx.store.users.size).toBe(0);
  });

  it("raqam tasdiqlanmagan, muddati o'tgan yoki parol qisqa: foydalanuvchi yaratilmaydi", async () => {
    ctx = setup("pending");
    expect((await finish()).status).toBe(409);
    ctx = setup();
    ctx.store.requests.get(hashSignupToken(BROWSER_TOKEN))!.expiresAt =
      new Date(Date.now() - 1).toISOString();
    expect((await finish()).status).toBe(410);
    ctx = setup();
    expect((await finish({ password: "qisqa" })).status).toBe(400);
    expect(ctx.store.users.size).toBe(0);
  });

  it("baza yiqilsa yoki raqam band bo'lsa yangi foydalanuvchi qaytarib o'chiriladi", async () => {
    ctx.store.completeResults = [new Error("db down")];
    expect((await finish()).status).toBe(500);
    expect(ctx.store.deleted).toEqual(["new-d@example.com"]);

    ctx = setup();
    ctx.store.completeResults = ["phone_taken"];
    expect((await finish()).status).toBe(409);
    expect(ctx.store.deleted).toEqual(["new-d@example.com"]);
  });

  it("begona mavjud akkaunt: paroli o'zgarmaydi, o'chirilmaydi, do'kon ochilmaydi", async () => {
    ctx.store.users.set("d@example.com", { id: "old", password: "boshqa-parol-123" });
    const res = await finish();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ field: "email" });
    expect(ctx.store.users.get("d@example.com")).toEqual({
      id: "old",
      password: "boshqa-parol-123",
    });
    expect(ctx.store.completeCalls).toHaveLength(0);
    expect(ctx.store.deleted).toEqual([]);
  });

  it("boshqa do'koni bor akkaunt to'g'ri parol bilan ham ikkinchi do'kon ochmaydi", async () => {
    ctx.store.users.set("d@example.com", { id: "old", password: PASSWORD });
    ctx.store.members.add("old");
    expect((await finish()).status).toBe(409);
    expect(ctx.signOut).toHaveBeenCalledOnce();
    expect(ctx.store.completeCalls).toHaveLength(0);
  });

  it("uzilib qolgan urinish: do'konsiz o'z akkaunti bilan davom etadi", async () => {
    ctx.store.users.set("d@example.com", { id: "old", password: PASSWORD });
    const res = await finish();
    expect(await res.json()).toEqual({ ok: true, redirectTo: "/kabinet" });
    expect(ctx.store.completeCalls[0].userId).toBe("old");
  });

  it("ikkinchi oyna: do'kon ochilgan bo'lsa sessiya uzilmaydi", async () => {
    ctx.store.users.set("d@example.com", { id: "old", password: PASSWORD });
    ctx.store.completeResults = ["already"];
    const res = await finish();
    expect(await res.json()).toEqual({ ok: true, redirectTo: "/kabinet" });
    expect(ctx.signOut).not.toHaveBeenCalled();
    expect(ctx.store.deleted).toEqual([]);
  });

  it("havola band bo'lsa oxiriga son qo'shiladi", async () => {
    ctx.store.completeResults = ["slug_taken", "ok"];
    expect((await finish()).status).toBe(200);
    expect(ctx.store.completeCalls[1].slug).toMatch(/^dilshod-shop-\d{3}$/);
  });

  it("boshqa email kiritsa o'sha ishlatiladi, asoschi emaili o'tmaydi", async () => {
    expect((await finish({ password: PASSWORD, email: "boss@example.com" })).status).toBe(409);
    expect((await finish({ password: PASSWORD, email: "yangi@example.com" })).status).toBe(200);
    expect(ctx.store.completeCalls[0].email).toBe("yangi@example.com");
  });

  it("logga parol, email va token tushmaydi", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    ctx.store.completeResults = [new Error("complete_seller_signup: XX000")];
    await finish();
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).toContain("XX000");
    for (const secret of [PASSWORD, "d@example.com", BROWSER_TOKEN]) {
      expect(logged).not.toContain(secret);
    }
    spy.mockRestore();
  });
});
