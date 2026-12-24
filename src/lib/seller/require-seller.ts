import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { parseWorkspaceAccess, UNLIMITED_ACCESS } from "@/lib/access";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import {
  createAdminAuthServerClient,
  hasSupabaseAuthEnv,
} from "@/lib/admin/supabase-auth";
import {
  E2E_SELLER_ACTOR_EMAIL,
  E2E_SELLER_COOKIE_NAME,
  E2E_SELLER_USER_ID,
  E2E_SELLER_WORKSPACE_ID,
  E2E_OPERATOR_COOKIE_VALUE,
  evaluateSellerAccess,
  isOperator,
  isE2ESellerCookieAllowed,
  type SellerAccessDeps,
  type SellerRole,
  type SellerSession,
} from "./auth";

export interface RequireSellerOptions {
  deps?: SellerAccessDeps;
  redirectFn?: (path: string) => never;
  allowMustChangePassword?: boolean;
  allowE2EFixtureReadOnly?: boolean;
  /** Operatorga ruxsat. Belgilanmasa operator "Buyurtmalar"ga qaytariladi. */
  allowOperator?: boolean;
  e2eCookieValue?: string;
  isE2EEnabled?: boolean;
}

export async function loadSellerMembershipByUserId(
  userId: string,
): Promise<SellerSession | null> {
  const db = adminDb();
  const { data: member, error: memberErr } = await db
    .from("workspace_members")
    .select("user_id, workspace_id, role, email, must_change_password")
    .eq("user_id", userId)
    .maybeSingle();

  // Baza xatosi "a'zo emas" degani emas: aks holda sotuvchi bir lahzalik uzilishda chiqarib yuboriladi
  if (memberErr) throw new Error(`workspace_members: ${memberErr.message}`);
  if (!member) return null;

  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select(
      "id, name, slug, telegram_chat_id, plan, is_trial, access_until, blocked_at",
    )
    .eq("id", member.workspace_id)
    .maybeSingle();

  if (wsErr) throw new Error(`workspaces: ${wsErr.message}`);
  if (!ws) return null;

  const rawChatId =
    ws.telegram_chat_id !== null && ws.telegram_chat_id !== undefined
      ? String(ws.telegram_chat_id)
      : null;

  return {
    userId: member.user_id,
    email: member.email ?? "",
    workspaceId: ws.id,
    workspaceName: ws.name,
    workspaceSlug: ws.slug,
    role: member.role as SellerRole,
    mustChangePassword: Boolean(member.must_change_password),
    telegramConnected: Boolean(rawChatId),
    telegramChatLast4: rawChatId ? rawChatId.slice(-4) : null,
    access: parseWorkspaceAccess(ws),
  };
}

async function defaultDeps(): Promise<SellerAccessDeps> {
  if (!hasSupabaseAuthEnv()) {
    return {
      getUser: async () => null,
      getMembership: async () => null,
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
    getMembership: async (userId: string) => {
      return loadSellerMembershipByUserId(userId);
    },
    signOut: async () => {
      await supabase.auth.signOut({ scope: "local" });
    },
  };
}

/**
 * Har bir /kabinet server sahifasi va Server Action ichida chaqiriladi:
 * - sessiya yo'q → /kabinet/login
 * - a'zo emas va ADMIN_EMAILS da → /kabinet/admin-eslatma (signOut qilinmaydi)
 * - a'zo emas → signOut + /kabinet/login?error=no_access
 * - operator va allowOperator belgilanmagan → /kabinet/buyurtmalar (yangi sahifa ham standart holda yopiq)
 * - must_change_password=true → /kabinet/parol (agar allowMustChangePassword=false)
 */
export async function requireSeller(
  options?: RequireSellerOptions,
): Promise<SellerSession> {
  const redirectFn = options?.redirectFn ?? redirect;
  if (options?.allowE2EFixtureReadOnly === true) {
    const e2eEnabled = options.isE2EEnabled ?? isE2EFixturesEnabled();
    if (e2eEnabled) {
      const cookieVal =
        options.e2eCookieValue !== undefined
          ? options.e2eCookieValue
          : (await cookies()).get(E2E_SELLER_COOKIE_NAME)?.value;
      if (
        isE2ESellerCookieAllowed({
          cookieValue: cookieVal,
          method: "GET",
          e2eEnabled,
        })
      ) {
        const operator = cookieVal === E2E_OPERATOR_COOKIE_VALUE;
        if (operator && options.allowOperator !== true) {
          return redirectFn("/kabinet/buyurtmalar");
        }
        return {
          userId: E2E_SELLER_USER_ID,
          email: E2E_SELLER_ACTOR_EMAIL,
          workspaceId: E2E_SELLER_WORKSPACE_ID,
          workspaceName: "E2E Sotuvchi Do'koni",
          workspaceSlug: "e2e-seller",
          role: operator ? "operator" : "owner",
          mustChangePassword: false,
          telegramConnected: false,
          telegramChatLast4: null,
          access: UNLIMITED_ACCESS,
        };
      }
    }
  }

  const deps = options?.deps ?? (await defaultDeps());
  const decision = await evaluateSellerAccess(deps);

  if (decision.status === "unauthenticated") {
    return redirectFn("/kabinet/login");
  }

  if (decision.status === "admin_only") {
    return redirectFn("/kabinet/admin-eslatma");
  }

  if (decision.status === "no_access") {
    return redirectFn("/kabinet/login?error=no_access");
  }

  if (
    decision.session.mustChangePassword &&
    options?.allowMustChangePassword !== true
  ) {
    return redirectFn("/kabinet/parol");
  }

  if (isOperator(decision.session) && options?.allowOperator !== true) {
    return redirectFn("/kabinet/buyurtmalar");
  }

  return decision.session;
}
