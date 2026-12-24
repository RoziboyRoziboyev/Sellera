import "server-only";
import { createHash, randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isAllowedAdminEmail } from "@/lib/admin/auth";
import { isSameOriginRequest } from "@/lib/admin/csrf";
import {
  createAdminAuthRouteClient,
  hasSupabaseAuthEnv,
} from "@/lib/admin/supabase-auth";
import {
  checkRateLimit,
  extractClientIp,
  extractValidClientIp,
  hitPostgresRateLimit,
} from "@/lib/rate-limit";
import { tSeller } from "@/lib/seller/i18n";
import { E2E_SELLER_COOKIE_NAME } from "@/lib/seller/auth";
import { generateTelegramConnectCode } from "@/lib/telegram/connect-code";
import { verifyTurnstileToken } from "@/lib/turnstile";
import { E2E_SIGNUP_COOKIE, readSignupEnabled } from "./settings";
import { slugifyName, withSlugSuffix } from "./slug";
import {
  getSignupStore,
  isSignupFixtureMode,
  type CompleteSignupResult,
  type SignupStore,
} from "./store";
import {
  createSignupToken,
  hashSignupToken,
  SIGNUP_COOKIE,
  SIGNUP_COOKIE_PATH,
  SIGNUP_START_PREFIX,
  SIGNUP_TTL_SEC,
} from "./tokens";

const emailSchema = z.string().trim().toLowerCase().email().max(254);

const startSchema = z.object({
  name: z.string().trim().min(2).max(80),
  shopName: z.string().trim().min(2).max(80),
  email: emailSchema,
  accepted: z.literal(true),
  turnstileToken: z.string().trim().max(2048).optional(),
});

const completeSchema = z.object({
  password: z.string().min(10).max(200),
  email: emailSchema.optional(),
});

export interface SignupAuthAdapter {
  /** Kirish cookie'lari `response` ga yoziladi. */
  signIn(email: string, password: string): Promise<{ userId: string } | null>;
  signOut(): Promise<void>;
}

export interface SignupDeps {
  store?: SignupStore;
  siteUrlEnv?: string;
  adminEmailsEnv?: string;
  botUsername?: string;
  isEnabled?: () => Promise<boolean>;
  verifyTurnstile?: (token: string | undefined, ip: string | null) => Promise<unknown>;
  hitRateLimit?: (key: string, windowSec: number, max: number) => Promise<boolean>;
  createAuth?: (request: Request, response: NextResponse) => SignupAuthAdapter;
  now?: () => number;
}

function json(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function fail(
  key: Parameters<typeof tSeller>[0],
  status: number,
  extra: Record<string, unknown> = {},
): NextResponse {
  return json({ error: tSeller(key), ...extra }, status);
}

function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.split("=");
    if (key.trim() === name) return rest.join("=").trim() || undefined;
  }
  return undefined;
}

function siteUrlFrom(deps?: SignupDeps): string | undefined {
  return deps?.siteUrlEnv !== undefined
    ? deps.siteUrlEnv
    : process.env.NEXT_PUBLIC_SITE_URL;
}

async function defaultHitRateLimit(key: string, windowSec: number, max: number) {
  if (isSignupFixtureMode()) {
    return checkRateLimit(key, 1000, windowSec * 1000).allowed;
  }
  return hitPostgresRateLimit(key, windowSec, max);
}

function emailKey(email: string): string {
  return createHash("sha256").update(email).digest("hex").slice(0, 32);
}

function defaultAuth(request: Request, response: NextResponse): SignupAuthAdapter {
  if (isSignupFixtureMode()) {
    return {
      async signIn() {
        response.cookies.set(E2E_SELLER_COOKIE_NAME, "1", { path: "/" });
        return { userId: "e2e" };
      },
      async signOut() {},
    };
  }
  const supabase = createAdminAuthRouteClient(request, response);
  return {
    async signIn(email, password) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      return error || !data.user ? null : { userId: data.user.id };
    },
    async signOut() {
      // Faqat shu urinish sessiyasi: odamning boshqa qurilmalari chiqib ketmasin
      await supabase.auth.signOut({ scope: "local" });
    },
  };
}

function reportError(scope: string, err: unknown): void {
  // Xabar matnlarida email, telefon yoki token yo'q (store faqat xato kodini beradi)
  console.error(`[signup:${scope}]`, err instanceof Error ? err.message : "Noma'lum xato");
}

/** 1-qadam: forma. Turnstile majburiy (lid formasidagi "tekshiruvsiz qabul" bu yerda yo'q). */
export async function handleSignupStart(
  request: Request,
  deps?: SignupDeps,
): Promise<NextResponse> {
  if (!isSameOriginRequest(request, siteUrlFrom(deps))) {
    return fail("seller.errors.forbidden", 403);
  }
  const enabled = deps?.isEnabled
    ? await deps.isEnabled()
    : await readSignupEnabled(readCookie(request, E2E_SIGNUP_COOKIE)).catch(() => false);
  if (!enabled) return fail("seller.signup.closedError", 403);

  const parsed = startSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    const key =
      field === "name"
        ? "seller.signup.errors.name"
        : field === "shopName"
          ? "seller.signup.errors.shopName"
          : field === "email"
            ? "seller.signup.errors.email"
            : field === "accepted"
              ? "seller.signup.errors.terms"
              : "seller.signup.errors.generic";
    return fail(key, 400);
  }
  const { name, shopName, email, turnstileToken } = parsed.data;

  const hit = deps?.hitRateLimit ?? defaultHitRateLimit;
  try {
    if (!(await hit(`signup:ip:${extractClientIp(request)}`, 3600, 5))) {
      return fail("seller.signup.errors.rateLimited", 429);
    }
    try {
      await (deps?.verifyTurnstile ?? verifyTurnstileToken)(
        turnstileToken,
        extractValidClientIp(request),
      );
    } catch {
      return fail("seller.signup.errors.turnstile", 403);
    }
    if (
      !(await hit(`signup:em:${emailKey(email)}`, 3600, 3)) ||
      !(await hit("signup:all", 86400, 200))
    ) {
      return fail("seller.signup.errors.rateLimited", 429);
    }
    if (isAllowedAdminEmail(email, deps?.adminEmailsEnv)) {
      return fail("seller.signup.errors.emailUnavailable", 409);
    }

    const botUsername = (
      deps?.botUsername ??
      process.env.TELEGRAM_BOT_USERNAME?.trim() ??
      (isSignupFixtureMode() ? "Sellera_uzbot" : "")
    ).replace(/^@/, "");
    if (!botUsername) return fail("seller.signup.errors.generic", 503);

    const browserToken = createSignupToken();
    const telegramToken = createSignupToken();
    await (deps?.store ?? getSignupStore()).insertRequest({
      browserHash: hashSignupToken(browserToken),
      telegramHash: hashSignupToken(telegramToken),
      fullName: name,
      shopName,
      email,
    });

    const response = json({
      ok: true,
      telegramUrl: `https://t.me/${botUsername}?start=${SIGNUP_START_PREFIX}${telegramToken}`,
    });
    response.cookies.set(SIGNUP_COOKIE, browserToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: SIGNUP_COOKIE_PATH,
      maxAge: SIGNUP_TTL_SEC,
    });
    return response;
  } catch (err) {
    reportError("start", err);
    return fail("seller.signup.errors.generic", 500);
  }
}

/** 2-qadam: sahifa holatni so'raydi. Faqat shu brauzer cookie'si bilan. */
export async function handleSignupStatus(
  request: Request,
  deps?: SignupDeps,
): Promise<NextResponse> {
  const token = readCookie(request, SIGNUP_COOKIE);
  if (!token) return json({ status: "none" });
  if (!checkRateLimit(`signup:st:${extractClientIp(request)}`, 240, 60_000).allowed) {
    return json({ status: "busy" }, 429);
  }
  try {
    const req = await (deps?.store ?? getSignupStore()).getRequest(hashSignupToken(token));
    if (!req) return json({ status: "none" });
    if (
      req.status !== "completed" &&
      Date.parse(req.expiresAt) <= (deps?.now ?? Date.now)()
    ) {
      return json({ status: "expired" });
    }
    return json({
      status: req.status,
      ...(req.status === "completed" ? {} : { shopName: req.shopName, email: req.email }),
    });
  } catch (err) {
    reportError("status", err);
    return json({ status: "busy" }, 503);
  }
}

/** 3-qadam: parol. Yangi auth foydalanuvchi + do'kon; do'kon ochilmasa foydalanuvchi qaytarib o'chiriladi. */
export async function handleSignupComplete(
  request: Request,
  deps?: SignupDeps,
): Promise<NextResponse> {
  if (!isSameOriginRequest(request, siteUrlFrom(deps))) {
    return fail("seller.errors.forbidden", 403);
  }
  const token = readCookie(request, SIGNUP_COOKIE);
  if (!token) return fail("seller.signup.errors.expired", 410);

  const parsed = completeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail(
      parsed.error.issues[0]?.path[0] === "email"
        ? "seller.signup.errors.email"
        : "seller.password.tooShort",
      400,
    );
  }

  const hit = deps?.hitRateLimit ?? defaultHitRateLimit;
  const store = deps?.store ?? getSignupStore();
  const browserHash = hashSignupToken(token);
  const { password } = parsed.data;

  try {
    if (!(await hit(`signup:done:${extractClientIp(request)}`, 3600, 10))) {
      return fail("seller.signup.errors.rateLimited", 429);
    }
    if (!deps?.createAuth && !isSignupFixtureMode() && !hasSupabaseAuthEnv()) {
      return fail("seller.signup.errors.generic", 503);
    }

    const req = await store.getRequest(browserHash);
    const expired =
      !req || Date.parse(req.expiresAt) <= (deps?.now ?? Date.now)();
    if (!req || (expired && req.status !== "completed")) {
      return fail("seller.signup.errors.expired", 410);
    }
    if (req.status === "completed") {
      return json({ ok: true, redirectTo: "/kabinet/login" });
    }
    if (req.status !== "verified") {
      return fail("seller.signup.errors.notVerified", 409);
    }

    const email = parsed.data.email ?? req.email;
    if (!email || isAllowedAdminEmail(email, deps?.adminEmailsEnv)) {
      return fail("seller.signup.errors.emailUnavailable", 409, { field: "email" });
    }

    const response = json({ ok: true, redirectTo: "/kabinet" });
    const auth = (deps?.createAuth ?? defaultAuth)(request, response);

    const created = await store.createUser(email, password);
    let userId: string;
    if (created.ok) {
      userId = created.userId;
    } else if (created.alreadyExists) {
      // Akkaunt avvaldan bor. Uning paroli o'zgartirilmaydi va o'zi o'chirilmaydi: egasi ekanini
      // to'g'ri parol bilan isbotlasagina davom etadi (uzilib qolgan yoki ikki marta bosilgan urinish).
      const signedIn = await auth.signIn(email, password);
      if (!signedIn) {
        return fail("seller.signup.errors.emailUnavailable", 409, { field: "email" });
      }
      if (await store.hasMembership(signedIn.userId)) {
        const latest = await store.getRequest(browserHash);
        if (latest?.status === "completed") return response;
        await auth.signOut();
        return fail("seller.signup.errors.emailUnavailable", 409, { field: "email" });
      }
      userId = signedIn.userId;
    } else {
      return fail("seller.signup.errors.generic", 502);
    }

    let result: CompleteSignupResult = "invalid";
    try {
      const baseSlug = slugifyName(req.shopName ?? "");
      let slug = baseSlug;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        result = await store.complete({
          browserHash,
          userId,
          email,
          slug,
          connectCode: generateTelegramConnectCode(),
        });
        if (result !== "slug_taken") break;
        slug = withSlugSuffix(baseSlug, () => randomInt(1_000_000));
      }
    } catch (err) {
      if (created.ok) await cleanupUser(store, userId);
      throw err;
    }

    if (result !== "ok") {
      if (created.ok) await cleanupUser(store, userId);
      if (result === "already") {
        // Ikkinchi oyna: do'konni birinchisi ochib bo'lgan
        return created.ok ? json({ ok: true, redirectTo: "/kabinet/login" }) : response;
      }
      if (!created.ok) await auth.signOut();
      if (result === "phone_taken") return fail("seller.signup.errors.phoneTaken", 409);
      if (result === "invalid") return fail("seller.signup.errors.expired", 410);
      return fail("seller.signup.errors.generic", 500);
    }

    if (created.ok && !(await auth.signIn(email, password))) {
      // Do'kon ochildi, faqat avtomatik kirish o'tmadi
      return json({ ok: true, redirectTo: "/kabinet/login" });
    }
    response.cookies.set(SIGNUP_COOKIE, "", { path: SIGNUP_COOKIE_PATH, maxAge: 0 });
    return response;
  } catch (err) {
    reportError("complete", err);
    return fail("seller.signup.errors.generic", 500);
  }
}

async function cleanupUser(store: SignupStore, userId: string): Promise<void> {
  try {
    await store.deleteUser(userId);
  } catch (err) {
    reportError("cleanup", err);
  }
}
