import "server-only";
import { redirect } from "next/navigation";
import {
  AdminForbiddenError,
  evaluateAdminAccess,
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
 * Har bir admin server sahifasi ichida chaqiriladi:
 * - sessiya yo'q → /admin/login ga yo'naltiradi;
 * - ruxsat ro'yxatida yo'q yoki ADMIN_EMAILS bo'sh → signOut + AdminForbiddenError (403).
 */
export async function requireAdmin(
  options?: RequireAdminOptions,
): Promise<AdminUser> {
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
