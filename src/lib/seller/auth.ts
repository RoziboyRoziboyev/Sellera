import { createHash } from "node:crypto";
import type { WorkspaceAccess } from "@/lib/access";
import { isAllowedAdminEmail } from "@/lib/admin/auth";

export const E2E_SELLER_COOKIE_NAME = "sellera_e2e_seller";
export const E2E_OPERATOR_COOKIE_VALUE = "operator";
export const E2E_SELLER_ACTOR_EMAIL = "e2e-seller@sellera.test";
export const E2E_SELLER_USER_ID = "00000000-0000-4000-8000-00000000e2e1";
export const E2E_SELLER_WORKSPACE_ID = "00000000-0000-4000-8000-00000000e2e2";

export type SellerRole = "owner" | "admin" | "marketer" | "viewer" | "operator";

/** Operator faqat ochiq belgilangan sahifa va amallarga kiradi */
export function isOperator(session: { role: SellerRole }): boolean {
  return session.role === "operator";
}

export interface SellerSession {
  userId: string;
  email: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: SellerRole;
  mustChangePassword: boolean;
  telegramConnected: boolean;
  telegramChatLast4: string | null;
  access: WorkspaceAccess;
}

export interface SellerAuthUser {
  id: string;
  email: string | null;
}

export interface SellerAccessDeps {
  getUser(): Promise<SellerAuthUser | null>;
  getMembership(userId: string): Promise<SellerSession | null>;
  signOut(): Promise<void>;
  adminEmailsEnv?: string;
}

export type SellerAccessDecision =
  | { status: "unauthenticated" }
  | { status: "admin_only"; email: string }
  | { status: "no_access" }
  | { status: "allowed"; session: SellerSession };

export function sellerLoginIpRateLimitKey(ip: string): string {
  const normalized = ip.trim() || "unknown";
  return `sel:login:ip:${normalized}`;
}

export function sellerLoginEmailRateLimitKey(email: string): string {
  const hash = createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex")
    .slice(0, 32);
  return `sel:login:em:${hash}`;
}

export function sellerPasswordRateLimitKey(email: string): string {
  const hash = createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex")
    .slice(0, 32);
  return `sel:pwd:${hash}`;
}

/**
 * E2E sotuvchi cookie'si FAQAT test/lokal muhitda (NODE_ENV !== 'production' va
 * VERCEL_ENV !== 'production') va faqat GET o'qish sahifalarida ruxsat etiladi.
 */
export function isE2ESellerCookieAllowed(input: {
  cookieValue?: string | null;
  method: string;
  e2eEnabled: boolean;
  hasNextActionHeader?: boolean;
  nodeEnv?: string;
  vercelEnv?: string;
}): boolean {
  const nodeEnv = input.nodeEnv ?? process.env.NODE_ENV;
  const vercelEnv = input.vercelEnv ?? process.env.VERCEL_ENV;
  if (nodeEnv === "production" || vercelEnv === "production") {
    return false;
  }
  if (!input.e2eEnabled) return false;
  if (input.method !== "GET") return false;
  if (input.hasNextActionHeader) return false;
  return input.cookieValue === "1" || input.cookieValue === E2E_OPERATOR_COOKIE_VALUE;
}

export async function evaluateSellerAccess(
  deps: SellerAccessDeps,
): Promise<SellerAccessDecision> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "unauthenticated" };
  }

  const membership = await deps.getMembership(user.id);
  if (!membership) {
    if (isAllowedAdminEmail(user.email, deps.adminEmailsEnv)) {
      return {
        status: "admin_only",
        email: (user.email ?? "").trim().toLowerCase(),
      };
    }
    await deps.signOut();
    return { status: "no_access" };
  }

  return { status: "allowed", session: membership };
}
