import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import {
  AdminForbiddenError,
  AdminUnauthorizedError,
  E2E_ADMIN_ACTOR_EMAIL,
  E2E_ADMIN_COOKIE_NAME,
  evaluateAdminAccess,
  isE2EAdminReadOnlyCookieAllowed,
  type AdminAccessDeps,
  type AdminUser,
} from "./auth";
import {
  createAdminAuthServerClient,
  hasSupabaseAuthEnv,
} from "./supabase-auth";

export interface RequireAdminOptions {
  deps?: AdminAccessDeps;
  redirectFn?: (path: string) => never;
  /** Faqat GET o'qish sahifalarida (masalan, preview) yoqiladi; server action va API route'larda TAQIQLANGAN. */
  allowE2EFixtureReadOnly?: boolean;
  e2eCookieValue?: string;
  isE2EEnabled?: boolean;
}

async function defaultDeps(): Promise<AdminAccessDeps> {
  if (!hasSupabaseAuthEnv()) {
    return {
      getUser: async () => null,
      signOut: async () => {},
    };
  }
  const supabase = await createAdminAuthServerClient();
  return {
    getUser: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) return null;
      return { id: data.user.id, email: data.user.email ?? null };
    },
    signOut: async () => {
      await supabase.auth.signOut();
    },
  };
}

/**
 * Har bir admin server sahifasi va Server Action ichida chaqiriladi:
 * - sessiya yo'q → /admin/login ga yo'naltiradi;
 * - ruxsat ro'yxatida yo'q yoki ADMIN_EMAILS bo'sh → sessiyaga tegmasdan AdminForbiddenError (403).
 */
export async function requireAdmin(
  options?: RequireAdminOptions,
): Promise<AdminUser> {
  if (options?.allowE2EFixtureReadOnly === true) {
    const e2eEnabled = options.isE2EEnabled ?? isE2EFixturesEnabled();
    if (e2eEnabled) {
      const cookieVal =
        options.e2eCookieValue !== undefined
          ? options.e2eCookieValue
          : (await cookies()).get(E2E_ADMIN_COOKIE_NAME)?.value;
      if (
        isE2EAdminReadOnlyCookieAllowed({
          cookieValue: cookieVal,
          method: "GET",
          e2eEnabled,
        })
      ) {
        return {
          id: "00000000-0000-4000-8000-00000000e2e0",
          email: E2E_ADMIN_ACTOR_EMAIL,
        };
      }
    }
  }

  const deps = options?.deps ?? (await defaultDeps());
  const redirectFn = options?.redirectFn ?? redirect;
  const decision = await evaluateAdminAccess(deps);

  if (decision.status === "unauthenticated") {
    return redirectFn("/admin/login");
  }

  if (decision.status === "forbidden") {
    throw new AdminForbiddenError();
  }

  return decision.user;
}

/**
 * Admin API route handler'lar uchun qat'iy tekshiruv (redirect emas, 401/403 xato tashlaydi;
 * E2E cookie hech qachon qabul qilinmaydi).
 */
export async function requireAdminRoute(
  depsOverride?: AdminAccessDeps,
): Promise<AdminUser> {
  const deps = depsOverride ?? (await defaultDeps());
  const decision = await evaluateAdminAccess(deps);

  if (decision.status === "unauthenticated") {
    throw new AdminUnauthorizedError();
  }

  if (decision.status === "forbidden") {
    throw new AdminForbiddenError();
  }

  return decision.user;
}
