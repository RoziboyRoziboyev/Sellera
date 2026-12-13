import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";

export function hasSupabaseAuthEnv(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim(),
  );
}

function getSupabasePublicConfig(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL yoki NEXT_PUBLIC_SUPABASE_ANON_KEY o'rnatilmagan",
    );
  }
  return { url, anonKey };
}

/**
 * Server Component / Server Function uchun @supabase/ssr client.
 */
export async function createAdminAuthServerClient() {
  const { url, anonKey } = getSupabasePublicConfig();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Component ichida cookie set chaqirilsa Next.js e'tiborsiz qoldiradi
        }
      },
    },
  });
}

function parseRequestCookies(
  request: Request,
): Array<{ name: string; value: string }> {
  const header = request.headers.get("cookie");
  if (!header) return [];
  const out: Array<{ name: string; value: string }> = [];
  for (const part of header.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (!name) continue;
    try {
      out.push({ name, value: decodeURIComponent(value) });
    } catch {
      out.push({ name, value });
    }
  }
  return out;
}

/**
 * Route Handler (/api/admin/login, /api/admin/logout) uchun @supabase/ssr client.
 */
export function createAdminAuthRouteClient(
  request: Request,
  response: NextResponse,
) {
  const { url, anonKey } = getSupabasePublicConfig();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return parseRequestCookies(request);
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });
}
