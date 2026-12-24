import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import {
  E2E_ADMIN_COOKIE_NAME,
  isAllowedAdminEmail,
  isE2EAdminReadOnlyCookieAllowed,
  parseAdminEmails,
} from "@/lib/admin/auth";
import {
  E2E_SELLER_COOKIE_NAME,
  isE2ESellerCookieAllowed,
} from "@/lib/seller/auth";
import { tAdmin } from "@/lib/admin/i18n";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";

export const config = {
  matcher: ["/admin", "/admin/:path*", "/kabinet", "/kabinet/:path*"],
};

function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function redirectTo(request: NextRequest, path: string): NextResponse {
  return applySecurityHeaders(
    NextResponse.redirect(new URL(path, request.url)),
  );
}

/**
 * Next.js 16 proxy — /admin/* so'rovlarini tekshiradi:
 * - sessiyasiz foydalanuvchini /admin/login ga yo'naltiradi;
 * - ruxsat ro'yxatida bo'lmagan foydalanuvchiga sessiyasiga tegmasdan 403 qaytaradi.
 * Eslatma: bu birinchi qatlam; har bir sahifa ichida requireAdmin() ham chaqiriladi.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (pathname === "/kabinet" || pathname.startsWith("/kabinet/")) {
    if (pathname === "/kabinet/login" || pathname === "/kabinet/parolni-tiklash") {
      return applySecurityHeaders(NextResponse.next());
    }
    if (
      isE2ESellerCookieAllowed({
        cookieValue: request.cookies.get(E2E_SELLER_COOKIE_NAME)?.value,
        method: request.method,
        e2eEnabled: isE2EFixturesEnabled(),
        hasNextActionHeader: request.headers.has("next-action"),
      })
    ) {
      return applySecurityHeaders(NextResponse.next());
    }
    if (!supabaseUrl || !supabaseAnonKey) {
      return redirectTo(request, "/kabinet/login");
    }
    const response = NextResponse.next({ request });
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    });
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return redirectTo(request, "/kabinet/login");
    }
    return applySecurityHeaders(response);
  }

  if (pathname === "/admin/login") {
    if (
      !supabaseUrl ||
      !supabaseAnonKey ||
      parseAdminEmails(process.env.ADMIN_EMAILS).size === 0
    ) {
      return applySecurityHeaders(NextResponse.next());
    }

    const response = NextResponse.next({ request });
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    });

    const { data } = await supabase.auth.getUser();
    if (data.user && isAllowedAdminEmail(data.user.email)) {
      const target = redirectTo(request, "/admin");
      for (const cookie of response.cookies.getAll()) {
        target.cookies.set(cookie);
      }
      return target;
    }

    return applySecurityHeaders(response);
  }

  if (
    isE2EAdminReadOnlyCookieAllowed({
      cookieValue: request.cookies.get(E2E_ADMIN_COOKIE_NAME)?.value,
      method: request.method,
      e2eEnabled: isE2EFixturesEnabled(),
      hasNextActionHeader: request.headers.has("next-action"),
    })
  ) {
    return applySecurityHeaders(NextResponse.next());
  }

  if (!supabaseUrl || !supabaseAnonKey) {
    return redirectTo(request, "/admin/login");
  }

  const response = NextResponse.next({ request });
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return redirectTo(request, "/admin/login");
  }

  if (!isAllowedAdminEmail(data.user.email)) {
    const html = `<!DOCTYPE html><html lang="uz"><head><meta charset="utf-8"/><meta name="robots" content="noindex, nofollow"/><title>403 — ${tAdmin("admin.errors.forbiddenTitle")}</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;max-width:32rem;margin:4rem auto"><h1>403 — ${tAdmin("admin.errors.forbiddenTitle")}</h1><p>${tAdmin("admin.errors.forbidden")}</p><p style="display:flex;gap:1rem;flex-wrap:wrap"><a href="/kabinet">${tAdmin("admin.errors.goToKabinet")}</a><a href="/admin/login">${tAdmin("admin.errors.backToLogin")}</a></p></body></html>`;
    const forbidden = new NextResponse(html, {
      status: 403,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
    for (const cookie of response.cookies.getAll()) {
      forbidden.cookies.set(cookie);
    }
    return applySecurityHeaders(forbidden);
  }

  return applySecurityHeaders(response);
}
