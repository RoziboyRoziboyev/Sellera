import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { E2E_SELLER_WORKSPACE_ID } from "@/lib/seller/auth";
import {
  getSellerOrderDetail,
  getSellerOrders,
  getSellerOverview,
  parseSellerOrdersSearchParams,
  sanitizeSellerSearchQuery,
} from "@/lib/seller/queries";

describe("seller queries", () => {
  it("parseSellerOrdersSearchParams validates and falls back safely", () => {
    expect(
      parseSellerOrdersSearchParams({
        q: "1001",
        stage: "placed",
        payment: "paid",
        fulfillment: "new",
        page: "2",
      }),
    ).toEqual({
      q: "1001",
      stage: "placed",
      paymentStatus: "paid",
      fulfillmentStatus: "new",
      page: 2,
    });

    expect(
      parseSellerOrdersSearchParams({
        stage: "invalid_stage",
        page: "-5",
      }),
    ).toEqual({ page: 1 });
  });

  it("never imports admin queries or mutations", () => {
    const src = readFileSync(
      resolve(process.cwd(), "src/lib/seller/queries.ts"),
      "utf8",
    );
    expect(src).not.toContain("admin/queries");
    expect(src).not.toContain("admin/mutations");
    expect(src).toContain('.eq("workspace_id", workspaceId)');
  });

  it("returns E2E order #1001 for own workspace and null for another order", async () => {
    vi.stubEnv("SELLERA_E2E_FIXTURES", "1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    const overview = await getSellerOverview(E2E_SELLER_WORKSPACE_ID, "7d");
    expect(overview.recentOrders).toHaveLength(1);
    expect(overview.recentOrders[0]?.number).toBe(1001);

    const list = await getSellerOrders(E2E_SELLER_WORKSPACE_ID, { page: 1 });
    expect(list.items).toHaveLength(1);

    const own = await getSellerOrderDetail(E2E_SELLER_WORKSPACE_ID, 1001);
    expect(own?.customerName).toBe("Alisher Valiyev");

    const other = await getSellerOrderDetail(E2E_SELLER_WORKSPACE_ID, 9999);
    expect(other).toBeNull();

    vi.unstubAllEnvs();
  });

  it("sanitizes search query q='a,b)' without PostgREST filter injection", async () => {
    expect(sanitizeSellerSearchQuery("a,b)")).toBe("ab");
    expect(sanitizeSellerSearchQuery(",()")).toBe("");
    expect(sanitizeSellerSearchQuery("  +998 90-123  ")).toBe("+998 90-123");

    vi.stubEnv("SELLERA_E2E_FIXTURES", "1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    const res = await getSellerOrders(E2E_SELLER_WORKSPACE_ID, {
      q: "a,b)",
      page: 1,
    });
    expect(res.items).toHaveLength(0);

    vi.unstubAllEnvs();
  });
});
