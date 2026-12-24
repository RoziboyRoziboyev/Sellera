import "server-only";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/admin/csrf";
import { createAdminAuthRouteClient, hasSupabaseAuthEnv } from "@/lib/admin/supabase-auth";
import { checkRateLimit, extractClientIp, hitPostgresRateLimit } from "@/lib/rate-limit";
import { E2E_SELLER_COOKIE_NAME } from "@/lib/seller/auth";
import { tSeller, type SellerMessageKey } from "@/lib/seller/i18n";
import { isSignupFixtureMode } from "@/lib/signup/store";
import { createSignupToken, hashSignupToken } from "@/lib/signup/tokens";
import { getResetStore, type ResetStore } from "./store";
import { RESET_START_PREFIX } from "./telegram";

const RESET_COOKIE = "sellera_reset";
const RESET_COOKIE_PATH = "/api/kabinet/reset";
const RESET_TTL_SEC = 15 * 60;

const startSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) });
const completeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/),
  password: z.string().min(10).max(200),
});

export interface ResetDeps {
  store?: ResetStore;
  siteUrlEnv?: string;
  botUsername?: string;
  hitRateLimit?: (key: string, windowSec: number, max: number) => Promise<boolean>;
  /** Yangi parol bilan kiradi va boshqa qurilmalardagi sessiyalarni yopadi. */
  signIn?: (
    request: Request,
    response: NextResponse,
    email: string,
    password: string,
  ) => Promise<boolean>;
}

function json(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function fail(key: SellerMessageKey, status: number, extra: Record<string, unknown> = {}) {
  return json({ error: tSeller(key), ...extra }, status);
}

function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.split("=");
    if (key.trim() === name) return rest.join("=").trim() || undefined;
  }
  return undefined;
}

async function defaultHitRateLimit(key: string, windowSec: number, max: number) {
  if (isSignupFixtureMode()) return checkRateLimit(key, 1000, windowSec * 1000).allowed;
  return hitPostgresRateLimit(key, windowSec, max);
}

async function defaultSignIn(
  request: Request,
  response: NextResponse,
  email: string,
  password: string,
): Promise<boolean> {
  if (isSignupFixtureMode()) {
    response.cookies.set(E2E_SELLER_COOKIE_NAME, "1", { path: "/" });
    return true;
  }
  const { auth } = createAdminAuthRouteClient(request, response);
  const { data, error } = await auth.signInWithPassword({ email, password });
  if (error || !data.user) return false;
  const { error: othersErr } = await auth.signOut({ scope: "others" });
  if (othersErr) console.error("[reset] boshqa sessiyalar yopilmadi:", othersErr.code);
  return true;
}

function reportError(scope: string, err: unknown): void {
  console.error(`[reset:${scope}]`, err instanceof Error ? err.message : "Noma'lum xato");
}

/** 1-qadam: email. Bunday akkaunt bor-yo'qligi aytilmaydi, javob doim bir xil. */
export async function handleResetStart(request: Request, deps?: ResetDeps): Promise<NextResponse> {
  if (!isSameOriginRequest(request, deps?.siteUrlEnv ?? process.env.NEXT_PUBLIC_SITE_URL)) {
    return fail("seller.errors.forbidden", 403);
  }
  const parsed = startSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("seller.signup.errors.email", 400);
  const { email } = parsed.data;

  const hit = deps?.hitRateLimit ?? defaultHitRateLimit;
  const emailKey = createHash("sha256").update(email).digest("hex").slice(0, 32);
  try {
    if (
      !(await hit(`reset:ip:${extractClientIp(request)}`, 3600, 10)) ||
      !(await hit(`reset:em:${emailKey}`, 3600, 5)) ||
      !(await hit("reset:all", 86400, 500))
    ) {
      return fail("seller.signup.errors.rateLimited", 429);
    }
    const botUsername = (
      deps?.botUsername ??
      process.env.TELEGRAM_BOT_USERNAME?.trim() ??
      (isSignupFixtureMode() ? "Sellera_uzbot" : "")
    ).replace(/^@/, "");
    if (!botUsername) return fail("seller.signup.errors.generic", 503);

    const browserToken = createSignupToken();
    const telegramToken = createSignupToken();
    await (deps?.store ?? getResetStore()).create({
      browserHash: hashSignupToken(browserToken),
      telegramHash: hashSignupToken(telegramToken),
      email,
    });
    const response = json({
      ok: true,
      telegramUrl: `https://t.me/${botUsername}?start=${RESET_START_PREFIX}${telegramToken}`,
    });
    response.cookies.set(RESET_COOKIE, browserToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: RESET_COOKIE_PATH,
      maxAge: RESET_TTL_SEC,
    });
    return response;
  } catch (err) {
    reportError("start", err);
    return fail("seller.signup.errors.generic", 500);
  }
}

/** 2-qadam: botdagi kod + yangi parol. Kod faqat so'rov yuborilgan brauzerda ishlaydi. */
export async function handleResetComplete(
  request: Request,
  deps?: ResetDeps,
): Promise<NextResponse> {
  if (!isSameOriginRequest(request, deps?.siteUrlEnv ?? process.env.NEXT_PUBLIC_SITE_URL)) {
    return fail("seller.errors.forbidden", 403);
  }
  const token = readCookie(request, RESET_COOKIE);
  if (!token) return fail("seller.reset.errors.expired", 410, { restart: true });
  const parsed = completeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail(
      parsed.error.issues[0]?.path[0] === "code"
        ? "seller.reset.errors.wrong"
        : "seller.password.tooShort",
      400,
    );
  }
  const hit = deps?.hitRateLimit ?? defaultHitRateLimit;
  const store = deps?.store ?? getResetStore();
  try {
    if (!(await hit(`reset:done:${extractClientIp(request)}`, 3600, 30))) {
      return fail("seller.signup.errors.rateLimited", 429);
    }
    if (!deps?.signIn && !isSignupFixtureMode() && !hasSupabaseAuthEnv()) {
      return fail("seller.signup.errors.generic", 503);
    }
    const consumed = await store.consume(hashSignupToken(token), parsed.data.code);
    if (consumed.result === "wrong") return fail("seller.reset.errors.wrong", 400);
    if (consumed.result !== "ok") {
      return fail(`seller.reset.errors.${consumed.result}`, 410, { restart: true });
    }
    const user = await store.setPassword(consumed.userId, parsed.data.password);
    if (!user) return fail("seller.reset.errors.failed", 502, { restart: true });

    const response = json({ ok: true, redirectTo: "/kabinet" });
    const signedIn = await (deps?.signIn ?? defaultSignIn)(
      request,
      response,
      user.email,
      parsed.data.password,
    );
    const final = signedIn ? response : json({ ok: true, redirectTo: "/kabinet/login" });
    final.cookies.set(RESET_COOKIE, "", { path: RESET_COOKIE_PATH, maxAge: 0 });
    return final;
  } catch (err) {
    reportError("complete", err);
    return fail("seller.signup.errors.generic", 500);
  }
}
