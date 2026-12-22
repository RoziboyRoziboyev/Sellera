import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  AdminForbiddenError,
  adminLoginEmailRateLimitKey,
  adminLoginIpRateLimitKey,
  evaluateAdminAccess,
  isAllowedAdminEmail,
  parseAdminEmails,
} from "@/lib/admin/auth";
import { isSameOriginRequest } from "@/lib/admin/csrf";
import { handleAdminLogin, handleAdminLogout } from "@/lib/admin/handlers";
import { requireAdmin } from "@/lib/admin/require-admin";

describe("admin auth allowlist", () => {
  it("parses comma-separated emails and normalizes to lowercase", () => {
    const parsed = parseAdminEmails(" Owner@Sellera.uz , ops@sellera.uz , ");
    expect(parsed).toEqual(new Set(["owner@sellera.uz", "ops@sellera.uz"]));
  });

  it("denies everyone when ADMIN_EMAILS is empty or unset", () => {
    expect(isAllowedAdminEmail("owner@sellera.uz", "")).toBe(false);
    expect(isAllowedAdminEmail("owner@sellera.uz", "   ")).toBe(false);
    expect(isAllowedAdminEmail("owner@sellera.uz", undefined)).toBe(false);
  });

  it("matches case-insensitively", () => {
    expect(
      isAllowedAdminEmail("OWNER@Sellera.UZ", "owner@sellera.uz,a@b.uz"),
    ).toBe(true);
    expect(
      isAllowedAdminEmail("other@sellera.uz", "owner@sellera.uz"),
    ).toBe(false);
  });

  it("hashes email in rate limit key without storing raw email", () => {
    const email = "Owner@Sellera.UZ";
    const key = adminLoginEmailRateLimitKey(email);
    const expectedHash = createHash("sha256")
      .update("owner@sellera.uz")
      .digest("hex");
    expect(key).toBe(`adm:login:em:${expectedHash}`);
    expect(key.toLowerCase()).not.toContain("owner");
    expect(key.toLowerCase()).not.toContain("sellera.uz");
    expect(adminLoginIpRateLimitKey("1.2.3.4")).toBe("adm:login:ip:1.2.3.4");
  });
});

describe("requireAdmin & evaluateAdminAccess", () => {
  it("redirects to /admin/login when session is absent", async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    const redirectFn = vi.fn((path: string): never => {
      throw new Error(`REDIRECT:${path}`);
    });

    await expect(
      requireAdmin({
        deps: {
          getUser: async () => null,
          signOut,
          adminEmailsEnv: "owner@sellera.uz",
        },
        redirectFn,
      }),
    ).rejects.toThrow("REDIRECT:/admin/login");

    expect(redirectFn).toHaveBeenCalledWith("/admin/login");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("throws 403 without signing out when logged-in user is not in ADMIN_EMAILS", async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    const redirectFn = vi.fn((path: string): never => {
      throw new Error(`REDIRECT:${path}`);
    });

    await expect(
      requireAdmin({
        deps: {
          getUser: async () => ({ id: "u-1", email: "intruder@example.com" }),
          signOut,
          adminEmailsEnv: "owner@sellera.uz",
        },
        redirectFn,
      }),
    ).rejects.toBeInstanceOf(AdminForbiddenError);

    expect(signOut).not.toHaveBeenCalled();
    expect(redirectFn).not.toHaveBeenCalled();
  });

  it("returns forbidden without signing out when ADMIN_EMAILS is empty", async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);

    const decision = await evaluateAdminAccess({
      getUser: async () => ({ id: "u-1", email: "owner@sellera.uz" }),
      signOut,
      adminEmailsEnv: "",
    });
    expect(decision).toEqual({ status: "forbidden" });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("returns normalized admin user on case-insensitive match", async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    const redirectFn = vi.fn((path: string): never => {
      throw new Error(`REDIRECT:${path}`);
    });

    const user = await requireAdmin({
      deps: {
        getUser: async () => ({ id: "u-1", email: "Owner@Sellera.UZ" }),
        signOut,
        adminEmailsEnv: "owner@sellera.uz",
      },
      redirectFn,
    });

    expect(user).toEqual({ id: "u-1", email: "owner@sellera.uz" });
    expect(signOut).not.toHaveBeenCalled();
    expect(redirectFn).not.toHaveBeenCalled();
  });
});

describe("isSameOriginRequest (CSRF)", () => {
  it("rejects requests without Origin or Referer", () => {
    const req = new Request("https://sellera.uz/api/admin/login", {
      method: "POST",
    });
    expect(isSameOriginRequest(req, "https://sellera.uz")).toBe(false);
  });

  it("rejects mismatched Origin", () => {
    const req = new Request("https://sellera.uz/api/admin/login", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    expect(isSameOriginRequest(req, "https://sellera.uz")).toBe(false);
  });

  it("allows matching Origin (siteUrl or request host)", () => {
    const req = new Request("https://sellera.uz/api/admin/login", {
      method: "POST",
      headers: { origin: "https://sellera.uz" },
    });
    expect(isSameOriginRequest(req, "https://sellera.uz")).toBe(true);
  });

  it("falls back to Referer when Origin is absent", () => {
    const okReq = new Request("http://localhost:3000/api/admin/logout", {
      method: "POST",
      headers: { referer: "http://localhost:3000/admin/orders" },
    });
    expect(isSameOriginRequest(okReq, "https://sellera.uz")).toBe(true);

    const badReq = new Request("http://localhost:3000/api/admin/logout", {
      method: "POST",
      headers: { referer: "https://attacker.test/form" },
    });
    expect(isSameOriginRequest(badReq, "https://sellera.uz")).toBe(false);
  });
});

describe("handleAdminLogin & handleAdminLogout", () => {
  it("returns 403 on cross-origin login and logout without touching auth or rate limits", async () => {
    const hitRateLimit = vi.fn();
    const signInWithPassword = vi.fn();
    const signOut = vi.fn();

    const loginRes = await handleAdminLogin(
      new Request("https://sellera.uz/api/admin/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ email: "owner@sellera.uz", password: "pw" }),
      }),
      {
        siteUrlEnv: "https://sellera.uz",
        adminEmailsEnv: "owner@sellera.uz",
        hasAuthEnv: () => true,
        hitRateLimit,
        createAuth: () => ({ signInWithPassword, signOut }),
      },
    );

    expect(loginRes.status).toBe(403);
    expect(hitRateLimit).not.toHaveBeenCalled();
    expect(signInWithPassword).not.toHaveBeenCalled();

    const logoutRes = await handleAdminLogout(
      new Request("https://sellera.uz/api/admin/logout", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
      {
        siteUrlEnv: "https://sellera.uz",
        hasAuthEnv: () => true,
        signOut,
      },
    );

    expect(logoutRes.status).toBe(403);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("enforces IP (5/min) and hashed-email (10/15m) rate limits before signInWithPassword", async () => {
    const signInWithPassword = vi.fn();
    const hitRateLimitIpBlocked = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const resIp = await handleAdminLogin(
      new Request("https://sellera.uz/api/admin/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://sellera.uz",
          "x-forwarded-for": "203.0.113.10",
        },
        body: JSON.stringify({ email: "owner@sellera.uz", password: "secret" }),
      }),
      {
        siteUrlEnv: "https://sellera.uz",
        adminEmailsEnv: "owner@sellera.uz",
        hasAuthEnv: () => true,
        hitRateLimit: hitRateLimitIpBlocked,
        createAuth: () => ({
          signInWithPassword,
          signOut: vi.fn(),
        }),
      },
    );
    expect(resIp.status).toBe(429);
    expect(signInWithPassword).not.toHaveBeenCalled();

    const hitRateLimitEmailBlocked = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const resEmail = await handleAdminLogin(
      new Request("https://sellera.uz/api/admin/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://sellera.uz",
          "x-forwarded-for": "203.0.113.11",
        },
        body: JSON.stringify({ email: "Owner@Sellera.uz", password: "secret" }),
      }),
      {
        siteUrlEnv: "https://sellera.uz",
        adminEmailsEnv: "owner@sellera.uz",
        hasAuthEnv: () => true,
        hitRateLimit: hitRateLimitEmailBlocked,
        createAuth: () => ({
          signInWithPassword,
          signOut: vi.fn(),
        }),
      },
    );

    expect(resEmail.status).toBe(429);
    expect(signInWithPassword).not.toHaveBeenCalled();
    expect(hitRateLimitEmailBlocked).toHaveBeenNthCalledWith(
      1,
      "adm:login:ip:203.0.113.11",
      60,
      5,
    );
    expect(hitRateLimitEmailBlocked).toHaveBeenNthCalledWith(
      2,
      adminLoginEmailRateLimitKey("owner@sellera.uz"),
      900,
      10,
    );
  });

  it("returns 401 on wrong password and 403 + signOut on non-allowlisted user", async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    const badPwRes = await handleAdminLogin(
      new Request("https://sellera.uz/api/admin/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://sellera.uz",
        },
        body: JSON.stringify({ email: "owner@sellera.uz", password: "wrong" }),
      }),
      {
        siteUrlEnv: "https://sellera.uz",
        adminEmailsEnv: "owner@sellera.uz",
        hasAuthEnv: () => true,
        hitRateLimit: async () => true,
        createAuth: () => ({
          signInWithPassword: async () => ({ user: null, error: true }),
          signOut,
        }),
      },
    );
    expect(badPwRes.status).toBe(401);

    const nonAdminRes = await handleAdminLogin(
      new Request("https://sellera.uz/api/admin/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://sellera.uz",
        },
        body: JSON.stringify({ email: "other@sellera.uz", password: "valid" }),
      }),
      {
        siteUrlEnv: "https://sellera.uz",
        adminEmailsEnv: "owner@sellera.uz",
        hasAuthEnv: () => true,
        hitRateLimit: async () => true,
        createAuth: () => ({
          signInWithPassword: async () => ({
            user: { id: "u-2", email: "other@sellera.uz" },
            error: false,
          }),
          signOut,
        }),
      },
    );
    expect(nonAdminRes.status).toBe(403);
    expect(signOut).toHaveBeenCalledOnce();
  });
});
