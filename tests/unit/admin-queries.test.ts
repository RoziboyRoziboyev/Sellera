import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/health", () => ({
  getHealthStatus: vi.fn().mockResolvedValue({
    status: 200,
    body: { ok: true, db: "ok", version: "abc1234", time: "2026-12-13T05:00:00Z" },
  }),
}));

import {
  getAdminHealth,
  getAdminOrderDetail,
  getAdminOrders,
  getAdminOverview,
  getAdminSellers,
} from "@/lib/admin/queries";
import type { SupabaseClient } from "@supabase/supabase-js";

interface SelectCall {
  table: string;
  columns: string;
  options: Record<string, unknown> | undefined;
}

function createMockDb(config: {
  tables?: Record<string, { data?: unknown; count?: number | null }>;
  countResolver?: (table: string, filters: Array<[string, unknown]>) => number;
  rpcHandler?: (fn: string) => unknown;
}) {
  const selectCalls: SelectCall[] = [];
  const rpcCalls: string[] = [];
  const rangeCalls: Array<{ table: string; from: number; to: number }> = [];

  const db = {
    from(table: string) {
      let opts: Record<string, unknown> | undefined;
      const filters: Array<[string, unknown]> = [];

      const builder: Record<string, unknown> = {
        select(columns: string, options?: Record<string, unknown>) {
          opts = options;
          selectCalls.push({ table, columns, options });
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push([col, val]);
          return builder;
        },
        gte() {
          return builder;
        },
        lt() {
          return builder;
        },
        or(expr: string) {
          filters.push(["or", expr]);
          return builder;
        },
        in() {
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        range(from: number, to: number) {
          rangeCalls.push({ table, from, to });
          return builder;
        },
        maybeSingle() {
          const entry = config.tables?.[table];
          const row = Array.isArray(entry?.data)
            ? (entry?.data[0] ?? null)
            : (entry?.data ?? null);
          return Promise.resolve({ data: row, error: null });
        },
        then(resolve: (val: unknown) => void) {
          if (opts && opts.head === true && opts.count === "exact") {
            const count = config.countResolver
              ? config.countResolver(table, filters)
              : (config.tables?.[table]?.count ?? 0);
            resolve({ data: null, count, error: null });
            return;
          }
          const entry = config.tables?.[table];
          resolve({
            data: entry?.data ?? [],
            count: entry?.count ?? 0,
            error: null,
          });
        },
      };

      return builder;
    },
    rpc(fn: string) {
      rpcCalls.push(fn);
      return Promise.resolve({
        data: config.rpcHandler ? config.rpcHandler(fn) : [],
        error: null,
      });
    },
  };

  return { db: db as unknown as SupabaseClient, selectCalls, rpcCalls, rangeCalls };
}

describe("admin queries (head count queries & secret hygiene)", () => {
  it("getAdminOverview uses head-only count queries so >1000 rows are counted accurately", async () => {
    const { db, selectCalls } = createMockDb({
      tables: {
        workspaces: {
          data: [{ id: "ws-1", name: "Namuna", slug: "namuna" }],
        },
      },
      countResolver(table, filters) {
        if (table === "visits") return 1540; // >1000 PostgREST row limit
        const expr = filters.map(([k, v]) => `${k}=${v}`).join(",");
        if (expr.includes("or=")) return 80;
        if (expr.includes("payment_method=cod")) return 40;
        if (expr.includes("payment_status=paid")) return 15;
        if (expr.includes("stage=abandoned")) return 30;
        if (expr.includes("fulfillment_status=cancelled")) return 5;
        return 120; // total leads
      },
    });

    const res = await getAdminOverview("30d", db);

    const headCountCalls = selectCalls.filter(
      (c) =>
        (c.table === "visits" || c.table === "orders") &&
        c.columns === "id" &&
        c.options?.count === "exact" &&
        c.options?.head === true,
    );
    // 7 ko'rsatkich + konversiya uchun alohida sayt lidlari
    expect(headCountCalls).toHaveLength(8);
    expect(res.rows[0]?.visits).toBe(1540);
    expect(res.rows[0]?.leads).toBe(120);
    expect(res.totals.visits).toBe(1540);
  });

  it("getAdminSellers uses head-only count for 7d funnel leads and never touches Vault or exposes secrets", async () => {
    const { db, selectCalls, rpcCalls } = createMockDb({
      tables: {
        workspaces: {
          data: [
            {
              id: "ws-1",
              name: "Namuna",
              slug: "namuna",
              created_at: "2026-12-01T00:00:00Z",
              telegram_chat_id: -1001234567890,
              telegram_connect_code: "secret-code-123",
              meta_pixel_id: "123456789012345",
            },
          ],
        },
        integrations: {
          data: [
            {
              workspace_id: "ws-1",
              provider: "meta_capi",
              status: "connected",
              config: { currency: "USD", usd_rate_uzs: 12850 },
              secret_id: "vault-uuid-should-not-leak",
            },
          ],
        },
        funnels: {
          data: [
            {
              id: "fn-1",
              workspace_id: "ws-1",
              slug: "namuna",
              status: "active",
              price_tiyin: "19900000",
            },
          ],
        },
        funnel_offers: {
          data: [
            {
              id: "off-1",
              workspace_id: "ws-1",
              funnel_id: "fn-1",
              title: "1 dona",
              quantity: 1,
              price_tiyin: "19900000",
              is_default: true,
              sort: 0,
            },
          ],
        },
      },
      countResolver: () => 42,
    });

    const sellers = await getAdminSellers(db);

    expect(rpcCalls).not.toContain("app_read_secret");
    expect(
      selectCalls.some(
        (c) =>
          c.table === "orders" &&
          c.columns === "id" &&
          c.options?.count === "exact" &&
          c.options?.head === true,
      ),
    ).toBe(true);

    const serialized = JSON.stringify(sellers);
    expect(serialized).not.toContain("-1001234567890");
    expect(serialized).not.toContain("secret-code-123");
    expect(serialized).not.toContain("vault-uuid-should-not-leak");
    expect(sellers[0]?.telegramConnected).toBe(true);
    expect(sellers[0]?.meta.hasToken).toBe(true);
    expect(sellers[0]?.funnels[0]?.leads7d).toBe(42);
  });

  it("getAdminOrderDetail and getAdminHealth never select payload/headers/body and sanitize errors", async () => {
    const { db, selectCalls } = createMockDb({
      tables: {
        orders: {
          data: [
            {
              id: "ord-1",
              number: 1042,
              workspace_id: "ws-1",
              quantity: 1,
              subtotal_tiyin: "19900000",
              discount_tiyin: "0",
              delivery_fee_tiyin: "0",
              total_tiyin: "19900000",
              prepay_tiyin: "0",
              paid_tiyin: "0",
              cod_tiyin: "19900000",
              stage: "placed",
              payment_status: "unpaid",
              fulfillment_status: "new",
              payment_method: "cod",
              created_at: "2026-12-13T00:00:00Z",
              customer_name: "Ali",
              customer_phone: "998901234567",
              region: "Toshkent",
              district: "Chilonzor",
              utm_source: null,
              utm_medium: null,
              utm_campaign: null,
              utm_content: null,
              utm_term: null,
              workspaces: { name: "Namuna", slug: "namuna" },
              products: { name: "Soat" },
              funnels: { slug: "namuna" },
              funnel_offers: { title: "1 dona" },
            },
          ],
        },
        order_events: { data: [] },
        payments: { data: [] },
        outbox: {
          data: [
            {
              id: 1,
              topic: "telegram.send",
              order_id: "ord-1",
              status: "dead",
              attempts: 8,
              last_error: "bot123:SecretTok +998901234567",
              created_at: "2026-12-13T00:00:00Z",
            },
          ],
        },
        capi_events: { data: [] },
        webhook_logs: {
          data: [
            {
              id: 1,
              provider: "atmos",
              signature_ok: false,
              error: "bad sign ?access_token=abc123",
              received_at: "2026-12-13T00:00:00Z",
            },
          ],
        },
      },
      countResolver: () => 12,
      rpcHandler: () => [],
    });

    const detail = await getAdminOrderDetail(1042, db);
    const health = await getAdminHealth(db);

    for (const call of selectCalls) {
      expect(call.columns).not.toContain("provider_payload");
      expect(call.columns).not.toContain("public_token");
      expect(call.columns).not.toContain("headers");
      expect(call.columns).not.toContain("body");
      if (call.table === "outbox") {
        expect(call.columns).not.toContain("payload");
      }
    }

    expect(detail?.outbox[0]?.lastError).not.toContain("SecretTok");
    expect(health.deadOutbox[0]?.lastError).not.toContain("SecretTok");
    expect(health.webhookLogs[0]?.error).not.toContain("abc123");
    expect(health.capi7d).toEqual({ sent: 12, failed: 12, skipped: 12 });
  });

  it("getAdminOrders uses 50-row pagination (.range(0, 49)) and omits public_token", async () => {
    const { db, selectCalls, rangeCalls } = createMockDb({
      tables: {
        workspaces: { data: [{ id: "ws-1", name: "Namuna", slug: "namuna" }] },
        orders: { data: [], count: 0 },
      },
    });

    const pageData = await getAdminOrders({ page: 1 }, db);
    expect(pageData.pageSize).toBe(50);
    expect(rangeCalls).toContainEqual({ table: "orders", from: 0, to: 49 });
    const ordersSelect = selectCalls.find((c) => c.table === "orders");
    expect(ordersSelect?.columns).not.toContain("public_token");
  });
});
