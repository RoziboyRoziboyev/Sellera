import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isE2EAdminReadOnlyCookieAllowed,
  AdminForbiddenError,
} from "@/lib/admin/auth";
import { requireAdmin, requireAdminRoute } from "@/lib/admin/require-admin";
import {
  changeFunnelStatus,
  createSeller,
  updateFunnelSettings,
  updateSellerName,
} from "@/lib/admin/mutations";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const PROD_ID = "33333333-3333-4333-8333-333333333333";
const FUNNEL_ID = "44444444-4444-4444-8444-444444444444";
const OFFER_1_ID = "55555555-5555-4555-8555-555555555555";
const RAW_UPDATED_AT = "2026-12-13T06:42:00.123456+00:00";

interface MockState {
  workspaces: Record<string, unknown>[];
  funnels: Record<string, unknown>[];
  products: Record<string, unknown>[];
  offers: Record<string, unknown>[];
  integrations: Record<string, unknown>[];
  auditLogs: Record<string, unknown>[];
  openOrdersByOffer: Record<string, number>;
  ordersByOffer: Record<string, number>;
  failProductUpdate?: boolean;
  counters: {
    funnelUpdates: number;
    productUpdates: number;
    offerWrites: number;
  };
}

function makeBaseState(overrides?: Partial<MockState>): MockState {
  return {
    workspaces: [
      {
        id: WS_A,
        name: "Alpha Shop",
        slug: "alpha-shop",
        updated_at: RAW_UPDATED_AT,
        telegram_chat_id: null,
      },
      {
        id: WS_B,
        name: "Beta Shop",
        slug: "beta-shop",
        updated_at: RAW_UPDATED_AT,
        telegram_chat_id: "12345",
      },
    ],
    funnels: [
      {
        id: FUNNEL_ID,
        workspace_id: WS_A,
        product_id: PROD_ID,
        slug: "aqlli-soat",
        status: "draft",
        price_tiyin: "19900000",
        old_price_tiyin: "35000000",
        delivery_fee_tiyin: "0",
        abandon_after_sec: 180,
        payment_settings: {
          methods: ["cod"],
          prepay: { enabled: false, type: "fixed", value: 0 },
          online_incentive: { type: "none", value: 0 },
        },
        content: {
          shopName: "Alpha Shop",
          headline: "Aqlli soat",
          subheadline: "",
          images: [],
          videoUrl: null,
          countdown: { enabled: false, endsAt: null },
          stockBadge: { enabled: false },
          benefits: [],
          reviews: [],
          faq: [],
          ctaText: "Buyurtma berish",
          deliveryInfo: "",
          privacyUrl: "/maxfiylik",
        },
        updated_at: RAW_UPDATED_AT,
      },
    ],
    products: [
      {
        id: PROD_ID,
        workspace_id: WS_A,
        name: "Aqlli soat",
        mxik_code: null,
      },
    ],
    offers: [
      {
        id: OFFER_1_ID,
        workspace_id: WS_A,
        funnel_id: FUNNEL_ID,
        title: "1 dona",
        quantity: 1,
        price_tiyin: "19900000",
        badge: null,
        is_default: true,
        sort: 0,
      },
    ],
    integrations: [],
    auditLogs: [],
    openOrdersByOffer: {},
    ordersByOffer: {},
    counters: { funnelUpdates: 0, productUpdates: 0, offerWrites: 0 },
    ...overrides,
  };
}

function createMockDb(state: MockState): SupabaseClient {
  function applyFilters(
    rows: Record<string, unknown>[],
    filters: { op: "eq" | "neq"; col: string; val: unknown }[],
  ) {
    return rows.filter((row) =>
      filters.every((f) =>
        f.op === "eq" ? row[f.col] === f.val : row[f.col] !== f.val,
      ),
    );
  }

  function makeSelectBuilder(table: string, selectOpts?: { count?: string; head?: boolean }) {
    const filters: { op: "eq" | "neq"; col: string; val: unknown }[] = [];
    const getRows = () => {
      if (table === "workspaces") return state.workspaces;
      if (table === "funnels") return state.funnels;
      if (table === "products") return state.products;
      if (table === "funnel_offers") return state.offers;
      if (table === "integrations") return state.integrations;
      return [];
    };

    const execute = async () => {
      if (table === "orders" && selectOpts?.head) {
        const offerId = String(filters.find((f) => f.col === "offer_id")?.val ?? "");
        const hasOpenFilter = filters.some(
          (f) => f.col === "payment_status" && f.val === "unpaid",
        );
        const count = hasOpenFilter
          ? (state.openOrdersByOffer[offerId] ?? 0)
          : (state.ordersByOffer[offerId] ?? 0);
        return { count, data: null, error: null };
      }
      return { data: applyFilters(getRows(), filters), error: null };
    };

    const builder = {
      eq(col: string, val: unknown) {
        filters.push({ op: "eq", col, val });
        return builder;
      },
      neq(col: string, val: unknown) {
        filters.push({ op: "neq", col, val });
        return builder;
      },
      async maybeSingle() {
        const matched = applyFilters(getRows(), filters);
        return { data: matched[0] ?? null, error: null };
      },
      async single() {
        const matched = applyFilters(getRows(), filters);
        return matched[0]
          ? { data: matched[0], error: null }
          : { data: null, error: { message: "Row not found" } };
      },
      then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
        return execute().then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    from(table: string) {
      return {
        select(_cols: string, opts?: { count?: string; head?: boolean }) {
          return makeSelectBuilder(table, opts);
        },
        insert(payload: Record<string, unknown>) {
          if (table === "admin_audit_log") {
            state.auditLogs.push(payload);
            return Promise.resolve({ error: null });
          }
          if (table === "workspaces") {
            const row = {
              id: WS_B,
              updated_at: RAW_UPDATED_AT,
              ...payload,
            };
            state.workspaces.push(row);
            return {
              select: () => ({
                single: async () => ({ data: row, error: null }),
              }),
            };
          }
          if (table === "funnel_offers") {
            state.counters.offerWrites += 1;
            state.offers.push({ id: `offer-${state.offers.length + 1}`, ...payload });
            return Promise.resolve({ error: null });
          }
          if (table === "products") {
            const row = { id: PROD_ID, ...payload };
            state.products.push(row);
            return {
              select: () => ({
                single: async () => ({ data: row, error: null }),
              }),
            };
          }
          throw new Error(`Unhandled insert: ${table}`);
        },
        update(patch: Record<string, unknown>) {
          const filters: { op: "eq"; col: string; val: unknown }[] = [];
          const execUpdate = async () => {
            if (table === "workspaces") {
              const matched = applyFilters(state.workspaces, filters);
              for (const row of matched) Object.assign(row, patch);
              return { data: matched, error: null };
            }
            if (table === "funnels") {
              const matched = applyFilters(state.funnels, filters);
              if (matched.length > 0) state.counters.funnelUpdates += 1;
              for (const row of matched) Object.assign(row, patch);
              return { data: matched, error: null };
            }
            if (table === "products") {
              if (state.failProductUpdate) {
                return { data: null, error: { message: "Simulated DB error" } };
              }
              const matched = applyFilters(state.products, filters);
              if (matched.length > 0) state.counters.productUpdates += 1;
              for (const row of matched) Object.assign(row, patch);
              return { data: matched, error: null };
            }
            if (table === "funnel_offers") {
              state.counters.offerWrites += 1;
              const matched = applyFilters(state.offers, filters);
              for (const row of matched) Object.assign(row, patch);
              return { data: matched, error: null };
            }
            return { data: [], error: null };
          };

          const builder = {
            eq(col: string, val: unknown) {
              filters.push({ op: "eq", col, val });
              return builder;
            },
            select() {
              return {
                then: (r: (v: unknown) => void, rej?: (e: unknown) => void) =>
                  execUpdate().then(r, rej),
                single: async () => {
                  const res = await execUpdate();
                  if (res.error) return { data: null, error: res.error };
                  return {
                    data: res.data[0] ?? null,
                    error: res.data[0] ? null : { message: "Not found" },
                  };
                },
              };
            },
            then(r: (v: unknown) => void, rej?: (e: unknown) => void) {
              return execUpdate().then(r, rej);
            },
          };
          return builder;
        },
        delete() {
          const filters: { op: "eq"; col: string; val: unknown }[] = [];
          const builder = {
            eq(col: string, val: unknown) {
              filters.push({ op: "eq", col, val });
              return builder;
            },
            then(r: (v: unknown) => void, rej?: (e: unknown) => void) {
              state.counters.offerWrites += 1;
              state.offers = state.offers.filter(
                (o) => !filters.every((f) => o[f.col] === f.val),
              );
              return Promise.resolve({ error: null }).then(r, rej);
            },
          };
          return builder;
        },
      };
    },
  } as unknown as SupabaseClient;
}

const VALID_SETTINGS_INPUT = {
  productName: "Aqlli soat Pro",
  mxikCode: "12345678001000000",
  slug: "aqlli-soat",
  priceSoum: 199000,
  oldPriceSoum: 350000,
  deliveryFeeSoum: 0,
  abandonAfterSec: 240,
  codEnabled: true,
  atmosEnabled: false,
  prepayEnabled: false,
  prepayAmountSoum: 0,
  onlineIncentivePercent: 0,
  offers: [
    { title: "1 dona", quantity: 1, priceSoum: 199000, badge: "", isDefault: true },
  ],
};

describe("admin mutations", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("matches exact microsecond updated_at and rejects conflicts with zero side writes", async () => {
    const state = makeBaseState();
    const db = createMockDb(state);

    // Eski/noto'g'ri updated_at bilan ziddiyat
    const conflict = await updateFunnelSettings(db, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: "2026-12-13T06:42:00.123Z",
      input: VALID_SETTINGS_INPUT,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.code).toBe("CONFLICT");
    expect(state.counters.funnelUpdates).toBe(0);
    expect(state.counters.productUpdates).toBe(0);
    expect(state.counters.offerWrites).toBe(0);
    expect(state.auditLogs).toHaveLength(0);

    // Aniq mikrosekundli updated_at bilan muvaffaqiyatli saqlash
    const success = await updateFunnelSettings(db, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      input: VALID_SETTINGS_INPUT,
    });
    expect(success.ok).toBe(true);
    expect(state.counters.funnelUpdates).toBe(1);
    expect(state.counters.productUpdates).toBe(1);
    expect(state.funnels[0].abandon_after_sec).toBe(240);
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0].action).toBe("funnel.settings_updated");
    expect(state.auditLogs[0].before).toBeTruthy();
    expect(state.auditLogs[0].after).toBeTruthy();
  });

  it("allows slug rename only for draft funnels and blocks active/paused/archived", async () => {
    const activeState = makeBaseState();
    activeState.funnels[0].status = "active";
    const activeDb = createMockDb(activeState);

    const lockedRes = await updateFunnelSettings(activeDb, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      input: { ...VALID_SETTINGS_INPUT, slug: "yangi-manzil" },
    });
    expect(lockedRes.ok).toBe(false);
    if (!lockedRes.ok) {
      expect(lockedRes.error).toBe(
        "Faol voronka manzilini o'zgartirib bo'lmaydi — reklama havolalari buziladi",
      );
    }
    expect(activeState.counters.funnelUpdates).toBe(0);

    // Draft voronkada slug o'zgarishi ruxsat
    const draftState = makeBaseState();
    const draftDb = createMockDb(draftState);
    const draftRes = await updateFunnelSettings(draftDb, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      input: { ...VALID_SETTINGS_INPUT, slug: "yangi-manzil" },
    });
    expect(draftRes.ok).toBe(true);
    if (draftRes.ok) {
      expect(draftRes.oldSlug).toBe("aqlli-soat");
      expect(draftRes.newSlug).toBe("yangi-manzil");
    }
  });

  it("requires confirmation for open-order price changes and logs partial failure mid-write", async () => {
    const state = makeBaseState({
      openOrdersByOffer: { [OFFER_1_ID]: 3 },
    });
    const db = createMockDb(state);

    const warnRes = await updateFunnelSettings(db, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      input: {
        ...VALID_SETTINGS_INPUT,
        offers: [
          { title: "1 dona", quantity: 1, priceSoum: 210000, badge: "", isDefault: true },
        ],
      },
    });
    expect(warnRes.ok).toBe(false);
    if (!warnRes.ok) expect(warnRes.code).toBe("CONFIRM_OPEN_ORDERS");
    expect(state.counters.funnelUpdates).toBe(0);

    // Qisman xatolik (mahsulot bosqichida xato) -> auditda partial: true
    state.failProductUpdate = true;
    const partialRes = await updateFunnelSettings(db, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      confirmOpenPriceChange: true,
      input: {
        ...VALID_SETTINGS_INPUT,
        offers: [
          { title: "1 dona", quantity: 1, priceSoum: 210000, badge: "", isDefault: true },
        ],
      },
    });
    expect(partialRes.ok).toBe(false);
    if (!partialRes.ok) expect(partialRes.code).toBe("PARTIAL_FAILURE");
    expect(state.auditLogs).toHaveLength(1);
    expect((state.auditLogs[0].after as Record<string, unknown>).partial).toBe(true);
  });

  it("rejects cross-workspace funnel access", async () => {
    const state = makeBaseState();
    const db = createMockDb(state);
    const res = await updateFunnelSettings(db, "founder@sellera.uz", {
      workspaceId: WS_B,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      input: VALID_SETTINGS_INPUT,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("NOT_FOUND");
    expect(state.auditLogs).toHaveLength(0);
  });

  it("writes before/after audit on seller create/update and funnel activation", async () => {
    const state = makeBaseState();
    const db = createMockDb(state);

    const sellerCreated = await createSeller(db, "founder@sellera.uz", {
      name: "Yangi Do'kon",
      slug: "yangi-dokon",
    });
    expect(sellerCreated.ok).toBe(true);

    const badUpdate = await updateSellerName(db, "founder@sellera.uz", WS_A, {
      name: "Boshqa Nom",
      expectedUpdatedAt: "stale",
    });
    expect(badUpdate.ok).toBe(false);
    if (!badUpdate.ok) expect(badUpdate.code).toBe("CONFLICT");

    // Rasm yo'q bo'lsa faollashtirish rad
    const blockedAct = await changeFunnelStatus(db, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      nextStatus: "active",
    });
    expect(blockedAct.ok).toBe(false);

    // Rasm qo'shilgach ham Telegram ulanmagan bo'lsa faollashtirish rad etiladi (M15)
    (state.funnels[0].content as Record<string, unknown>).images = [
      "https://cdn.example/1.jpg",
    ];
    const noTgAct = await changeFunnelStatus(db, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      nextStatus: "active",
    });
    expect(noTgAct.ok).toBe(false);

    // Telegram ulangach faollashadi va audit yoziladi
    state.workspaces[0].telegram_chat_id = -100123456;
    const okAct = await changeFunnelStatus(db, "founder@sellera.uz", {
      workspaceId: WS_A,
      funnelId: FUNNEL_ID,
      expectedUpdatedAt: RAW_UPDATED_AT,
      nextStatus: "active",
    });
    expect(okAct.ok).toBe(true);
    const lastAudit = state.auditLogs.at(-1)!;
    expect(lastAudit.action).toBe("funnel.status_changed");
    expect(lastAudit.before).toEqual({ status: "draft" });
    expect(lastAudit.after).toEqual({ status: "active", slug: "aqlli-soat" });
  });

  it("enforces E2E cookie read-only boundaries and production disablement", async () => {
    expect(
      isE2EAdminReadOnlyCookieAllowed({
        cookieValue: "1",
        method: "GET",
        e2eEnabled: true,
      }),
    ).toBe(true);
    expect(
      isE2EAdminReadOnlyCookieAllowed({
        cookieValue: "1",
        method: "POST",
        e2eEnabled: true,
      }),
    ).toBe(false);
    expect(
      isE2EAdminReadOnlyCookieAllowed({
        cookieValue: "1",
        method: "GET",
        e2eEnabled: true,
        hasNextActionHeader: true,
      }),
    ).toBe(false);

    // Production'da E2E cookie butunlay o'chiq
    vi.stubEnv("NODE_ENV", "production");
    expect(isE2EFixturesEnabled()).toBe(false);
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(isE2EFixturesEnabled()).toBe(false);

    const redirectedTo: string[] = [];
    await expect(
      requireAdmin({
        allowE2EFixtureReadOnly: true,
        e2eCookieValue: "1",
        deps: { getUser: async () => null, signOut: async () => {} },
        redirectFn: (p: string): never => {
          redirectedTo.push(p);
          throw new Error("REDIRECT");
        },
      }),
    ).rejects.toThrow("REDIRECT");
    expect(redirectedTo).toEqual(["/admin/login"]);

    // Default requireAdmin() (server actions) E2E yoqiq bo'lsa ham cookie'ni olmaydi
    vi.stubEnv("VERCEL_ENV", "preview");
    await expect(
      requireAdmin({
        e2eCookieValue: "1",
        isE2EEnabled: true,
        deps: { getUser: async () => null, signOut: async () => {} },
        redirectFn: (): never => {
          throw new Error("ACTION_BLOCKED");
        },
      }),
    ).rejects.toThrow("ACTION_BLOCKED");

    await expect(
      requireAdminRoute({
        getUser: async () => ({ id: "u1", email: "stranger@example.com" }),
        signOut: async () => {},
        adminEmailsEnv: "owner@sellera.uz",
      }),
    ).rejects.toThrow(AdminForbiddenError);
  });
});
