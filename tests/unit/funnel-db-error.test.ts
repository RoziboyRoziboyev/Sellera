import { beforeEach, describe, expect, it, vi } from "vitest";

const failing = new Set<string>();
const ROWS: Record<string, unknown> = {
  funnels: {
    id: "f1",
    workspace_id: "w1",
    product_id: "p1",
    slug: "x",
    status: "active",
    content: { headline: "Sinov" },
    price_tiyin: "100",
  },
  workspaces: { id: "w1", name: "Do'kon", slug: "d" },
  products: { id: "p1", name: "Mahsulot", stock_qty: null },
  funnel_offers: [{ id: "o1", title: "1 dona", quantity: 1, price_tiyin: "100", is_default: true }],
  orders: { id: "ord", workspace_id: "w1", funnel_id: "f1", product_id: "p1", offer_id: null },
};

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from: (table: string) => {
      const result = failing.has(table)
        ? { data: null, error: { message: "upstream" } }
        : { data: ROWS[table] ?? null, error: null };
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        maybeSingle: async () => result,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      return chain;
    },
  }),
}));

import { getActiveFunnelBySlug } from "@/lib/funnel/queries";
import { getOrderByToken } from "@/lib/orders/by-token";

describe("baza xatosi 'sahifa topilmadi'ga aylanmaydi", () => {
  beforeEach(() => {
    failing.clear();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://stub");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "stub");
    vi.stubEnv("SELLERA_E2E_FIXTURES", "");
  });

  it("sahifa: xato tashlanadi (null keshlanardi), voronka yo'q bo'lsagina null", async () => {
    expect((await getActiveFunnelBySlug("x"))?.offers).toHaveLength(1);
    for (const table of ["funnels", "workspaces", "products", "funnel_offers", "integrations"]) {
      failing.clear();
      failing.add(table);
      await expect(getActiveFunnelBySlug("x"), table).rejects.toThrow("upstream");
    }
    failing.clear();
    const saved = ROWS.funnels;
    ROWS.funnels = null;
    expect(await getActiveFunnelBySlug("x")).toBeNull();
    ROWS.funnels = saved;
  });

  it("checkout va natija: baza xatosi INTERNAL, NOT_FOUND emas", async () => {
    for (const table of ["orders", "funnels", "products"]) {
      failing.clear();
      failing.add(table);
      await expect(getOrderByToken("tok_1234567890123456"), table).rejects.toMatchObject({
        code: "INTERNAL",
      });
    }
  });
});
