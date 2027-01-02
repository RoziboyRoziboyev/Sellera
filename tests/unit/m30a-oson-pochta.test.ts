import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAdminDb,
  mockRequireSeller,
  mockHitPostgresRateLimit,
  mockRevalidatePath,
  mockCaptureServerException,
  mockReadJsonSecret,
} = vi.hoisted(() => ({
  mockAdminDb: vi.fn(),
  mockRequireSeller: vi.fn(),
  mockHitPostgresRateLimit: vi.fn(),
  mockRevalidatePath: vi.fn(),
  mockCaptureServerException: vi.fn(),
  mockReadJsonSecret: vi.fn(),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: mockAdminDb,
}));
vi.mock("@/lib/seller/require-seller", () => ({
  requireSeller: mockRequireSeller,
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true })),
  hitPostgresRateLimit: mockHitPostgresRateLimit,
}));
vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
  updateTag: vi.fn(),
}));
vi.mock("@/lib/sentry/capture", () => ({
  captureServerException: mockCaptureServerException,
}));
vi.mock("@/lib/secrets/vault", () => ({
  readJsonSecret: mockReadJsonSecret,
}));
vi.mock("@/lib/health", () => ({
  getHealthStatus: vi.fn().mockResolvedValue({
    status: 200,
    body: {
      ok: true,
      db: "ok",
      schema: { expected: 24, db: 24, ok: true },
      version: "abc1234",
      time: "2026-12-22T10:00:00Z",
    },
  }),
}));

import { POST as pochtaWebhookPost } from "@/app/api/webhooks/osonpochta/[integrationId]/route";
import { getAdminSellerDetail } from "@/lib/admin/queries";
import {
  disconnectOsonPochta,
  saveOsonPochtaKeyAndWeight,
  saveOsonPochtaWebhookSecret,
  validateOsonPochtaApiKey,
  validateOsonPochtaWebhookSecret,
  verifyOsonPochtaSignature,
} from "@/lib/integrations/oson-pochta-service";
import {
  findUnmatchedSelleraDistricts,
  matchPochtaDistrict,
  type PochtaDistrictRow,
} from "@/lib/integrations/pochta-districts";
import {
  handlePochtaOutbox,
  POCHTA_BASE_URL,
  POCHTA_UNAVAILABLE_MSG,
  SUPPORTED_POCHTA_OUTBOX_TOPICS,
  type PochtaHandlerStore,
} from "@/lib/outbox/handlers/pochta";
import type { OutboxRow } from "@/lib/outbox/handlers/telegram";
import { runOutboxWorker, type OutboxWorkerStore } from "@/lib/outbox/worker";
import {
  disconnectSellerOsonPochtaAction,
  saveSellerOsonPochtaKeyAction,
  saveSellerOsonPochtaWebhookSecretAction,
  setSellerOsonPochtaTestModeAction,
} from "@/lib/seller/actions";
import { getSellerConnections } from "@/lib/seller/queries";
import { sanitizeSentryString } from "@/lib/sentry/sanitize";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const FOREIGN_WS = "99999999-9999-4999-8999-999999999999";
const INT_A = "aaaa1111-1111-4111-8111-111111111111";
const INT_B = "bbbb2222-2222-4222-8222-222222222222";

function signOson(secret: string, t: number, rawBody: string): string {
  const sig = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return `t=${t},v1=${sig}`;
}

function makeFilteringDb(tables: Record<string, Array<Record<string, unknown>>>) {
  const inFilters: Array<{ table: string; col: string; values: unknown[] }> = [];

  return {
    inFilters,
    db: {
      from(table: string) {
        const filters: Array<(row: Record<string, unknown>) => boolean> = [];
        const resolveRows = () =>
          (tables[table] ?? []).filter((r) => filters.every((fn) => fn(r)));

        const builder: Record<string, unknown> = {
          select() {
            return builder;
          },
          eq(col: string, val: unknown) {
            filters.push((r) => r[col] === val);
            return builder;
          },
          in(col: string, values: unknown[]) {
            inFilters.push({ table, col, values });
            filters.push((r) => values.includes(r[col]));
            return builder;
          },
          is(col: string, val: unknown) {
            filters.push((r) => (r[col] ?? null) === val);
            return builder;
          },
          gte() {
            return builder;
          },
          not() {
            return builder;
          },
          like() {
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            return builder;
          },
          maybeSingle() {
            return Promise.resolve({ data: resolveRows()[0] ?? null, error: null });
          },
          then(resolve: (val: unknown) => void) {
            const data = resolveRows();
            resolve({ data, count: data.length, error: null });
          },
        };
        return builder;
      },
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    },
  };
}

function makeWebhookDbMock(options?: {
  integration?: Record<string, unknown> | null;
  logInsertError?: boolean;
}) {
  const logInserts: Array<Record<string, unknown>> = [];
  const logUpdates: Array<Record<string, unknown>> = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const touchedTables: string[] = [];

  const db = {
    from(table: string) {
      touchedTables.push(table);
      if (table === "webhook_logs") {
        return {
          insert(payload: Record<string, unknown>) {
            logInserts.push(payload);
            return {
              select() {
                return {
                  single: async () => {
                    if (options?.logInsertError) {
                      return { data: null, error: { message: "db_disk_full" } };
                    }
                    return { data: { id: 77 }, error: null };
                  },
                };
              },
            };
          },
          update(patch: Record<string, unknown>) {
            logUpdates.push(patch);
            return {
              eq: async () => ({ error: null }),
            };
          },
        };
      }
      if (table === "integrations") {
        const filters: Array<(row: Record<string, unknown>) => boolean> = [];
        return {
          select() {
            const b = {
              eq(col: string, val: unknown) {
                filters.push((r) => r[col] === val);
                return b;
              },
              maybeSingle: async () => {
                const row = options?.integration ?? null;
                if (!row) return { data: null, error: null };
                return {
                  data: filters.every((fn) => fn(row)) ? row : null,
                  error: null,
                };
              },
            };
            return b;
          },
        };
      }
      throw new Error(`Unexpected table touched: ${table}`);
    },
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: true, error: null };
    }),
  };

  return { db, logInserts, logUpdates, rpcCalls, touchedTables };
}

function makeIntegrationServiceDb() {
  let row: {
    id: string;
    workspace_id: string;
    provider: string;
    status: string;
    config: Record<string, unknown>;
    secret_id: string | null;
    last_error: string | null;
  } | null = null;
  const vault = new Map<string, { name: string; value: string }>();
  const outboxInserts: Array<Record<string, unknown>> = [];
  const auditInserts: Array<Record<string, unknown>> = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const secretNames: string[] = [];

  const db = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      if (fn === "app_create_secret") {
        const id = `vault-${vault.size + 1}`;
        const name = String(args.p_name ?? "");
        secretNames.push(name);
        vault.set(id, { name, value: String(args.p_secret ?? "{}") });
        return { data: id, error: null };
      }
      if (fn === "app_read_secret") {
        const entry = vault.get(String(args.p_id));
        return { data: entry?.value ?? null, error: null };
      }
      if (fn === "app_update_secret") {
        const id = String(args.p_id);
        const existing = vault.get(id);
        vault.set(id, { name: existing?.name ?? id, value: String(args.p_secret ?? "{}") });
        return { data: null, error: null };
      }
      if (fn === "patch_integration_config") {
        if (
          !row ||
          row.id !== args.p_integration_id ||
          row.workspace_id !== args.p_workspace_id ||
          row.status === "disabled"
        ) {
          return { data: false, error: null };
        }
        row = {
          ...row,
          config: { ...row.config, ...(args.p_patch as Record<string, unknown>) },
        };
        return { data: true, error: null };
      }
      return { data: null, error: null };
    }),
    from(table: string) {
      if (table === "integrations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: row ? { ...row } : null, error: null }),
              }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                row = {
                  id: INT_A,
                  workspace_id: String(payload.workspace_id),
                  provider: String(payload.provider),
                  status: String(payload.status),
                  config: { ...(payload.config as Record<string, unknown>) },
                  secret_id: payload.secret_id ? String(payload.secret_id) : null,
                  last_error: null,
                };
                return { data: { id: row.id }, error: null };
              },
            }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: () => ({
              eq: async () => {
                if (row) {
                  row = {
                    ...row,
                    ...(payload.status !== undefined ? { status: String(payload.status) } : {}),
                    ...(payload.secret_id !== undefined
                      ? { secret_id: payload.secret_id ? String(payload.secret_id) : null }
                      : {}),
                    ...(payload.last_error !== undefined
                      ? { last_error: payload.last_error ? String(payload.last_error) : null }
                      : {}),
                    ...(payload.config !== undefined
                      ? { config: { ...(payload.config as Record<string, unknown>) } }
                      : {}),
                  };
                }
                return { error: null };
              },
            }),
          }),
        };
      }
      if (table === "outbox") {
        return {
          insert: async (payload: Record<string, unknown>) => {
            outboxInserts.push(payload);
            return { error: null };
          },
        };
      }
      if (table === "admin_audit_log") {
        return {
          insert: async (payload: Record<string, unknown>) => {
            auditInserts.push(payload);
            return { error: null };
          },
        };
      }
      if (table === "pochta_shipments") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: async () => ({ count: 0, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return {
    db: db as never,
    getRow: () => row,
    setRow: (next: typeof row) => {
      row = next;
    },
    vault,
    outboxInserts,
    auditInserts,
    rpcCalls,
    secretNames,
  };
}

describe("M30 (PR-A): Oson Pochta connect, webhook & districts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireSeller.mockResolvedValue({
      userId: "u-1",
      email: "sotuvchi@shop.uz",
      workspaceId: WS_A,
      workspaceName: "Test Shop",
      workspaceSlug: "test-shop",
      role: "viewer",
      mustChangePassword: false,
      telegramConnected: true,
      telegramChatLast4: "1234",
    });
    mockHitPostgresRateLimit.mockResolvedValue(true);
  });

  // Mezon 1 (PR #53 xatosi tuzatishi)
  it("getAdminSellerDetail enforces .in(provider) filter and returns connected CRM and Oson Pochta", async () => {
    const fake = makeFilteringDb({
      workspaces: [
        {
          id: WS_A,
          name: "Shop A",
          slug: "shop-a",
          updated_at: "2026-12-22T10:00:00Z",
          telegram_chat_id: -1001,
          telegram_connect_code: null,
          meta_pixel_id: null,
          created_at: "2026-12-01T00:00:00Z",
        },
      ],
      integrations: [
        {
          id: "int-crm",
          workspace_id: WS_A,
          provider: "crm_webhook",
          status: "connected",
          config: { url: "https://crm.example.com/hook" },
          secret_id: "sec-crm",
        },
        {
          id: INT_A,
          workspace_id: WS_A,
          provider: "oson_pochta",
          status: "connected",
          config: {
            unit_weight_g: 450,
            test_mode: true,
            has_api_key: true,
            has_webhook_secret: true,
            key_verified_at: "2026-12-22T09:00:00Z",
            last_webhook_at: "2026-12-22T09:30:00Z",
          },
          secret_id: "sec-op",
        },
      ],
      products: [],
      funnels: [],
      funnel_offers: [],
      admin_audit_log: [],
      workspace_members: [],
      outbox: [],
    });

    const detail = await getAdminSellerDetail("shop-a", fake.db as never);
    const providerFilter = fake.inFilters.find(
      (f) => f.table === "integrations" && f.col === "provider",
    );
    expect(providerFilter?.values).toEqual(
      expect.arrayContaining(["meta_capi", "atmos", "crm_webhook", "oson_pochta"]),
    );
    expect(detail?.crmWebhook).toEqual({
      status: "connected",
      domain: "crm.example.com",
    });
    expect(detail?.osonPochta).toEqual({
      visibleState: "connected",
      testMode: true,
      autoDeliver: false,
      unitWeightG: 450,
      lastWebhookAt: "2026-12-22T09:30:00Z",
    });
  });

  // Mezon 2 + Tuzatish 6
  it("verifies X-Oson-Signature over raw body and rejects wrong secret, stale timestamp, malformed header, and 1-byte mutated body", async () => {
    const secret = "whsec_test_12345";
    const nowSec = 1_766_400_000;
    const rawBody = '{"id":"evt_1","type":"shipment.status", "data":{"status":"delivered"}}';
    const validHeader = signOson(secret, nowSec, rawBody);

    expect(
      verifyOsonPochtaSignature({ header: validHeader, rawBody, secret, nowSec }),
    ).toBe(true);
    expect(
      verifyOsonPochtaSignature({ header: validHeader, rawBody, secret: "wrong", nowSec }),
    ).toBe(false);
    expect(
      verifyOsonPochtaSignature({
        header: signOson(secret, nowSec - 301, rawBody),
        rawBody,
        secret,
        nowSec,
      }),
    ).toBe(false);
    expect(
      verifyOsonPochtaSignature({ header: "bad-header", rawBody, secret, nowSec }),
    ).toBe(false);
    expect(
      verifyOsonPochtaSignature({
        header: `t=${nowSec},v1=${"0".repeat(64)}`,
        rawBody,
        secret,
        nowSec,
      }),
    ).toBe(false);
    // 1-byte mutation (space removed — same JSON.stringify!)
    const mutatedBody = '{"id":"evt_1","type":"shipment.status","data":{"status":"delivered"}}';
    expect(
      verifyOsonPochtaSignature({ header: validHeader, rawBody: mutatedBody, secret, nowSec }),
    ).toBe(false);

    // Webhook route: invalid UUID -> 404 (not 500)
    const dbInvalidUuid = makeWebhookDbMock({ integration: null });
    mockAdminDb.mockReturnValue(dbInvalidUuid.db);
    const rUuid = await pochtaWebhookPost(
      new Request("http://localhost/api/webhooks/osonpochta/not-a-uuid", {
        method: "POST",
        body: "{}",
      }),
      { params: Promise.resolve({ integrationId: "not-a-uuid" }) },
    );
    expect(rUuid.status).toBe(404);

    // Webhook route: wrong provider / disabled / missing secret -> 404
    const dbWrongProvider = makeWebhookDbMock({
      integration: { id: INT_A, workspace_id: WS_A, provider: "crm_webhook", status: "connected", secret_id: "s1" },
    });
    mockAdminDb.mockReturnValue(dbWrongProvider.db);
    const rProv = await pochtaWebhookPost(
      new Request(`http://localhost/api/webhooks/osonpochta/${INT_A}`, {
        method: "POST",
        body: "{}",
      }),
      { params: Promise.resolve({ integrationId: INT_A }) },
    );
    expect(rProv.status).toBe(404);

    // Webhook route: webhook_logs insert error -> 500 without leaking raw message
    const dbLogErr = makeWebhookDbMock({ logInsertError: true });
    mockAdminDb.mockReturnValue(dbLogErr.db);
    const rLogErr = await pochtaWebhookPost(
      new Request(`http://localhost/api/webhooks/osonpochta/${INT_A}`, {
        method: "POST",
        body: "{}",
      }),
      { params: Promise.resolve({ integrationId: INT_A }) },
    );
    expect(rLogErr.status).toBe(500);
    expect(await rLogErr.text()).not.toContain("db_disk_full");

    // Webhook route: > 16 KB -> 413 and pre-sig log truncated to <= 4 KB
    const bigBody = JSON.stringify({ pad: "x".repeat(17 * 1024) });
    const dbBig = makeWebhookDbMock({
      integration: { id: INT_A, workspace_id: WS_A, provider: "oson_pochta", status: "connected", secret_id: "s1" },
    });
    mockAdminDb.mockReturnValue(dbBig.db);
    mockReadJsonSecret.mockResolvedValue({ webhook_secret: secret });
    const rBig = await pochtaWebhookPost(
      new Request(`http://localhost/api/webhooks/osonpochta/${INT_A}`, {
        method: "POST",
        body: bigBody,
      }),
      { params: Promise.resolve({ integrationId: INT_A }) },
    );
    expect(rBig.status).toBe(413);
    expect(dbBig.logInserts[0]?.body).toMatchObject({ truncated: true });

    // Webhook route: valid signature over malformed JSON -> 400
    const badJson = "{not-json";
    const nowReal = Math.floor(Date.now() / 1000);
    const dbBadJson = makeWebhookDbMock({
      integration: { id: INT_A, workspace_id: WS_A, provider: "oson_pochta", status: "connected", secret_id: "s1" },
    });
    mockAdminDb.mockReturnValue(dbBadJson.db);
    mockReadJsonSecret.mockResolvedValue({ webhook_secret: secret });
    const rBadJson = await pochtaWebhookPost(
      new Request(`http://localhost/api/webhooks/osonpochta/${INT_A}`, {
        method: "POST",
        headers: { "x-oson-signature": signOson(secret, nowReal, badJson) },
        body: badJson,
      }),
      { params: Promise.resolve({ integrationId: INT_A }) },
    );
    expect(rBadJson.status).toBe(400);
  });

  // Mezon 3 + API javobi B
  it("recognizes all 4 test webhook signals (X-Oson-Test:1, body.test, body.data.test, evt_test_ id) and updates only last_webhook_at", async () => {
    const secret = "whsec_signal_test";
    const nowReal = Math.floor(Date.now() / 1000);
    const cases: Array<{ name: string; headers?: Record<string, string>; body: Record<string, unknown> }> = [
      {
        name: "X-Oson-Test: 1",
        headers: { "x-oson-test": "1" },
        body: { id: "evt_1", type: "shipment.status", data: { status: "delivered" } },
      },
      {
        name: "body.test === true",
        body: { id: "evt_2", type: "shipment.status", test: true, data: { status: "delivered" } },
      },
      {
        name: "body.data.test === true",
        body: { id: "evt_3", type: "shipment.status", data: { status: "delivered", test: true } },
      },
      {
        name: "id starts with evt_test_",
        body: { id: "evt_test_99", type: "shipment.status", data: { status: "delivered" } },
      },
    ];

    for (const c of cases) {
      const raw = JSON.stringify(c.body);
      const mockDb = makeWebhookDbMock({
        integration: {
          id: INT_A,
          workspace_id: WS_A,
          provider: "oson_pochta",
          status: "connected",
          secret_id: "sec-a",
        },
      });
      mockAdminDb.mockReturnValue(mockDb.db);
      mockReadJsonSecret.mockResolvedValue({ webhook_secret: secret });

      const res = await pochtaWebhookPost(
        new Request(`http://localhost/api/webhooks/osonpochta/${INT_A}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-oson-signature": signOson(secret, nowReal, raw),
            ...(c.headers ?? {}),
          },
          body: raw,
        }),
        { params: Promise.resolve({ integrationId: INT_A }) },
      );

      expect(res.status, c.name).toBe(200);
      expect(mockDb.rpcCalls, c.name).toHaveLength(1);
      expect(mockDb.rpcCalls[0]?.fn, c.name).toBe("patch_integration_config");
      expect(Object.keys(mockDb.rpcCalls[0]?.args.p_patch as Record<string, unknown>)).toEqual([
        "last_webhook_at",
      ]);
      expect(mockDb.touchedTables).not.toContain("orders");
      expect(mockDb.touchedTables).not.toContain("outbox");
      expect(mockDb.logUpdates[mockDb.logUpdates.length - 1]?.response).toEqual({
        ok: true,
        test: true,
      });
    }
  });

  // Mezon 4
  it("returns 401 when store A webhook secret signs a request sent to store B integration URL", async () => {
    const raw = JSON.stringify({ id: "evt_1024", type: "shipment.status", data: { status: "delivered" } });
    const nowReal = Math.floor(Date.now() / 1000);
    const mockDb = makeWebhookDbMock({
      integration: {
        id: INT_B,
        workspace_id: WS_B,
        provider: "oson_pochta",
        status: "connected",
        secret_id: "sec-b",
      },
    });
    mockAdminDb.mockReturnValue(mockDb.db);
    mockReadJsonSecret.mockImplementation(async (id: string) =>
      id === "sec-b" ? { webhook_secret: "secret_store_B" } : { webhook_secret: "secret_store_A" },
    );

    const res = await pochtaWebhookPost(
      new Request(`http://localhost/api/webhooks/osonpochta/${INT_B}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-oson-signature": signOson("secret_store_A", nowReal, raw),
        },
        body: raw,
      }),
      { params: Promise.resolve({ integrationId: INT_B }) },
    );
    expect(res.status).toBe(401);
    expect(mockDb.rpcCalls).toHaveLength(0);
  });

  // Mezon 5a: Prop/HTML
  it("5a: getSellerConnections and getAdminSellerDetail props never include api_key, webhook_secret, secret_id, key_version, or auto_deliver", async () => {
    const fake = makeFilteringDb({
      workspaces: [
        {
          id: WS_A,
          name: "Shop A",
          slug: "shop-a",
          updated_at: "2026-12-22T10:00:00Z",
          telegram_chat_id: null,
          telegram_connect_code: "CODE",
          meta_pixel_id: null,
          created_at: "2026-12-01T00:00:00Z",
        },
      ],
      integrations: [
        {
          id: INT_A,
          workspace_id: WS_A,
          provider: "oson_pochta",
          status: "connected",
          config: {
            unit_weight_g: 500,
            test_mode: true,
            auto_deliver: true,
            has_api_key: true,
            has_webhook_secret: true,
            key_version: "kv-secret-uuid",
            key_verified_at: "2026-12-22T09:00:00Z",
            last_webhook_at: "2026-12-22T09:30:00Z",
          },
          secret_id: "vault-secret-uuid",
          last_error: null,
        },
      ],
      funnels: [],
      outbox: [],
      capi_events: [],
      products: [],
      funnel_offers: [],
      admin_audit_log: [],
      workspace_members: [],
    });

    const sellerConn = await getSellerConnections(WS_A, fake.db as never);
    const adminDetail = await getAdminSellerDetail("shop-a", fake.db as never);
    const sellerJson = JSON.stringify(sellerConn);
    const adminJson = JSON.stringify(adminDetail);

    for (const serialized of [sellerJson, adminJson]) {
      expect(serialized).not.toContain("vault-secret-uuid");
      expect(serialized).not.toContain("kv-secret-uuid");
      expect(serialized).not.toContain("auto_deliver");
      expect(serialized).not.toContain("api_key");
      expect(serialized).not.toContain("webhook_secret");
    }
    // Kabinetga autoDeliver hech qachon chiqmaydi (faqat asoschi panelida)
    expect(sellerJson).not.toContain("autoDeliver");
  });

  it("Telegram'siz yopilgan xabar (no_chat) oxirgi muvaffaqiyatli deb ko'rsatilmaydi", async () => {
    const row = {
      workspace_id: WS_A,
      topic: "telegram.send",
      status: "done",
      done_at: null,
      created_at: "2026-12-24T15:44:00Z",
    };
    const load = (outbox: Record<string, unknown>[]) =>
      getSellerConnections(
        WS_A,
        makeFilteringDb({
          workspaces: [{ id: WS_A, name: "A", slug: "a", telegram_chat_id: null }],
          outbox,
        }).db as never,
      );
    expect((await load([{ ...row, last_error: "no_chat" }]))?.telegram.lastSuccessAt).toBeNull();
    expect((await load([{ ...row, last_error: null }]))?.telegram.lastSuccessAt).toBe(row.created_at);
  });

  // Mezon 5b: webhook_logs va sanitizer (console/Sentry logs)
  it("5b: webhook_logs and log sanitizer strip x-oson-signature, authorization, cookie, and op_live_ keys", async () => {
    const apiKey = "op_live_superSecretKey_123456";
    const mockDb = makeWebhookDbMock({
      integration: {
        id: INT_A,
        workspace_id: WS_A,
        provider: "oson_pochta",
        status: "connected",
        secret_id: "sec-a",
      },
    });
    mockAdminDb.mockReturnValue(mockDb.db);
    mockReadJsonSecret.mockResolvedValue({ webhook_secret: "whsec_secret_99" });

    await pochtaWebhookPost(
      new Request(`http://localhost/api/webhooks/osonpochta/${INT_A}`, {
        method: "POST",
        headers: {
          "x-oson-signature": "t=1700000000,v1=" + "a".repeat(64),
          authorization: "Bearer secret-tok",
          cookie: "sb=secret-cookie",
          "x-custom": "ok",
        },
        body: "{}",
      }),
      { params: Promise.resolve({ integrationId: INT_A }) },
    );

    const headersLogged = mockDb.logInserts[0]?.headers as Record<string, string>;
    expect(headersLogged["x-oson-signature"]).toBeUndefined();
    expect(headersLogged.authorization).toBeUndefined();
    expect(headersLogged.cookie).toBeUndefined();
    expect(headersLogged["x-custom"]).toBe("ok");
    expect(sanitizeSentryString(`error with ${apiKey}`)).toBe("error with op_[REDACTED]");
  });

  // Mezon 5c: audit log
  it("5c: audit log entries record only changed field names without api_key, webhook_secret, or weight values", async () => {
    const svc = makeIntegrationServiceDb();
    const apiKey = "op_live_auditSecretKey_998877";
    const whSecret = "whsec_auditSecretValue_556677";

    await saveOsonPochtaKeyAndWeight(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      apiKey,
      unitWeightG: 750,
    });
    await saveOsonPochtaWebhookSecret(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      webhookSecret: whSecret,
    });

    const auditJson = JSON.stringify(svc.auditInserts);
    expect(auditJson).not.toContain(apiKey);
    expect(auditJson).not.toContain(whSecret);
    expect(auditJson).not.toContain("750");
    expect(svc.auditInserts[0]?.after).toEqual({
      changedFields: ["api_key", "unit_weight_g"],
    });
    expect(svc.auditInserts[1]?.after).toEqual({
      changedFields: ["webhook_secret"],
    });
  });

  // Mezon 5d: last_error & DB_ERROR
  it("5d: outbox last_error and seller DB_ERROR responses never expose api_key, webhook_secret, or raw SQL errors", async () => {
    const apiKey = "op_live_errSecretKey_12345";
    const store: PochtaHandlerStore = {
      getPochtaIntegration: async () => ({
        status: "connected",
        keyVersion: "kv-1",
        apiKey,
      }),
      syncDistricts: async () => {},
      applyKeyVerificationResult: async () => true,
    };

    const res = await handlePochtaOutbox(
      {
        id: 1,
        workspace_id: WS_A,
        topic: "pochta.geo",
        order_id: null,
        payload: { key_version: "kv-1" },
        dedupe_key: "pochta:geo:1",
        status: "processing",
        attempts: 0,
        next_attempt_at: "2026-12-22T10:00:00Z",
        locked_until: null,
        last_error: null,
        created_at: "2026-12-22T10:00:00Z",
      },
      {
        store,
        fetchImpl: async () => {
          throw new Error(`network failure for ${apiKey}`);
        },
      },
    );
    expect(res.outcome).toBe("retry");
    if (res.outcome === "retry") {
      expect(res.error).toBe(POCHTA_UNAVAILABLE_MSG);
      expect(res.error).not.toContain(apiKey);
    }

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockAdminDb.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: null,
                error: { message: `SELECT * FROM secret_tbl ${apiKey}` },
              }),
            }),
          }),
        }),
      }),
    });
    const actionRes = await saveSellerOsonPochtaKeyAction({
      apiKey,
      unitWeightG: 500,
    });
    expect(actionRes.ok).toBe(false);
    if (!actionRes.ok) {
      expect(actionRes.code).toBe("DB_ERROR");
      expect(actionRes.error).not.toContain("secret_tbl");
      expect(actionRes.error).not.toContain(apiKey);
    }
    errSpy.mockRestore();
  });

  // Mezon 5e: Seller actions begona workspaceId + rate limit + validatsiya
  it("5e: all 4 seller Oson Pochta actions ignore foreign workspaceId/integrationId and enforce requireSeller + rate limit", async () => {
    const svc = makeIntegrationServiceDb();
    mockAdminDb.mockReturnValue(svc.db);

    await (saveSellerOsonPochtaKeyAction as (x: unknown) => Promise<unknown>)({
      workspaceId: FOREIGN_WS,
      integrationId: "foreign-int",
      apiKey: "op_live_validKey_123456",
      unitWeightG: 500,
    });
    expect(svc.getRow()?.workspace_id).toBe(WS_A);

    await (saveSellerOsonPochtaWebhookSecretAction as (x: unknown) => Promise<unknown>)({
      workspaceId: FOREIGN_WS,
      integrationId: "foreign-int",
      webhookSecret: "whsec_valid_123",
    });
    expect(svc.auditInserts[1]?.workspace_id).toBe(WS_A);

    await (setSellerOsonPochtaTestModeAction as (x: unknown) => Promise<unknown>)({
      workspaceId: FOREIGN_WS,
      testMode: false,
    });
    expect(svc.getRow()?.config.test_mode).toBe(false);

    await (disconnectSellerOsonPochtaAction as (x: unknown) => Promise<unknown>)({
      workspaceId: FOREIGN_WS,
    });
    expect(svc.getRow()?.status).toBe("disabled");

    // Rate limit enforcement
    mockHitPostgresRateLimit.mockResolvedValue(false);
    const blocked = await saveSellerOsonPochtaKeyAction({
      apiKey: "op_live_validKey_123456",
      unitWeightG: 500,
    });
    expect(blocked.ok).toBe(false);

    // Validation (API javobi C)
    expect(validateOsonPochtaApiKey("op_intg_1234567890").ok).toBe(false);
    expect(validateOsonPochtaApiKey("op_live_has space").ok).toBe(false);
    expect(validateOsonPochtaApiKey("op_live_a").ok).toBe(false);
    expect(validateOsonPochtaApiKey("op_live_valid_1234").ok).toBe(true);
    expect(validateOsonPochtaWebhookSecret("").ok).toBe(false);
    expect(validateOsonPochtaWebhookSecret("any_prefix_secret_ok").ok).toBe(true);
  });

  // Mezon 6 + Tuzatish 1 & 7
  it("merges Vault JSON so replacing api_key preserves webhook_secret, replacing webhook_secret preserves api_key, uses unique random Vault secret name, and updates partial config via patch_integration_config", async () => {
    const svc = makeIntegrationServiceDb();

    const r1 = await saveOsonPochtaKeyAndWeight(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      apiKey: "op_live_firstKey_111111",
      unitWeightG: 500,
    });
    expect(r1.ok).toBe(true);
    expect(svc.secretNames[0]).toMatch(new RegExp(`^oson_pochta:${WS_A}:[0-9a-f-]{36}$`));

    // Simulate concurrent webhook timestamp write
    await (svc.db as { rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown> }).rpc(
      "patch_integration_config",
      {
        p_integration_id: INT_A,
        p_workspace_id: WS_A,
        p_patch: { last_webhook_at: "2026-12-22T10:15:00Z" },
      },
    );

    const r2 = await saveOsonPochtaWebhookSecret(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      webhookSecret: "whsec_keep_me",
    });
    expect(r2.ok).toBe(true);
    expect(JSON.parse(svc.vault.get("vault-1")!.value)).toEqual({
      api_key: "op_live_firstKey_111111",
      webhook_secret: "whsec_keep_me",
    });

    // Replace api_key -> webhook_secret AND last_webhook_at preserved!
    const r3 = await saveOsonPochtaKeyAndWeight(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      apiKey: "op_live_secondKey_222222",
      unitWeightG: 650,
    });
    expect(r3.ok).toBe(true);
    expect(JSON.parse(svc.vault.get("vault-1")!.value)).toEqual({
      api_key: "op_live_secondKey_222222",
      webhook_secret: "whsec_keep_me",
    });
    expect(svc.getRow()?.config.last_webhook_at).toBe("2026-12-22T10:15:00Z");
    expect(svc.getRow()?.config.has_webhook_secret).toBe(true);

    // Replace webhook_secret -> api_key preserved!
    const r4 = await saveOsonPochtaWebhookSecret(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      webhookSecret: "whsec_replaced",
    });
    expect(r4.ok).toBe(true);
    expect(JSON.parse(svc.vault.get("vault-1")!.value)).toEqual({
      api_key: "op_live_secondKey_222222",
      webhook_secret: "whsec_replaced",
    });

    // Disconnect keeps secret_id, clears vault JSON, reconnect updates same secret_id
    await disconnectOsonPochta(svc.db, "seller:s@shop.uz", WS_A);
    expect(svc.getRow()?.status).toBe("disabled");
    expect(svc.getRow()?.secret_id).toBe("vault-1");
    expect(svc.vault.get("vault-1")?.value).toBe("{}");

    await saveOsonPochtaKeyAndWeight(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      apiKey: "op_live_thirdKey_333333",
      unitWeightG: 400,
    });
    expect(svc.rpcCalls.filter((c) => c.fn === "app_create_secret")).toHaveLength(1);
    expect(JSON.parse(svc.vault.get("vault-1")!.value)).toEqual({
      api_key: "op_live_thirdKey_333333",
    });
  });

  // Tuzatish 2: key_version poygasi
  it("pochta.geo payload omits raw api_key and stale key_version or disabled status leaves integration unchanged", async () => {
    const svc = makeIntegrationServiceDb();
    await saveOsonPochtaKeyAndWeight(svc.db, "seller:s@shop.uz", {
      workspaceId: WS_A,
      apiKey: "op_live_raceKey_123456",
      unitWeightG: 500,
    });
    const outboxPayload = svc.outboxInserts[0]?.payload as Record<string, unknown>;
    expect(typeof outboxPayload.key_version).toBe("string");
    expect(JSON.stringify(outboxPayload)).not.toContain("op_live_raceKey_123456");

    const applyCalls: Array<unknown> = [];
    const fetchSpy = vi.fn();
    const store: PochtaHandlerStore = {
      getPochtaIntegration: async () => ({
        status: "connected",
        keyVersion: "kv-new",
        apiKey: "op_live_new",
      }),
      syncDistricts: async () => {},
      applyKeyVerificationResult: async (...args) => {
        applyCalls.push(args);
        return true;
      },
    };

    const rStale = await handlePochtaOutbox(
      {
        id: 1,
        workspace_id: WS_A,
        topic: "pochta.geo",
        order_id: null,
        payload: { key_version: "kv-old" },
        dedupe_key: "pochta:geo:old",
        status: "processing",
        attempts: 0,
        next_attempt_at: "2026-12-22T10:00:00Z",
        locked_until: null,
        last_error: null,
        created_at: "2026-12-22T10:00:00Z",
      },
      { store, fetchImpl: fetchSpy as never },
    );
    expect(rStale).toEqual({ outcome: "done", note: "stale_or_disabled" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(applyCalls).toHaveLength(0);
  });

  // Tuzatish 3: 5xx/timeout va dead holati
  it("pochta.geo writes 'Oson Pochta javob bermayapti' on 5xx/timeout and transitions integration to error when pochta.geo becomes dead", async () => {
    const applied: Array<{ status: string; lastError: string | null; keyVersion: string }> = [];
    const store: PochtaHandlerStore = {
      getPochtaIntegration: async () => ({
        status: "connected",
        keyVersion: "kv-1",
        apiKey: "op_live_test_12345",
      }),
      syncDistricts: async () => {},
      applyKeyVerificationResult: async (_ws, kv, res) => {
        applied.push({ keyVersion: kv, status: res.status, lastError: res.lastError });
        return true;
      },
    };

    const r500 = await handlePochtaOutbox(
      {
        id: 10,
        workspace_id: WS_A,
        topic: "pochta.geo",
        order_id: null,
        payload: { key_version: "kv-1" },
        dedupe_key: "pochta:geo:10",
        status: "processing",
        attempts: 7,
        next_attempt_at: "2026-12-22T10:00:00Z",
        locked_until: null,
        last_error: null,
        created_at: "2026-12-22T10:00:00Z",
      },
      {
        store,
        fetchImpl: async () => new Response("boom", { status: 503 }),
      },
    );
    expect(r500).toEqual({
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    });
    expect(applied[0]).toEqual({
      keyVersion: "kv-1",
      status: "connected",
      lastError: POCHTA_UNAVAILABLE_MSG,
    });

    // Dead transition in worker calls applyKeyVerificationResult with status='error' and reports to Sentry
    const workerStore = {
      claim: async (topics: string[]) =>
        topics.includes("pochta.geo")
          ? [
              {
                id: 10,
                workspace_id: WS_A,
                topic: "pochta.geo",
                order_id: null,
                payload: { key_version: "kv-1" },
                dedupe_key: "pochta:geo:10",
                status: "processing",
                attempts: 7,
                next_attempt_at: "2026-12-22T10:00:00Z",
                locked_until: null,
                last_error: null,
                created_at: "2026-12-22T10:00:00Z",
              },
            ]
          : [],
      complete: async () => {},
      fail: async () => ({ status: "dead" }),
    } as unknown as OutboxWorkerStore;

    await runOutboxWorker({
      store: workerStore,
      runCrm: false,
      pochtaDeps: {
        store,
        fetchImpl: async () => new Response("boom", { status: 500 }),
      },
    });
    expect(applied[applied.length - 1]).toEqual({
      keyVersion: "kv-1",
      status: "error",
      lastError: POCHTA_UNAVAILABLE_MSG,
    });
    expect(mockCaptureServerException).toHaveBeenCalled();
  });

  // Tuzatish 4: geo_incomplete + region_id siz so'rov + to'liq sync
  it("pochta.geo requests /geo/districts without region_id, retries with geo_incomplete when an active region has no districts, and verifies key on full response", async () => {
    const requestedUrls: string[] = [];
    const syncedRows: unknown[] = [];
    const verified: unknown[] = [];

    const store: PochtaHandlerStore = {
      getPochtaIntegration: async () => ({
        status: "connected",
        keyVersion: "kv-geo",
        apiKey: "op_live_geo_12345",
      }),
      syncDistricts: async (rows) => {
        syncedRows.push(...rows);
      },
      applyKeyVerificationResult: async (_ws, kv, res) => {
        verified.push({ kv, ...res });
        return true;
      },
    };

    const geoRow: OutboxRow = {
      id: 21,
      workspace_id: WS_A,
      topic: "pochta.geo",
      order_id: null,
      payload: { key_version: "kv-geo" },
      dedupe_key: "pochta:geo:21",
      status: "processing",
      attempts: 0,
      next_attempt_at: "2026-12-22T10:00:00Z",
      locked_until: null,
      last_error: null,
      created_at: "2026-12-22T10:00:00Z",
    };

    // Missing districts for region 2
    const rIncomplete = await handlePochtaOutbox(geoRow, {
      store,
      fetchImpl: async (url) => {
        requestedUrls.push(String(url));
        if (String(url).endsWith("/geo/regions")) {
          return Response.json({
            regions: [
              { id: 1, name_uz: "Toshkent shahri", active: true },
              { id: 2, name_uz: "Andijon viloyati", active: true },
            ],
          });
        }
        return Response.json({
          districts: [
            { id: 12, region_id: 1, name_uz: "Chilonzor tumani", active: true },
          ],
        });
      },
    });
    expect(requestedUrls).toEqual([
      `${POCHTA_BASE_URL}/geo/regions`,
      `${POCHTA_BASE_URL}/geo/districts`,
    ]);
    expect(rIncomplete).toEqual({
      outcome: "retry",
      error: "geo_incomplete",
      countAttempt: true,
    });
    expect(syncedRows).toHaveLength(0);
    expect(verified[0]).toMatchObject({ verifiedAt: null });

    // Full response succeeds
    const rFull = await handlePochtaOutbox(geoRow, {
      store,
      fetchImpl: async (url) => {
        if (String(url).endsWith("/geo/regions")) {
          return Response.json({
            regions: [
              { id: 1, name_uz: "Toshkent shahri", active: true },
              { id: 2, name_uz: "Andijon viloyati", active: true },
            ],
          });
        }
        return Response.json({
          districts: [
            { id: 12, region_id: 1, name_uz: "Chilonzor tumani", active: true, kind: "district", soato: "1726269" },
            { id: 55, region_id: 2, name_uz: "Asaka tumani", active: true, kind: "district" },
          ],
        });
      },
    });
    expect(rFull).toEqual({ outcome: "done", note: "districts:2" });
    expect(syncedRows).toHaveLength(2);
    expect(verified[1]).toMatchObject({ status: "connected", lastError: null });
    expect((verified[1] as { verifiedAt: string | null }).verifiedAt).toBeTruthy();
  });

  // Mezon 7: Tuman bog'lash
  it("matches Sellera districts across apostrophe/case/whitespace variants only on active rows with matching region, distinguishes shahri vs tumani without synthesizing from kind, and returns null on zero or duplicate matches", () => {
    const rows: PochtaDistrictRow[] = [
      {
        id: 1,
        region_id: 1,
        region_name: "Toshkent viloyati",
        name_uz: "Bekobod shahri",
        kind: "city",
        active: true,
      },
      {
        id: 2,
        region_id: 1,
        region_name: "Toshkent viloyati",
        name_uz: "Bekobod tumani",
        kind: "district",
        active: true,
      },
      {
        id: 3,
        region_id: 2,
        region_name: "Fargʻona  viloyati",
        name_uz: "qo’qon   shahri",
        kind: "city",
        active: true,
      },
      {
        id: 4,
        region_id: 3,
        region_name: "Toshkent shahri",
        name_uz: "Chilonzor tumani",
        kind: "district",
        active: false, // inactive must be ignored
      },
      {
        id: 5,
        region_id: 4,
        region_name: "Toshkent viloyati",
        name_uz: "Angren",
        kind: "city", // must NOT synthesize "Angren shahri"
        active: true,
      },
      {
        id: 6,
        region_id: 5,
        region_name: "Andijon viloyati",
        name_uz: "Asaka tumani",
        kind: "district",
        active: true,
      },
      {
        id: 7,
        region_id: 5,
        region_name: "Andijon viloyati",
        name_uz: "asaka tumani",
        kind: "district",
        active: true,
      },
    ];

    expect(matchPochtaDistrict("Toshkent viloyati", "Bekobod shahri", rows)?.id).toBe(1);
    expect(matchPochtaDistrict("Toshkent viloyati", "Bekobod tumani", rows)?.id).toBe(2);
    expect(matchPochtaDistrict("Farg'ona viloyati", "Qo`qon shahri", rows)?.id).toBe(3);
    expect(matchPochtaDistrict("Fargʼona viloyati", "Qo'qon shahri", rows)?.id).toBe(3);
    expect(matchPochtaDistrict("Toshkent shahri", "Chilonzor tumani", rows)).toBeNull();
    expect(matchPochtaDistrict("Toshkent viloyati", "Angren shahri", rows)).toBeNull();
    expect(matchPochtaDistrict("Andijon viloyati", "Asaka tumani", rows)).toBeNull();
    expect(matchPochtaDistrict("Xorazm viloyati", "Bekobod shahri", rows)).toBeNull();

    const unmatched = findUnmatchedSelleraDistricts(rows, [
      {
        name: "Toshkent viloyati",
        districts: ["Bekobod shahri", "Angren shahri"],
      },
    ]);
    expect(unmatched).toEqual([
      { region: "Toshkent viloyati", district: "Angren shahri" },
    ]);
  });

  // Mezon 8: Worker tartibi va byudjet (PR-B da pochta.create/cancel/sync ham qo'shildi)
  it("claims only pochta.geo (not sync/create/cancel) after Telegram/CAPI within 12s slice leaving budget for CRM and isolates per-workspace errors", async () => {
    expect(SUPPORTED_POCHTA_OUTBOX_TOPICS).toEqual([
      "pochta.geo",
      "pochta.create",
      "pochta.cancel",
      "pochta.sync",
    ]);

    const order: string[] = [];
    const claimedTopics: string[][] = [];
    const fails: Array<{ id: number; opts: unknown }> = [];
    let nowMs = 1_000_000;

    const workerStore = {
      claim: async (topics: string[]) => {
        claimedTopics.push(topics);
        if (topics.includes("telegram.send")) {
          if (claimedTopics.length === 1) {
            return [
              {
                id: 1,
                workspace_id: WS_A,
                topic: "telegram.send",
                order_id: null,
                payload: { kind: "test" },
                dedupe_key: "tg:1",
                status: "processing",
                attempts: 0,
                next_attempt_at: "2026-12-22T10:00:00Z",
                locked_until: null,
                last_error: null,
                created_at: "2026-12-22T10:00:00Z",
              },
            ];
          }
          return [];
        }
        if (topics.includes("pochta.geo")) {
          order.push("claim:pochta");
          return [
            {
              id: 2,
              workspace_id: WS_A,
              topic: "pochta.geo",
              order_id: null,
              payload: { key_version: "kv-bad" },
              dedupe_key: "pochta:bad",
              status: "processing",
              attempts: 0,
              next_attempt_at: "2026-12-22T10:00:00Z",
              locked_until: null,
              last_error: null,
              created_at: "2026-12-22T10:00:00Z",
            },
            {
              id: 3,
              workspace_id: WS_B,
              topic: "pochta.geo",
              order_id: null,
              payload: { key_version: "kv-slow" },
              dedupe_key: "pochta:slow",
              status: "processing",
              attempts: 0,
              next_attempt_at: "2026-12-22T10:00:00Z",
              locked_until: null,
              last_error: null,
              created_at: "2026-12-22T10:00:00Z",
            },
            {
              id: 4,
              workspace_id: WS_B,
              topic: "pochta.geo",
              order_id: null,
              payload: { key_version: "kv-deferred" },
              dedupe_key: "pochta:deferred",
              status: "processing",
              attempts: 0,
              next_attempt_at: "2026-12-22T10:00:00Z",
              locked_until: null,
              last_error: null,
              created_at: "2026-12-22T10:00:00Z",
            },
          ];
        }
        if (topics.includes("crm.update")) {
          order.push("claim:crm");
          return [];
        }
        return [];
      },
      complete: async (id: number) => {
        order.push(`done:${id}`);
      },
      fail: async (id: number, _err: string, opts: unknown) => {
        order.push(`fail:${id}`);
        fails.push({ id, opts });
        return { status: "pending" };
      },
      findPendingIdsForOrder: async () => [],
      getWorkspaceChatId: async () => -1001,
      getOpsChatId: async () => null,
      getOrderBundle: async () => null,
      lockCardSend: async () => async () => undefined,
      setTelegramMessageId: async () => {},
    } as unknown as OutboxWorkerStore;

    await runOutboxWorker({
      store: workerStore,
      now: () => nowMs,
      telegram: {
        sendMessage: async () => {
          order.push("tg:send");
          nowMs += 50;
          return { messageId: 1 };
        },
        editMessageText: async () => ({ edited: true, notModified: false }),
        answerCallbackQuery: async () => {},
      },
      pochtaDeps: {
        store: {
          getPochtaIntegration: async (ws) => {
            if (ws === WS_A) throw new Error("Vault read failed");
            return { status: "connected", keyVersion: "kv-slow", apiKey: "op_live_ok_1234" };
          },
          syncDistricts: async () => {},
          applyKeyVerificationResult: async () => true,
        },
        fetchImpl: async () => {
          // Simulate slow Oson Pochta taking 6s inside the 12s slice
          nowMs += 6_000;
          return new Response("timeout", { status: 504 });
        },
      },
    });

    expect(order).toEqual([
      "tg:send",
      "done:1",
      "claim:pochta",
      "fail:2",
      "fail:3",
      "fail:4",
      "claim:crm",
    ]);
    // 3rd pochta row deferred with countAttempt: false
    expect(fails.find((f) => f.id === 4)?.opts).toEqual({
      countAttempt: false,
      retryAfterSec: 60,
    });
  });
});
