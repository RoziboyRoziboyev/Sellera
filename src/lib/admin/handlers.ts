import { NextResponse } from "next/server";
import { z } from "zod";
import {
  adminLoginEmailRateLimitKey,
  adminLoginIpRateLimitKey,
  isAllowedAdminEmail,
  parseAdminEmails,
} from "./auth";
import { isSameOriginRequest } from "./csrf";
import { tAdmin } from "./i18n";
import { createAdminAuthRouteClient, hasSupabaseAuthEnv } from "./supabase-auth";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import {
  checkRateLimit,
  extractClientIp,
  hitPostgresRateLimit,
} from "@/lib/rate-limit";

const loginBodySchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

export interface LoginAuthAdapter {
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<{ user: { id: string; email?: string | null } | null; error: boolean }>;
  signOut(): Promise<void>;
}

export interface AdminLoginDeps {
  siteUrlEnv?: string;
  adminEmailsEnv?: string;
  hasAuthEnv?: () => boolean;
  hitRateLimit?: (key: string, windowSec: number, max: number) => Promise<boolean>;
  createAuth?: (response: NextResponse) => LoginAuthAdapter;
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

export async function handleAdminLogin(
  request: Request,
  deps?: AdminLoginDeps,
): Promise<NextResponse> {
  const siteUrlEnv =
    deps?.siteUrlEnv !== undefined
      ? deps.siteUrlEnv
      : process.env.NEXT_PUBLIC_SITE_URL;
  if (!isSameOriginRequest(request, siteUrlEnv)) {
    return noStoreJson({ error: tAdmin("admin.errors.forbidden") }, 403);
  }

  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return noStoreJson({ error: tAdmin("admin.login.invalidCredentials") }, 400);
  }

  const parsed = loginBodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return noStoreJson({ error: tAdmin("admin.login.invalidCredentials") }, 400);
  }

  const { email, password } = parsed.data;
  const hitLimit = deps?.hitRateLimit ?? defaultHitRateLimit;
  const ip = extractClientIp(request);

  // Ikkala limit signInWithPassword'dan OLDIN tekshiriladi: IP 5/daq va email 10/15 daq
  const ipAllowed = await hitLimit(adminLoginIpRateLimitKey(ip), 60, 5);
  const emailAllowed = await hitLimit(
    adminLoginEmailRateLimitKey(email),
    900,
    10,
  );
  if (!ipAllowed || !emailAllowed) {
    return noStoreJson({ error: tAdmin("admin.login.rateLimited") }, 429);
  }

  const authEnvOk = (deps?.hasAuthEnv ?? hasSupabaseAuthEnv)();
  const adminEmailsEnv =
    deps?.adminEmailsEnv !== undefined
      ? deps.adminEmailsEnv
      : process.env.ADMIN_EMAILS;
  if (!authEnvOk || parseAdminEmails(adminEmailsEnv).size === 0) {
    return noStoreJson({ error: tAdmin("admin.errors.forbidden") }, 403);
  }

  const response = noStoreJson({ ok: true }, 200);
  const auth: LoginAuthAdapter = deps?.createAuth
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
            await supabase.auth.signOut();
          },
        };
      })();

  const signInRes = await auth.signInWithPassword(email, password);
  if (signInRes.error || !signInRes.user) {
    return noStoreJson({ error: tAdmin("admin.login.invalidCredentials") }, 401);
  }

  if (!isAllowedAdminEmail(signInRes.user.email, adminEmailsEnv)) {
    await auth.signOut();
    const forbidden = noStoreJson(
      { error: tAdmin("admin.errors.forbidden") },
      403,
    );
    for (const cookie of response.cookies.getAll()) {
      forbidden.cookies.set(cookie);
    }
    return forbidden;
  }

  return response;
}

export interface AdminLogoutDeps {
  siteUrlEnv?: string;
  hasAuthEnv?: () => boolean;
  signOut?: (request: Request, response: NextResponse) => Promise<void>;
}

export async function handleAdminLogout(
  request: Request,
  deps?: AdminLogoutDeps,
): Promise<NextResponse> {
  const siteUrlEnv =
    deps?.siteUrlEnv !== undefined
      ? deps.siteUrlEnv
      : process.env.NEXT_PUBLIC_SITE_URL;
  if (!isSameOriginRequest(request, siteUrlEnv)) {
    return noStoreJson({ error: tAdmin("admin.errors.forbidden") }, 403);
  }

  const wantsJson = request.headers.get("accept")?.includes("application/json");
  const response = wantsJson
    ? noStoreJson({ ok: true }, 200)
    : NextResponse.redirect(new URL("/admin/login", request.url), {
        status: 303,
        headers: { "Cache-Control": "private, no-store" },
      });

  const authEnvOk = (deps?.hasAuthEnv ?? hasSupabaseAuthEnv)();
  if (authEnvOk) {
    if (deps?.signOut) {
      await deps.signOut(request, response);
    } else {
      const supabase = createAdminAuthRouteClient(request, response);
      await supabase.auth.signOut();
    }
  }

  return response;
}
