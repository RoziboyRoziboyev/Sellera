import { UNLIMITED_ACCESS } from "@/lib/access";
import { describe, expect, it, vi } from "vitest";
import {
  evaluateSellerAccess,
  isE2ESellerCookieAllowed,
  sellerLoginEmailRateLimitKey,
  sellerLoginIpRateLimitKey,
  sellerPasswordRateLimitKey,
  type SellerSession,
} from "@/lib/seller/auth";

const SAMPLE_SESSION: SellerSession = {
  userId: "u-1",
  email: "seller@example.com",
  workspaceId: "ws-1",
  workspaceName: "Test Do'kon",
  workspaceSlug: "test-dokon",
  role: "owner",
  mustChangePassword: false,
  telegramConnected: true,
  telegramChatLast4: "1234",
      access: UNLIMITED_ACCESS,
};

describe("seller auth helpers", () => {
  it("hashes email in rate limit keys without exposing raw email", () => {
    const email = "Seller@Example.com";
    const loginKey = sellerLoginEmailRateLimitKey(email);
    const pwdKey = sellerPasswordRateLimitKey(email);
    expect(loginKey).toMatch(/^sel:login:em:[0-9a-f]{32}$/);
    expect(pwdKey).toMatch(/^sel:pwd:[0-9a-f]{32}$/);
    expect(loginKey).not.toContain("seller");
    expect(pwdKey).not.toContain("seller");
    expect(sellerLoginIpRateLimitKey(" 1.2.3.4 ")).toBe("sel:login:ip:1.2.3.4");
  });

  it("evaluateSellerAccess returns admin_only WITHOUT calling signOut for ADMIN_EMAILS", async () => {
    const signOut = vi.fn(async () => {});
    const decision = await evaluateSellerAccess({
      getUser: async () => ({ id: "u-admin", email: "Owner@Sellera.uz" }),
      getMembership: async () => null,
      signOut,
      adminEmailsEnv: "owner@sellera.uz",
    });

    expect(decision).toEqual({
      status: "admin_only",
      email: "owner@sellera.uz",
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("evaluateSellerAccess calls signOut and returns no_access for unmembered non-admin", async () => {
    const signOut = vi.fn(async () => {});
    const decision = await evaluateSellerAccess({
      getUser: async () => ({ id: "u-2", email: "random@example.com" }),
      getMembership: async () => null,
      signOut,
      adminEmailsEnv: "owner@sellera.uz",
    });

    expect(decision).toEqual({ status: "no_access" });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("evaluateSellerAccess returns allowed for workspace member", async () => {
    const signOut = vi.fn(async () => {});
    const decision = await evaluateSellerAccess({
      getUser: async () => ({ id: "u-1", email: "seller@example.com" }),
      getMembership: async () => SAMPLE_SESSION,
      signOut,
      adminEmailsEnv: "owner@sellera.uz",
    });

    expect(decision).toEqual({ status: "allowed", session: SAMPLE_SESSION });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("isE2ESellerCookieAllowed always rejects in production and on non-GET", () => {
    expect(
      isE2ESellerCookieAllowed({
        cookieValue: "1",
        method: "GET",
        e2eEnabled: true,
        nodeEnv: "production",
        vercelEnv: "development",
      }),
    ).toBe(false);

    expect(
      isE2ESellerCookieAllowed({
        cookieValue: "1",
        method: "GET",
        e2eEnabled: true,
        nodeEnv: "test",
        vercelEnv: "production",
      }),
    ).toBe(false);

    expect(
      isE2ESellerCookieAllowed({
        cookieValue: "1",
        method: "POST",
        e2eEnabled: true,
        nodeEnv: "test",
        vercelEnv: "development",
      }),
    ).toBe(false);

    expect(
      isE2ESellerCookieAllowed({
        cookieValue: "1",
        method: "GET",
        e2eEnabled: true,
        hasNextActionHeader: true,
        nodeEnv: "test",
        vercelEnv: "development",
      }),
    ).toBe(false);

    expect(
      isE2ESellerCookieAllowed({
        cookieValue: "1",
        method: "GET",
        e2eEnabled: true,
        nodeEnv: "test",
        vercelEnv: "development",
      }),
    ).toBe(true);
  });
});
