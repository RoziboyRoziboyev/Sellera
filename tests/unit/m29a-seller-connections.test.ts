import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  saveMetaTestEventCode,
  saveSellerMetaIntegration,
} from "@/lib/integrations/meta-connect-service";
import { getSellerConnections } from "@/lib/seller/queries";
import { updateOrderAddress } from "@/lib/orders/address";
import { syncMetaCapiIntegration, type MetaCapiSeedStore } from "@/lib/funnel/seed-helpers";
import { handleCapiOutbox, type CapiHandlerStore } from "@/lib/outbox/handlers/capi";
import { extractAttributionFromSearch } from "@/lib/tracking/attribution";
import { META_AD_URL_PARAMETERS } from "@/components/seller/ConnectionsClient";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const ORDER_ID = "33333333-3333-4333-8333-333333333333";

function makeFakeSellerMetaDb(opts?: {
  status?: string;
  config?: Record<string, unknown>;
  secretId?: string | null;
}) {
  const auditInserts: Record<string, unknown>[] = [];
  const integrationUpdates: Record<string, unknown>[] = [];
  const integrationRow =
    opts?.status !== undefined
      ? {
          id: "int-1",
          status: opts.status,
          config: opts.config ?? {
            currency: "USD",
            usd_rate_uzs: 12800,
            usd_rate_set_at: "2026-12-20T00:00:00.000Z",
          },
          secret_id: opts.secretId ?? "sec-1",
        }
      : null;

  const db = {
    from(table: string) {
      if (table === "integrations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: integrationRow, error: null }),
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            integrationUpdates.push(payload);
            return {
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            };
          },
        };
      }
      if (table === "admin_audit_log") {
        return {
          insert: async (entry: Record<string, unknown>) => {
            auditInserts.push(entry);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return { db: db as never, auditInserts, integrationUpdates };
}

describe("M29 PR-A: Seller connections & security", () => {
  it("parses copied META_AD_URL_PARAMETERS completely with extractAttributionFromSearch", () => {
    const filled = META_AD_URL_PARAMETERS.replace("{{campaign.name}}", "Winter_Sale")
      .replace("{{ad.name}}", "Video_1")
      .replace("{{adset.name}}", "Tashkent_25_45")
      .replace("{{campaign.id}}", "120001")
      .replace("{{adset.id}}", "120002")
      .replace("{{ad.id}}", "120003");

    expect(META_AD_URL_PARAMETERS).toContain("{{campaign.name}}");
    expect(META_AD_URL_PARAMETERS).not.toContain("%7B%7B");

    const parsed = extractAttributionFromSearch(`?${filled}`);
    expect(parsed.utm).toEqual({
      source: "facebook",
      medium: "paid",
      campaign: "Winter_Sale",
      content: "Video_1",
      term: "Tashkent_25_45",
    });
    expect(parsed.fb).toEqual({
      campaignId: "120001",
      adsetId: "120002",
      adId: "120003",
    });
  });

  it("refuses test_event_code if meta_capi is not connected and preserves currency/rate/usd_rate_set_at", async () => {
    const notConnected = makeFakeSellerMetaDb({ status: "error" });
    const failRes = await saveMetaTestEventCode(
      notConnected.db,
      "seller:sotuvchi@shop.uz",
      { workspaceId: WS_A, testEventCode: "TEST123" },
    );
    expect(failRes.ok).toBe(false);
    expect(notConnected.integrationUpdates).toHaveLength(0);

    const noSecret = makeFakeSellerMetaDb({ status: "connected", secretId: null });
    // Force secret_id to null on the row
    const noSecretDb = {
      from: (table: string) => {
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: "int-1", status: "connected", config: {}, secret_id: null },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return (noSecret.db as { from: (t: string) => unknown }).from(table);
      },
    };
    const noSecretRes = await saveMetaTestEventCode(
      noSecretDb as never,
      "seller:sotuvchi@shop.uz",
      { workspaceId: WS_A, testEventCode: "TEST123" },
    );
    expect(noSecretRes.ok).toBe(false);

    const connected = makeFakeSellerMetaDb({
      status: "connected",
      config: {
        currency: "USD",
        usd_rate_uzs: 12850,
        usd_rate_set_at: "2026-12-20T05:00:00.000Z",
      },
    });
    const nowMs = Date.parse("2026-12-22T10:00:00.000Z");
    const okRes = await saveMetaTestEventCode(
      connected.db,
      "seller:sotuvchi@shop.uz",
      { workspaceId: WS_A, testEventCode: "TEST999", nowMs },
    );
    expect(okRes).toEqual({
      ok: true,
      testEventCode: "TEST999",
      testEventUntil: "2026-12-22T11:00:00.000Z",
    });
    expect(connected.integrationUpdates[0]).toEqual({
      config: {
        currency: "USD",
        usd_rate_uzs: 12850,
        usd_rate_set_at: "2026-12-20T05:00:00.000Z",
        test_event_code: "TEST999",
        test_event_until: "2026-12-22T11:00:00.000Z",
      },
    });
  });

  it("preserves test_event_code and test_event_until when syncMetaCapiIntegration updates currency/token", async () => {
    let storedConfig: Record<string, unknown> = {
      currency: "USD",
      usd_rate_uzs: 12800,
      usd_rate_set_at: "2026-12-20T00:00:00.000Z",
      test_event_code: "TEST555",
      test_event_until: "2026-12-22T12:00:00.000Z",
    };

    const store: MetaCapiSeedStore = {
      getExisting: async () => ({
        id: "int-1",
        config: storedConfig,
        secret_id: "sec-1",
      }),
      secretExists: async () => true,
      createSecret: async () => "sec-1",
      updateSecret: async () => {},
      upsertWithSecret: async (_wsId, config) => {
        storedConfig = config as unknown as Record<string, unknown>;
      },
      updateConfigOnly: async (_wsId, config) => {
        storedConfig = config as unknown as Record<string, unknown>;
      },
      insertConfigOnly: async () => {},
    };

    await syncMetaCapiIntegration(store, {
      workspaceId: WS_A,
      env: { META_CURRENCY: "USD", META_USD_RATE_UZS: "12900" },
      nowIso: "2026-12-22T11:15:00.000Z",
    });

    expect(storedConfig).toMatchObject({
      currency: "USD",
      usd_rate_uzs: 12900,
      usd_rate_set_at: "2026-12-22T11:15:00.000Z",
      test_event_code: "TEST555",
      test_event_until: "2026-12-22T12:00:00.000Z",
    });

    await syncMetaCapiIntegration(store, {
      workspaceId: WS_A,
      env: { META_CAPI_TOKEN: "EAAB_NEW_TOKEN" },
      nowIso: "2026-12-22T11:20:00.000Z",
    });

    expect(storedConfig).toMatchObject({
      currency: "USD",
      usd_rate_uzs: 12900,
      test_event_code: "TEST555",
      test_event_until: "2026-12-22T12:00:00.000Z",
    });
  });

  it("sends workspace test_event_code within 60 minutes, ignores expired code, and isolates workspaces", async () => {
    const sentPayloads: Record<string, unknown>[] = [];
    const fetchImpl: typeof fetch = (async (_url, init) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify({ events_received: 1, fbtrace_id: "tr-1" }), {
        status: 200,
      });
    }) as typeof fetch;

    function makeStore(workspaceId: string, config: Record<string, unknown>): CapiHandlerStore {
      return {
        getCapiOrderBundle: async () => ({
          workspace: { id: workspaceId, metaPixelId: "123456789012345" },
          integration: { config, accessToken: "EAAB_TEST_TOKEN" },
          order: {
            id: ORDER_ID,
            workspaceId,
            customerId: "44444444-4444-4444-8444-444444444444",
            productId: "55555555-5555-4555-8555-555555555555",
            paymentStatus: "unpaid",
            subtotalTiyin: "19900000",
            prepayTiyin: "0",
            paidTiyin: "0",
            totalTiyin: "19900000",
            customerName: "Ali",
            customerPhone: "998901234567",
            clientIp: null,
            clientUserAgent: null,
            landingUrl: "https://sellera.uz/shop/test",
            fbclid: null,
            fbc: null,
            fbp: null,
            createdAt: "2026-12-22T10:00:00.000Z",
          },
        }),
        getExistingCapiEvent: async () => null,
        upsertCapiEvent: async () => {},
      };
    }

    const row = {
      id: 1,
      workspace_id: WS_A,
      topic: "capi.send",
      order_id: ORDER_ID,
      payload: { event_name: "Lead", event_id: `${ORDER_ID}:Lead` },
      dedupe_key: "capi:test:1",
      status: "pending" as const,
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: "2026-12-22T10:05:00.000Z",
      locked_until: null,
      last_error: null,
      created_at: "2026-12-22T10:05:00.000Z",
    };

    // Active within 60m
    await handleCapiOutbox(row, {
      store: makeStore(WS_A, {
        currency: "UZS",
        test_event_code: "TEST_WS_A",
        test_event_until: "2026-12-22T11:00:00.000Z",
      }),
      fetchImpl,
      now: () => Date.parse("2026-12-22T10:30:00.000Z"),
    });
    expect(sentPayloads[0]?.test_event_code).toBe("TEST_WS_A");

    // Expired after 60m
    await handleCapiOutbox(row, {
      store: makeStore(WS_A, {
        currency: "UZS",
        test_event_code: "TEST_WS_A",
        test_event_until: "2026-12-22T11:00:00.000Z",
      }),
      fetchImpl,
      now: () => Date.parse("2026-12-22T11:01:00.000Z"),
    });
    expect(sentPayloads[1]?.test_event_code).toBeUndefined();

    // Another workspace without test_event_code
    await handleCapiOutbox(
      { ...row, workspace_id: WS_B },
      {
        store: makeStore(WS_B, { currency: "UZS" }),
        fetchImpl,
        now: () => Date.parse("2026-12-22T10:30:00.000Z"),
      },
    );
    expect(sentPayloads[2]?.test_event_code).toBeUndefined();
  });

  it("redacts token from seller meta error & audit contains field names only", async () => {
    const secretToken = "EAAB_SUPER_SECRET_TOKEN_12345";
    const auditInserts: Record<string, unknown>[] = [];
    const db = {
      from(table: string) {
        if (table === "workspaces") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: WS_A, slug: "test-shop", meta_pixel_id: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "funnels") {
          return {
            select: () => ({
              eq: async () => ({ data: [], error: null }),
            }),
          };
        }
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        if (table === "admin_audit_log") {
          return {
            insert: async (entry: Record<string, unknown>) => {
              auditInserts.push(entry);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    const res = await saveSellerMetaIntegration(db as never, "seller:s@shop.uz", {
      workspaceId: WS_A,
      input: {
        pixelId: "bad-pixel",
        currency: "UZS",
        capiToken: secretToken,
      },
      auditMode: "seller",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).not.toContain(secretToken);
    }
    expect(JSON.stringify(auditInserts)).not.toContain(secretToken);
  });

  it("passes seller actor to update_order_address and rejects STALE_ORDER", async () => {
    const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
    const db = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        if (args.p_expected_updated_at === "stale") {
          return { data: null, error: { message: "STALE_ORDER" } };
        }
        return {
          data: [{ changed: true, changed_fields: ["region", "district"], updated_at: "2026-12-22T12:00:00Z" }],
          error: null,
        };
      }),
      from: () => ({
        insert: async () => ({ error: null }),
      }),
    };

    const stale = await updateOrderAddress(db as never, {
      workspaceId: WS_A,
      orderId: ORDER_ID,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      expectedUpdatedAt: "stale",
      actor: "seller:sotuvchi@shop.uz",
      auditActorEmail: "seller:sotuvchi@shop.uz",
    });
    expect(stale).toMatchObject({ ok: false, code: "CONFLICT" });

    const ok = await updateOrderAddress(db as never, {
      workspaceId: WS_A,
      orderId: ORDER_ID,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      expectedUpdatedAt: "2026-12-22T11:00:00Z",
      actor: "seller:sotuvchi@shop.uz",
      auditActorEmail: "seller:sotuvchi@shop.uz",
    });
    expect(ok).toMatchObject({ ok: true, changed: true });
    expect(rpcCalls[1]?.args.p_actor).toBe("seller:sotuvchi@shop.uz");
  });

  it("successful seller meta save writes changedFields-only audit without token/pixel/rate values, and vault error returns DB_ERROR", async () => {
    const secretToken = "EAAB_SUCCESS_SECRET_98765";
    const auditInserts: Record<string, unknown>[] = [];
    const rpcCalls: string[] = [];

    const db = {
      rpc: vi.fn(async (fn: string) => {
        rpcCalls.push(fn);
        if (fn === "app_create_secret") return { data: "sec-new-1", error: null };
        if (fn === "app_secret_exists") return { data: true, error: null };
        return { data: null, error: null };
      }),
      from(table: string) {
        if (table === "workspaces") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: WS_A, slug: "test-shop", meta_pixel_id: null },
                  error: null,
                }),
              }),
            }),
            update: () => ({
              eq: async () => ({ error: null }),
            }),
          };
        }
        if (table === "funnels") {
          return {
            select: () => ({
              eq: async () => ({ data: [{ slug: "f-1" }], error: null }),
            }),
          };
        }
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
            upsert: async () => ({ error: null }),
          };
        }
        if (table === "admin_audit_log") {
          return {
            insert: async (entry: Record<string, unknown>) => {
              auditInserts.push(entry);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    const okRes = await saveSellerMetaIntegration(db as never, "seller:s@shop.uz", {
      workspaceId: WS_A,
      input: {
        pixelId: "123456789012345",
        currency: "USD",
        usdRateUzs: 12850,
        capiToken: secretToken,
      },
      supabaseUrl: "https://example.supabase.co",
      auditMode: "seller",
    });

    expect(okRes.ok).toBe(true);
    expect(rpcCalls).toContain("app_create_secret");
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0]).toMatchObject({
      actor_email: "seller:s@shop.uz",
      action: "meta.updated",
      before: null,
      after: {
        changedFields: ["pixelId", "currency", "usdRateUzs", "capiToken"],
      },
    });
    const serializedAudit = JSON.stringify(auditInserts);
    expect(serializedAudit).not.toContain(secretToken);
    expect(serializedAudit).not.toContain("123456789012345");
    expect(serializedAudit).not.toContain("12850");
    expect(JSON.stringify(okRes)).not.toContain(secretToken);

    // Vault/DB error in auditMode="seller" returns DB_ERROR and logs redacted error
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failingVaultDb = {
      ...db,
      rpc: vi.fn(async () => ({
        data: null,
        error: { message: `vault failure with ${secretToken}` },
      })),
    };
    const errRes = await saveSellerMetaIntegration(
      failingVaultDb as never,
      "seller:s@shop.uz",
      {
        workspaceId: WS_A,
        input: {
          pixelId: "123456789012345",
          currency: "UZS",
          capiToken: secretToken,
        },
        supabaseUrl: "https://example.supabase.co",
        auditMode: "seller",
      },
    );
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.code).toBe("DB_ERROR");
      expect(errRes.error).not.toContain(secretToken);
    }
    expect(errSpy).toHaveBeenCalled();
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain(secretToken);
    errSpy.mockRestore();
  });

  it("getSellerConnections throws on capiEventsRes / outbox errors", async () => {
    const db = {
      from(table: string) {
        if (table === "workspaces") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { name: "Shop", slug: "shop", telegram_chat_id: null, telegram_connect_code: "A", meta_pixel_id: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        if (table === "funnels") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "outbox") {
          return {
            select: () => ({
              eq: () => ({
                in: () => ({
                  eq: () => ({
                    is: () => ({
                      order: () => ({
                        limit: () => ({
                          maybeSingle: async () => ({ data: null, error: null }),
                        }),
                      }),
                    }),
                    order: () => ({
                      limit: () => ({
                        maybeSingle: async () => ({ data: null, error: null }),
                      }),
                    }),
                    like: () => ({
                      order: () => ({
                        limit: () => ({
                          maybeSingle: async () => ({ data: null, error: null }),
                        }),
                      }),
                    }),
                  }),
                  order: () => ({
                    limit: async () => ({ data: [], error: null }),
                  }),
                }),
                eq: () => ({
                  not: () => ({
                    order: () => ({
                      limit: async () => ({ data: null, error: { message: "outbox_fail" } }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "capi_events") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({ data: null, error: { message: "capi_events_fail" } }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    await expect(getSellerConnections(WS_A, db as never)).rejects.toThrow(
      "Seller ulanishlar capi_events xatosi: capi_events_fail",
    );
  });

  it("ensures src/lib/seller/* never imports @/lib/admin/queries", () => {
    const sellerDir = path.resolve(process.cwd(), "src/lib/seller");
    for (const file of readdirSync(sellerDir)) {
      if (!file.endsWith(".ts")) continue;
      const content = readFileSync(path.join(sellerDir, file), "utf8");
      expect(content).not.toContain("@/lib/admin/queries");
    }
  });
});
