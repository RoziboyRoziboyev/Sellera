import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSignOut, mockGetUser } = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
  mockGetUser: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: mockGetUser,
      signOut: mockSignOut,
    },
  }),
}));

import { proxy } from "@/proxy";

describe("M29 PR-A: proxy /admin 403 without signOut", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("ADMIN_EMAILS", "owner@sellera.uz");
    mockGetUser.mockResolvedValue({
      data: { user: { id: "u-seller", email: "seller@shop.uz" } },
      error: null,
    });
  });

  it("returns 403 with /kabinet link, preserves session cookie, and never calls signOut", async () => {
    const req = new NextRequest("https://sellera.uz/admin/orders", {
      headers: {
        cookie: "sb-test-auth-token=valid-session-jwt",
      },
    });

    const res = await proxy(req);
    expect(res.status).toBe(403);
    expect(mockSignOut).not.toHaveBeenCalled();

    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).not.toContain("sb-test-auth-token=;");
    expect(setCookie).not.toContain("Max-Age=0");

    const html = await res.text();
    expect(html).toContain('href="/kabinet"');
    expect(html).toContain('href="/admin/login"');
  });
});
