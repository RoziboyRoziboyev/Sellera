import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { E2E_SELLER_WORKSPACE_ID } from "@/lib/seller/auth";
import {
  getSellerFunnels,
  getSellerOrderDetail,
  getSellerOrders,
  getSellerOverview,
  getSellerSettings,
  parseSellerOrdersSearchParams,
  sanitizeSellerSearchQuery,
} from "@/lib/seller/queries";

interface RecordedQuery {
  table: string;
  selectArg: string | null;
  selectOpts: unknown;
  eqFilters: Array<[string, unknown]>;
}

interface MockResponse {
  data?: unknown;
  count?: number | null;
  error?: { code?: string; message: string } | null;
}

function createRecordingDb(
  handler: (q: RecordedQuery) => MockResponse,
): { db: SupabaseClient; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];

  const db = {
    from(table: string) {
      const rec: RecordedQuery = {
        table,
        selectArg: null,
        selectOpts: undefined,
        eqFilters: [],
      };
      queries.push(rec);

      const resolveQuery = () => {
        const res = handler(rec);
        return {
          data: res.data ?? null,
          count: res.count ?? null,
          error: res.error ?? null,
        };
      };

      const builder: Record<string, unknown> = {
        select(cols: string, opts?: unknown) {
          rec.selectArg = cols;
          rec.selectOpts = opts;
          return builder;
        },
        eq(col: string, val: unknown) {
          rec.eqFilters.push([col, val]);
          return builder;
        },
        neq() {
          return builder;
        },
        in() {
          return builder;
        },
        is() {
          return builder;
        },
        gte() {
          return builder;
        },
        lt() {
          return builder;
        },
        or() {
          return builder;
        },
        order() {
          return builder;
        },
        range() {
          return builder;
        },
        limit() {
          return builder;
        },
        maybeSingle: async () => resolveQuery(),
        then(resolve: (val: unknown) => void, reject?: (err: unknown) => void) {
          return Promise.resolve(resolveQuery()).then(resolve, reject);
        },
      };

      return builder;
    },
  };

  return { db: db as unknown as SupabaseClient, queries };
}

function assertWorkspaceScoped(queries: RecordedQuery[], wsId: string) {
  expect(queries.length).toBeGreaterThan(0);
  for (const q of queries) {
    if (q.table === "workspaces") {
      expect(q.eqFilters).toContainEqual(["id", wsId]);
    } else {
      expect(q.eqFilters).toContainEqual(["workspace_id", wsId]);
    }
  }
}

describe("seller queries", () => {
  const WS_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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
    expect(own?.subtotalTiyin).toBe("19900000");

    const other = await getSellerOrderDetail(E2E_SELLER_WORKSPACE_ID, 9999);
    expect(other).toBeNull();

    vi.unstubAllEnvs();
  });

  it("sanitizes search query q='a,b)' without PostgREST filter injection", async () => {
    expect(sanitizeSellerSearchQuery("a,b)")).toBe("ab");
    expect(sanitizeSellerSearchQuery(",()")).toBe("");
    expect(sanitizeSellerSearchQuery("  +998 90-123  ")).toBe("99890123");
    expect(sanitizeSellerSearchQuery("90 123 45 67")).toBe("901234567");
    expect(sanitizeSellerSearchQuery("#1012")).toBe("1012");
    // Apostrofning hamma ko'rinishi bitta belgiga mos keladi, yolg'iz apostrof esa hammasini topib bermaydi
    expect(sanitizeSellerSearchQuery("G'ani")).toBe("G_ani");
    expect(sanitizeSellerSearchQuery("Oʻktam aka")).toBe("O_ktam aka");
    expect(sanitizeSellerSearchQuery("'")).toBe("");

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

  it("DB path: getSellerOverview selects products(name), scopes by workspace_id, and throws on error", async () => {
    const { db, queries } = createRecordingDb((q) => {
      if (q.table === "visits") return { count: 10 };
      if (q.table === "orders" && q.selectArg === "id") return { count: 2 };
      if (q.table === "orders") {
        return {
          data: [
            {
              id: "ord-1",
              number: 1001,
              created_at: "2026-12-22T05:00:00.000Z",
              total_tiyin: "39800000",
              stage: "placed",
              payment_status: "unpaid",
              fulfillment_status: "new",
              customers: { name: "Ali", phone: "998901234567" },
              products: { name: "Aqlli soat" },
            },
          ],
        };
      }
      return { data: null };
    });

    const data = await getSellerOverview(WS_ID, "7d", db);
    expect(data.recentOrders).toHaveLength(1);
    expect(data.recentOrders[0]?.productTitle).toBe("Aqlli soat");
    assertWorkspaceScoped(queries, WS_ID);

    const recentQuery = queries.find(
      (q) => q.table === "orders" && q.selectArg?.includes("products("),
    );
    expect(recentQuery?.selectArg).toContain("products(name)");
    expect(recentQuery?.selectArg).not.toContain("products(title");

    const { db: errDb } = createRecordingDb((q) => {
      if (q.table === "visits") {
        return { error: { message: "boom visits" } };
      }
      return { count: 0, data: [] };
    });
    await expect(getSellerOverview(WS_ID, "7d", errDb)).rejects.toThrow(
      "boom visits",
    );
  });

  it("DB path: getSellerOrders selects products(name), scopes by workspace_id, and throws on error", async () => {
    const { db, queries } = createRecordingDb((q) => {
      if (q.table === "customers") {
        return { data: [{ id: "cust-1" }] };
      }
      if (q.table === "orders") {
        return {
          count: 1,
          data: [
            {
              id: "ord-1",
              number: 1002,
              created_at: "2026-12-22T05:00:00.000Z",
              total_tiyin: "19900000",
              stage: "placed",
              payment_status: "paid",
              fulfillment_status: "confirmed",
              customers: { name: "Vali", phone: "998909876543" },
              products: { name: "Telefon g'ilofi" },
            },
          ],
        };
      }
      return { data: null };
    });

    const res = await getSellerOrders(WS_ID, { q: "Vali", page: 1 }, db);
    expect(res.total).toBe(1);
    expect(res.items[0]?.productTitle).toBe("Telefon g'ilofi");
    assertWorkspaceScoped(queries, WS_ID);

    const ordersQuery = queries.find((q) => q.table === "orders");
    expect(ordersQuery?.selectArg).toContain("products(name)");
    expect(ordersQuery?.selectArg).not.toContain("products(title");

    const { db: custErrDb } = createRecordingDb((q) => {
      if (q.table === "customers") {
        return { error: { message: "boom customers" } };
      }
      return { data: [] };
    });
    await expect(
      getSellerOrders(WS_ID, { q: "Vali", page: 1 }, custErrDb),
    ).rejects.toThrow("boom customers");

    const { db: ordersErrDb } = createRecordingDb((q) => {
      if (q.table === "orders") {
        return { error: { message: "boom orders list" } };
      }
      return { data: [] };
    });
    await expect(getSellerOrders(WS_ID, { page: 1 }, ordersErrDb)).rejects.toThrow(
      "boom orders list",
    );
  });

  it("DB path: getSellerOrderDetail uses subtotal_tiyin, customer_comment, products.name, scopes all queries, and preserves null on missing order", async () => {
    const { db, queries } = createRecordingDb((q) => {
      if (q.table === "orders" && q.selectArg?.includes("subtotal_tiyin")) {
        return {
          data: {
            id: "ord-1",
            number: 1001,
            created_at: "2026-12-22T05:00:00.000Z",
            shipped_at: null,
            delivered_at: null,
            returned_at: null,
            cancel_reason: null,
            stage: "placed",
            payment_status: "unpaid",
            fulfillment_status: "new",
            payment_method: "cod",
            quantity: 3,
            subtotal_tiyin: "39800000",
            discount_tiyin: "0",
            delivery_fee_tiyin: "0",
            total_tiyin: "39800000",
            prepay_tiyin: "0",
            region: "Toshkent shahri",
            district: "Chilonzor tumani",
            address: "10-kvartal",
            customer_comment: "Ertalab qo'ng'iroq qiling",
            customer_id: "cust-1",
            product_id: "prod-1",
            offer_id: "offer-1",
          },
        };
      }
      if (q.table === "orders") {
        // getCustomerHistorySafe query
        return { data: [{ fulfillment_status: "delivered", stage: "placed" }] };
      }
      if (q.table === "customers") {
        return { data: { name: "Alisher", phone: "998901234567" } };
      }
      if (q.table === "products") {
        return { data: { name: "Ultra Watch" } };
      }
      if (q.table === "funnel_offers") {
        return { data: { title: "2 + 1 sovg'a" } };
      }
      if (q.table === "order_events") {
        return {
          data: [
            {
              id: 1,
              type: "fulfillment",
              from_value: "new",
              to_value: "confirmed",
              created_at: "2026-12-22T05:05:00.000Z",
              data: { action: "confirm" },
            },
          ],
        };
      }
      if (q.table === "payments") {
        return { data: [] };
      }
      return { data: null };
    });

    const detail = await getSellerOrderDetail(WS_ID, 1001, db);
    expect(detail).not.toBeNull();
    expect(detail?.subtotalTiyin).toBe("39800000"); // NOT divided by quantity (3)
    expect(detail?.comment).toBe("Ertalab qo'ng'iroq qiling");
    expect(detail?.productTitle).toBe("Ultra Watch");
    expect(detail?.offerTitle).toBe("2 + 1 sovg'a");
    expect(detail?.events).toHaveLength(1);
    expect(detail?.customerHistory?.delivered).toBe(1);
    assertWorkspaceScoped(queries, WS_ID);

    const orderSelect = queries.find(
      (q) => q.table === "orders" && q.selectArg?.includes("subtotal_tiyin"),
    )?.selectArg;
    expect(orderSelect).toContain("subtotal_tiyin");
    expect(orderSelect).toContain("customer_comment");
    expect(orderSelect).not.toContain("unit_price_tiyin");
    expect(orderSelect).not.toMatch(/\bcomment\b/);

    const productSelect = queries.find((q) => q.table === "products")?.selectArg;
    expect(productSelect).toBe("name");

    // Foreign/missing order without DB error -> null (404)
    const { db: missingDb, queries: missingQueries } = createRecordingDb(() => ({
      data: null,
      error: null,
    }));
    expect(await getSellerOrderDetail(WS_ID, 9999, missingDb)).toBeNull();
    assertWorkspaceScoped(missingQueries, WS_ID);

    // Primary order DB error -> throws
    const { db: orderErrDb } = createRecordingDb(() => ({
      data: null,
      error: { message: "column does not exist" },
    }));
    await expect(getSellerOrderDetail(WS_ID, 1001, orderErrDb)).rejects.toThrow(
      "column does not exist",
    );

    // Secondary table DB error -> throws
    const { db: prodErrDb } = createRecordingDb((q) => {
      if (q.table === "orders" && q.selectArg?.includes("subtotal_tiyin")) {
        return {
          data: {
            id: "ord-1",
            number: 1001,
            created_at: "2026-12-22T05:00:00.000Z",
            stage: "placed",
            payment_status: "unpaid",
            fulfillment_status: "new",
            payment_method: "cod",
            quantity: 1,
            subtotal_tiyin: "19900000",
            discount_tiyin: "0",
            delivery_fee_tiyin: "0",
            total_tiyin: "19900000",
            prepay_tiyin: "0",
            customer_id: "cust-1",
            product_id: "prod-1",
            offer_id: null,
          },
        };
      }
      if (q.table === "products") {
        return { error: { message: "boom products" } };
      }
      return { data: [] };
    });
    await expect(getSellerOrderDetail(WS_ID, 1001, prodErrDb)).rejects.toThrow(
      "boom products",
    );

    // getCustomerHistorySafe failure alone must NOT fail detail page
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db: histErrDb } = createRecordingDb((q) => {
      if (q.table === "orders" && q.selectArg?.includes("subtotal_tiyin")) {
        return {
          data: {
            id: "ord-1",
            number: 1001,
            created_at: "2026-12-22T05:00:00.000Z",
            stage: "placed",
            payment_status: "unpaid",
            fulfillment_status: "new",
            payment_method: "cod",
            quantity: 1,
            subtotal_tiyin: "19900000",
            discount_tiyin: "0",
            delivery_fee_tiyin: "0",
            total_tiyin: "19900000",
            prepay_tiyin: "0",
            customer_id: "cust-1",
            product_id: "prod-1",
            offer_id: null,
          },
        };
      }
      if (q.table === "orders") {
        return { error: { code: "57014", message: "history timeout" } };
      }
      if (q.table === "customers") {
        return { data: { name: "Alisher", phone: "998901234567" } };
      }
      if (q.table === "products") {
        return { data: { name: "Ultra Watch" } };
      }
      return { data: [] };
    });
    const detailNoHist = await getSellerOrderDetail(WS_ID, 1001, histErrDb);
    expect(detailNoHist?.customerHistory).toBeNull();
    errSpy.mockRestore();
  });

  it("DB path: getSellerFunnels selects funnels.price_tiyin and products(name), scopes by workspace_id, and throws on error", async () => {
    const { db, queries } = createRecordingDb((q) => {
      if (q.table === "funnels") {
        return {
          data: [
            {
              id: "fun-1",
              slug: "watch",
              status: "active",
              price_tiyin: "24900000",
              products: { name: "Watch X" },
            },
          ],
        };
      }
      if (q.table === "visits") return { count: 42 };
      if (q.table === "orders") return { count: 5 };
      return { data: null };
    });

    const funnels = await getSellerFunnels(WS_ID, db);
    expect(funnels).toEqual([
      {
        id: "fun-1",
        slug: "watch",
        productTitle: "Watch X",
        status: "active",
        priceTiyin: "24900000",
        visits30d: 42,
        orders30d: 5,
      },
    ]);
    assertWorkspaceScoped(queries, WS_ID);

    const funnelSelect = queries.find((q) => q.table === "funnels")?.selectArg;
    expect(funnelSelect).toContain("price_tiyin");
    expect(funnelSelect).toContain("products(name)");
    expect(funnelSelect).not.toContain("products(title");

    const { db: errDb } = createRecordingDb((q) => {
      if (q.table === "funnels") {
        return { error: { message: "boom funnels" } };
      }
      return { count: 0 };
    });
    await expect(getSellerFunnels(WS_ID, errDb)).rejects.toThrow("boom funnels");
  });

  it("DB path: getSellerSettings scopes workspaces by id and integrations by workspace_id, and throws on error", async () => {
    const { db, queries } = createRecordingDb((q) => {
      if (q.table === "workspaces") {
        return {
          data: {
            name: "Do'kon",
            slug: "dokon",
            telegram_chat_id: -100123456,
            meta_pixel_id: "123456789012345",
          },
        };
      }
      if (q.table === "integrations") {
        return {
          data: [
            {
              provider: "meta_capi",
              status: "connected",
              config: { currency: "USD" },
            },
          ],
        };
      }
      return { data: null };
    });

    const settings = await getSellerSettings(WS_ID, db);
    expect(settings).toEqual({
      workspaceName: "Do'kon",
      workspaceSlug: "dokon",
      telegramConnected: true,
      telegramChatLast4: "3456",
      metaPixelId: "123456789012345",
      metaCapiConnected: true,
      metaCurrency: "USD",
      atmosConnected: false,
    });
    assertWorkspaceScoped(queries, WS_ID);

    const { db: errDb } = createRecordingDb((q) => {
      if (q.table === "integrations") {
        return { error: { message: "boom integrations" } };
      }
      return { data: null };
    });
    await expect(getSellerSettings(WS_ID, errDb)).rejects.toThrow(
      "boom integrations",
    );
  });
});

it("only applies overdue to the callback queue", () => {
  expect(parseSellerOrdersSearchParams({ tab: "callback", overdue: "1" }).overdue).toBe(true);
  expect(parseSellerOrdersSearchParams({ tab: "new", overdue: "1" }).overdue).toBeUndefined();
  expect(parseSellerOrdersSearchParams({ tab: "callback", overdue: "0" }).overdue).toBeUndefined();
});
