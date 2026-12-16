import { describe, expect, it, vi } from "vitest";
import {
  runMetaConnect,
  validateMetaPixelId,
  type MetaConnectExistingIntegration,
  type MetaConnectStore,
  type MetaConnectWorkspace,
} from "@/lib/funnel/meta-connect";

function makeStore(options?: {
  workspace?: MetaConnectWorkspace | null;
  integration?: MetaConnectExistingIntegration | null;
  secretExists?: boolean;
}) {
  const workspace =
    options && "workspace" in options
      ? (options.workspace ?? null)
      : {
          id: "ws-1",
          name: "Namuna do'kon",
          slug: "namuna",
          meta_pixel_id: "111111111111111",
        };
  const integration =
    options && "integration" in options ? (options.integration ?? null) : null;
  const secretExistsVal = options?.secretExists ?? true;

  const store: MetaConnectStore = {
    getWorkspaceBySlug: vi.fn().mockResolvedValue(workspace),
    getExistingMetaIntegration: vi.fn().mockResolvedValue(integration),
    updateWorkspacePixel: vi.fn().mockResolvedValue(undefined),
    metaCapiStore: {
      getExisting: vi.fn().mockResolvedValue(
        integration
          ? {
              id: integration.id,
              secret_id: integration.secret_id,
              config: integration.config,
            }
          : null,
      ),
      secretExists: vi.fn().mockResolvedValue(secretExistsVal),
      createSecret: vi.fn().mockResolvedValue("vault-new-1"),
      updateSecret: vi.fn().mockResolvedValue(undefined),
      upsertWithSecret: vi.fn().mockResolvedValue(undefined),
      updateConfigOnly: vi.fn().mockResolvedValue(undefined),
      insertConfigOnly: vi.fn().mockResolvedValue(undefined),
    },
  };
  return store;
}

function expectNoWrites(store: MetaConnectStore) {
  expect(store.updateWorkspacePixel).not.toHaveBeenCalled();
  expect(store.metaCapiStore.createSecret).not.toHaveBeenCalled();
  expect(store.metaCapiStore.updateSecret).not.toHaveBeenCalled();
  expect(store.metaCapiStore.upsertWithSecret).not.toHaveBeenCalled();
  expect(store.metaCapiStore.updateConfigOnly).not.toHaveBeenCalled();
  expect(store.metaCapiStore.insertConfigOnly).not.toHaveBeenCalled();
}

describe("meta:connect", () => {
  it("throws when workspace is not found and writes nothing", async () => {
    const store = makeStore({ workspace: null });
    await expect(
      runMetaConnect(store, {
        shopSlug: "yoq-dokon",
        env: {
          META_PIXEL_ID: "123456789012345",
          META_CURRENCY: "USD",
          META_USD_RATE_UZS: "12850",
        },
        supabaseUrl: "https://example.supabase.co",
        yes: true,
        log: () => {},
      }),
    ).rejects.toThrow(/Workspace topilmadi/);

    expectNoWrites(store);
  });

  it("rejects invalid META_PIXEL_ID formats with zero DB calls", async () => {
    for (const bad of ["abc", "12345", "12345 6789012345", "123456789012345678"]) {
      expect(() => validateMetaPixelId(bad)).toThrow(/META_PIXEL_ID/);

      const store = makeStore();
      await expect(
        runMetaConnect(store, {
          shopSlug: "namuna",
          env: { META_PIXEL_ID: bad },
          supabaseUrl: "https://example.supabase.co",
          yes: true,
          log: () => {},
        }),
      ).rejects.toThrow(/META_PIXEL_ID/);

      expect(store.getWorkspaceBySlug).not.toHaveBeenCalled();
      expectNoWrites(store);
    }
  });

  it("rejects META_CURRENCY=USD without valid META_USD_RATE_UZS before DB calls", async () => {
    const store = makeStore();
    await expect(
      runMetaConnect(store, {
        shopSlug: "namuna",
        env: {
          META_PIXEL_ID: "123456789012345",
          META_CURRENCY: "USD",
        },
        supabaseUrl: "https://example.supabase.co",
        yes: true,
        log: () => {},
      }),
    ).rejects.toThrow(/META_USD_RATE_UZS/);

    expect(store.getWorkspaceBySlug).not.toHaveBeenCalled();
    expectNoWrites(store);
  });

  it("updates pixel and config without calling Vault when META_CAPI_TOKEN is omitted", async () => {
    const store = makeStore({
      integration: {
        id: "int-1",
        config: { currency: "USD", usd_rate_uzs: 12500 },
        secret_id: "vault-existing-1",
      },
    });

    const res = await runMetaConnect(store, {
      shopSlug: "namuna",
      env: {
        META_PIXEL_ID: "987654321098765",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12900",
      },
      supabaseUrl: "https://example.supabase.co",
      yes: true,
      log: () => {},
    });

    expect(res).toEqual({
      dryRun: false,
      workspaceId: "ws-1",
      pixelId: "987654321098765",
      capiResult: {
        mode: "config_updated",
        config: { currency: "USD", usd_rate_uzs: 12900, usd_rate_set_at: expect.any(String) },
      },
      hasSecret: true,
    });
    expect(store.updateWorkspacePixel).toHaveBeenCalledWith(
      "ws-1",
      "987654321098765",
    );
    expect(store.metaCapiStore.updateConfigOnly).toHaveBeenCalledWith("ws-1", {
      currency: "USD",
      usd_rate_uzs: 12900,
      usd_rate_set_at: expect.any(String),
    });
    expect(store.metaCapiStore.secretExists).not.toHaveBeenCalled();
    expect(store.metaCapiStore.createSecret).not.toHaveBeenCalled();
    expect(store.metaCapiStore.updateSecret).not.toHaveBeenCalled();
  });

  it("updates existing Vault secret instead of creating a new one when token + secret_id exist", async () => {
    const store = makeStore({
      integration: {
        id: "int-1",
        config: { currency: "USD", usd_rate_uzs: 12800 },
        secret_id: "vault-existing-1",
      },
      secretExists: true,
    });

    const res = await runMetaConnect(store, {
      shopSlug: "namuna",
      env: {
        META_CAPI_TOKEN: "EAA_SECRET_ROTATED_TOKEN_1234567890",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12950",
      },
      supabaseUrl: "https://example.supabase.co",
      yes: true,
      log: () => {},
    });

    expect(res).toEqual({
      dryRun: false,
      workspaceId: "ws-1",
      pixelId: "111111111111111",
      capiResult: {
        mode: "connected_with_token",
        config: { currency: "USD", usd_rate_uzs: 12950, usd_rate_set_at: expect.any(String) },
        secretAction: "updated",
      },
      hasSecret: true,
    });
    expect(store.updateWorkspacePixel).not.toHaveBeenCalled();
    expect(store.metaCapiStore.updateSecret).toHaveBeenCalledWith(
      "vault-existing-1",
      "EAA_SECRET_ROTATED_TOKEN_1234567890",
    );
    expect(store.metaCapiStore.createSecret).not.toHaveBeenCalled();
    expect(store.metaCapiStore.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "USD", usd_rate_uzs: 12950, usd_rate_set_at: expect.any(String) },
      "vault-existing-1",
    );
  });

  it("performs zero DB writes in --dry-run mode", async () => {
    const store = makeStore({
      integration: {
        id: "int-1",
        config: { currency: "UZS" },
        secret_id: "vault-existing-1",
      },
      secretExists: true,
    });

    const res = await runMetaConnect(store, {
      shopSlug: "namuna",
      env: {
        META_PIXEL_ID: "987654321098765",
        META_CAPI_TOKEN: "EAA_DRY_RUN_TOKEN_999999",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12850",
      },
      supabaseUrl: "https://example.supabase.co",
      dryRun: true,
      log: () => {},
    });

    expect(res).toEqual({
      dryRun: true,
      workspaceId: "ws-1",
      pixelId: "987654321098765",
      config: { currency: "USD", usd_rate_uzs: 12850 },
      hasSecret: true,
    });
    expectNoWrites(store);
  });

  it("does not write when confirmation is declined", async () => {
    const store = makeStore();
    await expect(
      runMetaConnect(store, {
        shopSlug: "namuna",
        env: { META_PIXEL_ID: "987654321098765" },
        supabaseUrl: "https://example.supabase.co",
        confirm: async () => false,
        log: () => {},
      }),
    ).rejects.toThrow(/Bekor qilindi/);

    expectNoWrites(store);
  });

  it("exposes no product, funnel, or offer write methods on MetaConnectStore", () => {
    const store = makeStore();
    expect(Object.keys(store)).toEqual([
      "getWorkspaceBySlug",
      "getExistingMetaIntegration",
      "updateWorkspacePixel",
      "metaCapiStore",
    ]);
  });

  it("never logs META_CAPI_TOKEN, any substring of it, or its length to console", async () => {
    // 47 belgili uzunlik (boshqa chiqish raqamlariga tasodifan mos kelmasligi uchun)
    const secretToken = "EAA_SUPER_SECRET_TOKEN_XYZ_9876543210_ABCDEF_01";
    expect(secretToken).toHaveLength(47);

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const store = makeStore({
        integration: {
          id: "int-1",
          config: { currency: "USD", usd_rate_uzs: 12800 },
          secret_id: "vault-existing-1",
        },
        secretExists: true,
      });

      await runMetaConnect(store, {
        shopSlug: "namuna",
        env: {
          META_PIXEL_ID: "222222222222222",
          META_CAPI_TOKEN: secretToken,
          META_CURRENCY: "USD",
          META_USD_RATE_UZS: "12850",
        },
        supabaseUrl: "https://example.supabase.co",
        yes: true,
      });

      await runMetaConnect(store, {
        shopSlug: "namuna",
        env: {
          META_PIXEL_ID: "222222222222222",
          META_CAPI_TOKEN: secretToken,
          META_CURRENCY: "USD",
          META_USD_RATE_UZS: "12850",
        },
        supabaseUrl: "https://example.supabase.co",
        dryRun: true,
      });

      const allOutput = [
        ...logSpy.mock.calls.flat(),
        ...warnSpy.mock.calls.flat(),
        ...errSpy.mock.calls.flat(),
      ]
        .map(String)
        .join("\n");

      expect(allOutput).toContain("Namuna do'kon");
      expect(allOutput).not.toContain(secretToken);
      expect(allOutput).not.toContain("EAA_SUPER_SECRET");
      expect(allOutput).not.toContain("XYZ_9876543210");
      expect(allOutput).not.toContain(String(secretToken.length));
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it("preserves existing USD config and displays unchanged currency when only META_CAPI_TOKEN is given", async () => {
    const store = makeStore({
      integration: {
        id: "int-1",
        config: { currency: "USD", usd_rate_uzs: 12850 },
        secret_id: "vault-existing-1",
      },
      secretExists: true,
    });

    const dryLogs: string[] = [];
    const dryRes = await runMetaConnect(store, {
      shopSlug: "namuna",
      env: { META_CAPI_TOKEN: "EAA_ROTATE_ONLY" },
      supabaseUrl: "https://example.supabase.co",
      dryRun: true,
      log: (line) => dryLogs.push(line),
    });

    expect(dryRes).toEqual({
      dryRun: true,
      workspaceId: "ws-1",
      pixelId: "111111111111111",
      config: { currency: "USD", usd_rate_uzs: 12850 },
      hasSecret: true,
    });
    expect(dryLogs.join("\n")).toContain(
      "Valyuta:   o'zgarmaydi (USD, 1 USD = 12850 so'm)",
    );
    expectNoWrites(store);

    const applyRes = await runMetaConnect(store, {
      shopSlug: "namuna",
      env: { META_CAPI_TOKEN: "EAA_ROTATE_ONLY" },
      supabaseUrl: "https://example.supabase.co",
      yes: true,
      log: () => {},
    });

    expect(applyRes).toEqual({
      dryRun: false,
      workspaceId: "ws-1",
      pixelId: "111111111111111",
      capiResult: {
        mode: "connected_with_token",
        config: { currency: "USD", usd_rate_uzs: 12850 },
        secretAction: "updated",
      },
      hasSecret: true,
    });
    expect(store.metaCapiStore.updateSecret).toHaveBeenCalledWith(
      "vault-existing-1",
      "EAA_ROTATE_ONLY",
    );
    expect(store.metaCapiStore.createSecret).not.toHaveBeenCalled();
    expect(store.metaCapiStore.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "USD", usd_rate_uzs: 12850 },
      "vault-existing-1",
    );
  });

  it("defaults to UZS when no existing integration exists and only META_CAPI_TOKEN is given", async () => {
    const store = makeStore({ integration: null });

    const res = await runMetaConnect(store, {
      shopSlug: "namuna",
      env: { META_CAPI_TOKEN: "EAA_FIRST_ONLY" },
      supabaseUrl: "https://example.supabase.co",
      yes: true,
      log: () => {},
    });

    expect(res).toEqual({
      dryRun: false,
      workspaceId: "ws-1",
      pixelId: "111111111111111",
      capiResult: {
        mode: "connected_with_token",
        config: { currency: "UZS" },
        secretAction: "created",
      },
      hasSecret: true,
    });
    expect(store.metaCapiStore.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "UZS" },
      "vault-new-1",
    );
  });
});
