import { NextResponse } from "next/server";
import { z } from "zod";
import { isAllowedAdminEmail } from "@/lib/admin/auth";
import { isSameOriginRequest } from "@/lib/admin/csrf";
import {
  createAdminAuthRouteClient,
  hasSupabaseAuthEnv,
} from "@/lib/admin/supabase-auth";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import {
  checkRateLimit,
  extractClientIp,
  hitPostgresRateLimit,
} from "@/lib/rate-limit";
import {
  sellerLoginEmailRateLimitKey,
  sellerLoginIpRateLimitKey,
  type SellerSession,
} from "./auth";
import { tSeller } from "./i18n";
import { loadSellerMembershipByUserId } from "./require-seller";

const loginBodySchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

export interface SellerLoginAuthAdapter {
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<{ user: { id: string; email?: string | null } | null; error: boolean }>;
  signOut(): Promise<void>;
}

export interface SellerLoginDeps {
  siteUrlEnv?: string;
  adminEmailsEnv?: string;
  hasAuthEnv?: () => boolean;
  hitRateLimit?: (key: string, windowSec: number, max: number) => Promise<boolean>;
  getMembership?: (userId: string) => Promise<SellerSession | null>;
  createAuth?: (response: NextResponse) => SellerLoginAuthAdapter;
}

async function defaultHitRateLimit(
  key: string,
  windowSec: number,
  max: number,
): Promise<boolean> {
  if (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return checkRateLimit(key, max, windowSec * 1000).allowed;
  }
  return hitPostgresRateLimit(key, windowSec, max);
}

function noStoreJson(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function handleSellerLogin(
  request: Request,
  deps?: SellerLoginDeps,
): Promise<NextResponse> {
  const siteUrlEnv =
    deps?.siteUrlEnv !== undefined
      ? deps.siteUrlEnv
      : process.env.NEXT_PUBLIC_SITE_URL;
  if (!isSameOriginRequest(request, siteUrlEnv)) {
    return noStoreJson({ error: tSeller("seller.errors.forbidden") }, 403);
  }

  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return noStoreJson({ error: tSeller("seller.login.invalidCredentials") }, 400);
  }

  const parsed = loginBodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return noStoreJson({ error: tSeller("seller.login.invalidCredentials") }, 400);
  }

  const { email, password } = parsed.data;
  const hitLimit = deps?.hitRateLimit ?? defaultHitRateLimit;
  const ip = extractClientIp(request);

  // Ikkala limit signInWithPassword'dan OLDIN tekshiriladi: IP 5/daq va email 10/15 daq
  const ipAllowed = await hitLimit(sellerLoginIpRateLimitKey(ip), 60, 5);
  const emailAllowed = await hitLimit(
    sellerLoginEmailRateLimitKey(email),
    900,
    10,
  );
  if (!ipAllowed || !emailAllowed) {
    return noStoreJson({ error: tSeller("seller.login.rateLimited") }, 429);
  }

  const authEnvOk = (deps?.hasAuthEnv ?? hasSupabaseAuthEnv)();
  if (!authEnvOk) {
    return noStoreJson({ error: tSeller("seller.login.unavailable") }, 503);
  }

  const response = noStoreJson({ ok: true, redirectTo: "/kabinet" }, 200);
  const auth: SellerLoginAuthAdapter = deps?.createAuth
    ? deps.createAuth(response)
    : (() => {
        const supabase = createAdminAuthRouteClient(request, response);
        return {
          async signInWithPassword(em: string, pw: string) {
            const { data, error } = await supabase.auth.signInWithPassword({
              email: em,
              password: pw,
            });
            return {
              user: data.user
                ? { id: data.user.id, email: data.user.email ?? null }
                : null,
              error: Boolean(error),
            };
          },
          async signOut() {
            await supabase.auth.signOut({ scope: "local" });
          },
        };
      })();

  const signInRes = await auth.signInWithPassword(email, password);
  if (signInRes.error || !signInRes.user) {
    return noStoreJson({ error: tSeller("seller.login.invalidCredentials") }, 401);
  }

  const getMembership = deps?.getMembership ?? loadSellerMembershipByUserId;
  let membership: SellerSession | null;
  try {
    membership = await getMembership(signInRes.user.id);
  } catch (err) {
    console.error("[seller:login]", err instanceof Error ? err.message : "Noma'lum xato");
    return noStoreJson({ error: tSeller("seller.login.unavailable") }, 503);
  }
  if (!membership) {
    if (isAllowedAdminEmail(signInRes.user.email, deps?.adminEmailsEnv)) {
      const adminNotice = noStoreJson(
        { ok: true, redirectTo: "/kabinet/admin-eslatma" },
        200,
      );
      for (const cookie of response.cookies.getAll()) {
        adminNotice.cookies.set(cookie);
      }
      return adminNotice;
    }

    await auth.signOut();
    const forbidden = noStoreJson(
      { error: tSeller("seller.login.noAccess") },
      403,
    );
    for (const cookie of response.cookies.getAll()) {
      forbidden.cookies.set(cookie);
    }
    return forbidden;
  }

  const target = membership.mustChangePassword ? "/kabinet/parol" : "/kabinet";
  if (target !== "/kabinet") {
    const redirectJson = noStoreJson({ ok: true, redirectTo: target }, 200);
    for (const cookie of response.cookies.getAll()) {
      redirectJson.cookies.set(cookie);
    }
    return redirectJson;
  }

  return response;
}

export interface SellerLogoutDeps {
  siteUrlEnv?: string;
  hasAuthEnv?: () => boolean;
  signOut?: (request: Request, response: NextResponse) => Promise<void>;
}

export async function handleSellerLogout(
  request: Request,
  deps?: SellerLogoutDeps,
): Promise<NextResponse> {
  const siteUrlEnv =
    deps?.siteUrlEnv !== undefined
      ? deps.siteUrlEnv
      : process.env.NEXT_PUBLIC_SITE_URL;
  if (!isSameOriginRequest(request, siteUrlEnv)) {
    return noStoreJson({ error: tSeller("seller.errors.forbidden") }, 403);
  }

  const wantsJson = request.headers.get("accept")?.includes("application/json");
  const response = wantsJson
    ? noStoreJson({ ok: true }, 200)
    : NextResponse.redirect(new URL("/kabinet/login", request.url), {
        status: 303,
        headers: { "Cache-Control": "private, no-store" },
      });

  const authEnvOk = (deps?.hasAuthEnv ?? hasSupabaseAuthEnv)();
  if (authEnvOk) {
    if (deps?.signOut) {
      await deps.signOut(request, response);
    } else {
      const supabase = createAdminAuthRouteClient(request, response);
      // Faqat shu qurilma: telefonda chiqish kompyuterdagi sessiyani yopmasin
      await supabase.auth.signOut({ scope: "local" });
    }
  }

  return response;
}
