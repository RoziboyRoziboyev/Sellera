import { createHash } from "node:crypto";

export interface AdminUser {
  id: string;
  email: string;
}

export class AdminUnauthorizedError extends Error {
  readonly statusCode = 401;

  constructor(message = "Avtorizatsiya talab qilinadi") {
    super(message);
    this.name = "AdminUnauthorizedError";
  }
}

export class AdminForbiddenError extends Error {
  readonly statusCode = 403;

  constructor(message = "Kirishga ruxsat berilmagan") {
    super(message);
    this.name = "AdminForbiddenError";
  }
}

/**
 * ADMIN_EMAILS env satrini (vergul bilan ajratilgan) kichik harfdagi to'plamga aylantiradi.
 * Bo'sh yoki o'rnatilmagan bo'lsa bo'sh to'plam qaytaradi (panel to'liq yopiq).
 */
export function parseAdminEmails(raw: string | undefined): Set<string> {
  if (!raw) return new Set<string>();
  const emails = raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0 && item.includes("@"));
  return new Set(emails);
}

export function isAllowedAdminEmail(
  email: string | null | undefined,
  rawAdminEmails = process.env.ADMIN_EMAILS,
): boolean {
  const allowed = parseAdminEmails(rawAdminEmails);
  if (allowed.size === 0) return false;
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;
  return allowed.has(normalized);
}

export function adminLoginIpRateLimitKey(ip: string): string {
  return `adm:login:ip:${ip}`;
}

/**
 * Email bo'yicha rate limit kaliti — xom email kalitga yozilmaydi (sha256).
 */
export function adminLoginEmailRateLimitKey(email: string): string {
  const digest = createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex");
  return `adm:login:em:${digest}`;
}

export type AdminAccessDecision =
  | { status: "ok"; user: AdminUser }
  | { status: "unauthenticated" }
  | { status: "forbidden" };

export interface AdminAccessDeps {
  getUser: () => Promise<{ id: string; email?: string | null } | null>;
  signOut: () => Promise<void>;
  adminEmailsEnv?: string;
}

export async function evaluateAdminAccess(
  deps: AdminAccessDeps,
): Promise<AdminAccessDecision> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "unauthenticated" };
  }

  const rawEmails =
    deps.adminEmailsEnv !== undefined
      ? deps.adminEmailsEnv
      : process.env.ADMIN_EMAILS;

  if (!isAllowedAdminEmail(user.email, rawEmails)) {
    try {
      await deps.signOut();
    } catch {
      // Server Component kontekstida cookie yozish cheklangan bo'lsa ham 403 qaytariladi
    }
    return { status: "forbidden" };
  }

  return {
    status: "ok",
    user: {
      id: user.id,
      email: user.email!.trim().toLowerCase(),
    },
  };
}
