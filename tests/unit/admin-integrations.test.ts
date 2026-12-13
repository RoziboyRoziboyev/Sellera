import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildMetaConnectInputFromForm } from "@/lib/funnel/meta-connect";
import {
  checkFunnelActivationReadiness,
  metaConnectFormSchema,
} from "@/lib/admin/validation";
import {
  disconnectTelegramGroup,
  enqueueTelegramTestMessage,
  regenerateTelegramCode,
  saveSellerMetaIntegration,
} from "@/lib/admin/mutations";
import { buildPaymentSettingsFromForm } from "@/lib/admin/validation";

const WS_ID = "11111111-1111-4111-8111-111111111111";

interface IntegrationMockState {
  workspace: {
    id: string;
    name: string;
    slug: string;
    meta_pixel_id: string | null;
    telegram_chat_id: number | null;
    telegram_connect_code: string | null;
    updated_at: string;
  };
  funnels: { slug: string }[];
  metaIntegration: {
    id: string;
    workspace_id: string;
    provider: "meta_capi";
    status: string;
    config: Record<string, unknown> | null;
    secret_id: string | null;
  } | null;
  vaultSecrets: Map<string, string>;
  outboxRows: Record<string, unknown>[];
  auditLogs: Record<string, unknown>[];
}

function makeIntegrationDb(state: IntegrationMockState): SupabaseClient {
  return {
    rpc: vi.fn(async (fn: string, params: Record<string, unknown>) => {
      if (fn === "app_read_secret") {
        const id = String(params.p_id);
        return { data: state.vaultSecrets.get(id) ?? null, error: null };
      }
      if (fn === "app_create_secret") {
        const id = `sec-${state.vaultSecrets.size + 1}`;
        state.vaultSecrets.set(id, String(params.p_secret));
        return { data: id, error: null };
      }
      if (fn === "app_update_secret") {
        const id = String(params.p_id);
        state.vaultSecrets.set(id, String(params.p_secret));
        return { data: null, error: null };
      }
      throw new Error(`Unexpected rpc: ${fn}`);
    }),
    from(table: string) {
      if (table === "workspaces") {
        return {
          select() {
            const filters: Record<string, unknown> = {};
            const b = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                return b;
              },
              async maybeSingle() {
                const match =
                  (filters.id && filters.id === state.workspace.id) ||
                  (filters.slug && filters.slug === state.workspace.slug);
                return { data: match ? { ...state.workspace } : null, error: null };
              },
            };
            return b;
          },
          update(patch: Record<string, unknown>) {
            return {
              eq() {
                Object.assign(state.workspace, patch);
                return {
                  select() {
                    return {
                      single: async () => ({
                        data: { ...state.workspace },
                        error: null,
                      }),
                    };
                  },
                  then(r: (v: unknown) => void, rej?: (e: unknown) => void) {
                    return Promise.resolve({ error: null }).then(r, rej);
                  },
                };
              },
            };
          },
        };
      }
      if (table === "funnels") {
        return {
          select() {
            return {
              eq: async () => ({ data: state.funnels, error: null }),
            };
          },
        };
      }
      if (table === "integrations") {
        return {
          select() {
            const filters: Record<string, unknown> = {};
            const b = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                return b;
              },
              async maybeSingle() {
                if (
                  state.metaIntegration &&
                  (!filters.provider || filters.provider === "meta_capi")
                ) {
                  return { data: { ...state.metaIntegration }, error: null };
                }
                return { data: null, error: null };
              },
            };
            return b;
          },
          update(patch: Record<string, unknown>) {
            return {
              eq() {
                return {
                  eq: async () => {
                    if (state.metaIntegration) {
                      Object.assign(state.metaIntegration, patch);
                    }
                    return { error: null };
                  },
                };
              },
            };
          },
          upsert: async (row: Record<string, unknown>) => {
            state.metaIntegration = {
              id: "int-1",
              workspace_id: String(row.workspace_id),
              provider: "meta_capi",
              status: String(row.status),
              config: (row.config as Record<string, unknown>) ?? null,
              secret_id: row.secret_id ? String(row.secret_id) : null,
            };
            return { error: null };
          },
          insert: async (row: Record<string, unknown>) => {
            state.metaIntegration = {
              id: "int-1",
              workspace_id: String(row.workspace_id),
              provider: "meta_capi",
              status: String(row.status),
              config: (row.config as Record<string, unknown>) ?? null,
              secret_id: row.secret_id ? String(row.secret_id) : null,
            };
            return { error: null };
          },
        };
      }
      if (table === "outbox") {
        return {
          upsert: async (row: Record<string, unknown>) => {
            const exists = state.outboxRows.some(
              (r) => r.dedupe_key === row.dedupe_key,
            );
            if (!exists) state.outboxRows.push(row);
            return { error: null };
          },
        };
      }
      if (table === "admin_audit_log") {
        return {
          upsert: async (row: Record<string, unknown>) => {
            state.metaIntegration = {
              id: "int-1",
              workspace_id: String(row.workspace_id),
              provider: "meta_capi",
              status: String(row.status),
              config: (row.config as Record<string, unknown>) ?? null,
              secret_id: row.secret_id ? String(row.secret_id) : null,
            };
            return { error: null };
          },
          insert: async (row: Record<string, unknown>) => {
            state.auditLogs.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;
}

describe("M11-C admin Telegram & Meta integrations", () => {
  let state: IntegrationMockState;

  beforeEach(() => {
    state = {
      workspace: {
        id: WS_ID,
        name: "Demo",
        slug: "demo",
        meta_pixel_id: null,
        telegram_chat_id: -100999888,
        telegram_connect_code: "OLD_CODE_123",
        updated_at: "2026-12-13T00:00:00.000Z",
      },
      funnels: [{ slug: "f1" }, { slug: "f2" }],
      metaIntegration: {
        id: "int-1",
        workspace_id: WS_ID,
        provider: "meta_capi",
        status: "connected",
        config: { currency: "USD", usd_rate_uzs: 12850 },
        secret_id: "sec-1",
      },
      vaultSecrets: new Map([["sec-1", "OLD_SECRET"]]),
      outboxRows: [],
      auditLogs: [],
    };
  });

  it("regenerates Telegram code and disconnects group with new code + audit", async () => {
    const db = makeIntegrationDb(state);

    const regen = await regenerateTelegramCode(db, "owner@sellera.uz", WS_ID);
    expect(regen.ok).toBe(true);
    if (regen.ok) {
      expect(regen.connectCode).not.toBe("OLD_CODE_123");
      expect(state.workspace.telegram_connect_code).toBe(regen.connectCode);
    }

    const disconn = await disconnectTelegramGroup(db, "owner@sellera.uz", WS_ID);
    expect(disconn.ok).toBe(true);
    expect(state.workspace.telegram_chat_id).toBeNull();
    expect(state.auditLogs.map((a) => a.action)).toEqual([
      "telegram.code_regenerated",
      "telegram.disconnected",
    ]);
  });

  it("enqueues Telegram test message into outbox (no direct fetch) with 1-min dedupe", async () => {
    const db = makeIntegrationDb(state);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const nowMs = 1_700_000_040_000;
    const r1 = await enqueueTelegramTestMessage(db, "owner@sellera.uz", WS_ID, nowMs);
    const r2 = await enqueueTelegramTestMessage(db, "owner@sellera.uz", WS_ID, nowMs + 5000);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(state.outboxRows).toHaveLength(1);
    expect(state.outboxRows[0]).toMatchObject({
      workspace_id: WS_ID,
      topic: "telegram.send",
      order_id: null,
      payload: { kind: "test" },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("validates metaConnectFormSchema and converts form values via buildMetaConnectInputFromForm", () => {
    expect(
      metaConnectFormSchema.safeParse({
        pixelId: "123456789012345",
        currency: "USD",
        usdRateUzs: "12850",
        capiToken: "",
      }).success,
    ).toBe(true);

    // Noto'g'ri pixel
    expect(
      metaConnectFormSchema.safeParse({
        pixelId: "123",
        currency: "UZS",
        usdRateUzs: null,
        capiToken: "",
      }).success,
    ).toBe(false);

    // USD kursi yo'q
    expect(
      metaConnectFormSchema.safeParse({
        pixelId: "123456789012345",
        currency: "USD",
        usdRateUzs: "",
        capiToken: "",
      }).success,
    ).toBe(false);

    const adapted = buildMetaConnectInputFromForm({
      shopSlug: "demo",
      pixelId: "123456789012345",
      currency: "USD",
      usdRateUzs: 12850,
      capiToken: "EAAG_SECRET_TOKEN",
      supabaseUrl: "https://proj.supabase.co",
    });
    expect(adapted).toMatchObject({
      shopSlug: "demo",
      yes: true,
      dryRun: false,
      env: {
        META_PIXEL_ID: "123456789012345",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12850",
        META_CAPI_TOKEN: "EAAG_SECRET_TOKEN",
      },
    });

    // currency berilmaganda usdRateUzs buildMetaConnectInputFromForm da yuborilmaydi
    const ignoredRateInput = buildMetaConnectInputFromForm({
      shopSlug: "demo",
      currency: undefined,
      usdRateUzs: 12000,
      capiToken: "x",
      supabaseUrl: "https://proj.supabase.co",
    });
    expect(ignoredRateInput.env.META_USD_RATE_UZS).toBeUndefined();
  });

  it("preserves existing USD config on token-only save and never leaks token in audit/result/error", async () => {
    const db = makeIntegrationDb(state);
    const secretToken = "EAAG_SUPER_SECRET_XYZ_999";

    const res = await saveSellerMetaIntegration(db, "owner@sellera.uz", {
      workspaceId: WS_ID,
      input: {
        pixelId: "",
        currency: undefined,
        usdRateUzs: 12000,
        capiToken: secretToken,
      },
      supabaseUrl: "https://proj.supabase.co",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.currency).toBe("USD");
      expect(res.usdRateUzs).toBe(12850);
      expect(res.funnelSlugs).toEqual(["f1", "f2"]);
      expect(JSON.stringify(res)).not.toContain(secretToken);
    }

    expect(state.vaultSecrets.get("sec-1")).toBe(
      JSON.stringify({ access_token: secretToken }),
    );
    expect(state.metaIntegration?.config).toEqual({
      currency: "USD",
      usd_rate_uzs: 12850,
    });
    const lastAudit = state.auditLogs.at(-1)!;
    expect(lastAudit.action).toBe("meta.updated");
    expect((lastAudit.after as Record<string, unknown>).token).toBe("set");
    expect(JSON.stringify(lastAudit)).not.toContain(secretToken);

    // Vault RPC xato qaytarganda ham xato matnida token bo'lmasligi shart
    const failingDb = makeIntegrationDb(state);
    (failingDb as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc = vi.fn(
      async (fn: string) => {
        if (fn === "app_read_secret") return { data: "ok", error: null };
        return { error: { message: `Vault failed for ${secretToken}` } };
      },
    );
    const errRes = await saveSellerMetaIntegration(failingDb, "owner@sellera.uz", {
      workspaceId: WS_ID,
      input: {
        pixelId: "",
        currency: undefined,
        usdRateUzs: null,
        capiToken: secretToken,
      },
      supabaseUrl: "https://proj.supabase.co",
    });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.error).not.toContain(secretToken);
      expect(errRes.error).toContain("[REDACTED]");
    }
  });

  it("adds non-blocking warning in activation readiness when Meta Pixel is missing", () => {
    const readiness = checkFunnelActivationReadiness({
      content: { headline: "Soat", images: ["https://cdn.example/1.jpg"] },
      priceTiyin: "19900000",
      offers: [{ is_default: true }],
      paymentSettings: buildPaymentSettingsFromForm({
        codEnabled: true,
        atmosEnabled: false,
        prepayEnabled: false,
        prepayAmountSoum: 0,
        onlineIncentivePercent: 0,
      }),
      atmosConnected: false,
      telegramConnected: true,
      pixelConnected: false,
    });

    expect(readiness.ok).toBe(true);
    expect(readiness.warnings).toContain(
      "Meta Pixel ulanmagan, reklama optimizatsiyasi ishlamaydi",
    );
  });
});
