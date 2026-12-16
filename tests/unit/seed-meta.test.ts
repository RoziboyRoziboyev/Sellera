import { describe, expect, it, vi } from "vitest";
import {
  parseMetaCurrencyEnv,
  syncAtmosIntegration,
  stampUsdRateSetAt,
  syncMetaCapiIntegration,
  type AtmosSeedStore,
  type MetaCapiSeedStore,
} from "@/lib/funnel/seed-helpers";

const NOW = "2026-12-16T05:00:00.000Z";

function makeMetaStore(
  existing: {
    id: string;
    secret_id: string | null;
    config?: Record<string, unknown> | null;
  } | null,
  secretExists = true,
) {
  const store: MetaCapiSeedStore = {
    getExisting: vi.fn().mockResolvedValue(existing),
    secretExists: vi.fn().mockResolvedValue(secretExists),
    createSecret: vi.fn().mockResolvedValue("vault-secret-new"),
    updateSecret: vi.fn().mockResolvedValue(undefined),
    upsertWithSecret: vi.fn().mockResolvedValue(undefined),
    updateConfigOnly: vi.fn().mockResolvedValue(undefined),
    insertConfigOnly: vi.fn().mockResolvedValue(undefined),
  };
  return store;
}

function makeAtmosStore(
  existing: { id: string; secret_id: string | null } | null,
  secretExists = true,
) {
  const store: AtmosSeedStore = {
    getExisting: vi.fn().mockResolvedValue(existing),
    secretExists: vi.fn().mockResolvedValue(secretExists),
    createSecret: vi.fn().mockResolvedValue("atmos-secret-new"),
    updateSecret: vi.fn().mockResolvedValue(undefined),
    upsertWithSecret: vi.fn().mockResolvedValue(undefined),
  };
  return store;
}

describe("onboard:seller Meta currency & integration sync", () => {
  it("defaults to UZS when META_CURRENCY is unset", () => {
    expect(parseMetaCurrencyEnv({})).toEqual({
      config: { currency: "UZS" },
      hasExplicitConfig: false,
    });
  });

  it("parses USD and positive META_USD_RATE_UZS", () => {
    expect(
      parseMetaCurrencyEnv({ META_CURRENCY: "usd", META_USD_RATE_UZS: "12500" }),
    ).toEqual({
      config: { currency: "USD", usd_rate_uzs: 12500 },
      hasExplicitConfig: true,
    });
  });

  it("throws clear error when META_CURRENCY=USD without valid META_USD_RATE_UZS", () => {
    expect(() => parseMetaCurrencyEnv({ META_CURRENCY: "USD" })).toThrow(
      /META_USD_RATE_UZS/,
    );
    expect(() =>
      parseMetaCurrencyEnv({ META_CURRENCY: "USD", META_USD_RATE_UZS: "0" }),
    ).toThrow(/META_USD_RATE_UZS/);
    expect(() =>
      parseMetaCurrencyEnv({ META_CURRENCY: "USD", META_USD_RATE_UZS: "-10" }),
    ).toThrow(/META_USD_RATE_UZS/);
    expect(() =>
      parseMetaCurrencyEnv({ META_CURRENCY: "EUR", META_USD_RATE_UZS: "12500" }),
    ).toThrow(/META_CURRENCY/);
  });

  it("updates only config on existing integration without touching Vault/token when META_CAPI_TOKEN is omitted", async () => {
    const store = makeMetaStore({ id: "int-1", secret_id: "vault-secret-1" });
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      nowIso: NOW,
      env: { META_CURRENCY: "USD", META_USD_RATE_UZS: "12850" },
    });

    expect(res).toEqual({
      mode: "config_updated",
      config: { currency: "USD", usd_rate_uzs: 12850, usd_rate_set_at: NOW },
    });
    expect(store.createSecret).not.toHaveBeenCalled();
    expect(store.updateSecret).not.toHaveBeenCalled();
    expect(store.secretExists).not.toHaveBeenCalled();
    expect(store.upsertWithSecret).not.toHaveBeenCalled();
    expect(store.updateConfigOnly).toHaveBeenCalledWith("ws-1", {
      currency: "USD",
      usd_rate_uzs: 12850,
      usd_rate_set_at: NOW,
    });
  });

  it("inserts config without secret when no integration and no token yet", async () => {
    const store = makeMetaStore(null);
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      nowIso: NOW,
      env: { META_CURRENCY: "USD", META_USD_RATE_UZS: "12500" },
    });

    expect(res).toEqual({
      mode: "config_inserted",
      config: { currency: "USD", usd_rate_uzs: 12500, usd_rate_set_at: NOW },
    });
    expect(store.createSecret).not.toHaveBeenCalled();
    expect(store.updateSecret).not.toHaveBeenCalled();
    expect(store.insertConfigOnly).toHaveBeenCalledWith("ws-1", {
      currency: "USD",
      usd_rate_uzs: 12500,
      usd_rate_set_at: NOW,
    });
  });

  it("first run with META_CAPI_TOKEN creates Vault secret and upserts integration", async () => {
    const store = makeMetaStore(null);
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      nowIso: NOW,
      env: {
        META_CAPI_TOKEN: "EAA_TEST",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12500",
      },
    });

    expect(res).toEqual({
      mode: "connected_with_token",
      config: { currency: "USD", usd_rate_uzs: 12500, usd_rate_set_at: NOW },
      secretAction: "created",
    });
    expect(store.createSecret).toHaveBeenCalledWith("ws-1", "EAA_TEST");
    expect(store.updateSecret).not.toHaveBeenCalled();
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "USD", usd_rate_uzs: 12500, usd_rate_set_at: NOW },
      "vault-secret-new",
    );
    expect(store.updateConfigOnly).not.toHaveBeenCalled();
  });

  it("second run with META_CAPI_TOKEN updates existing Vault secret without creating a new one", async () => {
    const store = makeMetaStore({ id: "int-1", secret_id: "vault-existing-1" }, true);
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      nowIso: NOW,
      env: {
        META_CAPI_TOKEN: "EAA_NEW",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12900",
      },
    });

    expect(res).toEqual({
      mode: "connected_with_token",
      config: { currency: "USD", usd_rate_uzs: 12900, usd_rate_set_at: NOW },
      secretAction: "updated",
    });
    expect(store.secretExists).toHaveBeenCalledWith("vault-existing-1");
    expect(store.updateSecret).toHaveBeenCalledWith("vault-existing-1", "EAA_NEW");
    expect(store.createSecret).not.toHaveBeenCalled();
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "USD", usd_rate_uzs: 12900, usd_rate_set_at: NOW },
      "vault-existing-1",
    );
  });

  it("creates new Vault secret when restored DB has stale secret_id missing from Vault", async () => {
    const store = makeMetaStore({ id: "int-1", secret_id: "orphaned-uuid" }, false);
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      nowIso: NOW,
      env: {
        META_CAPI_TOKEN: "EAA_RESTORED",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12500",
      },
    });

    expect(res).toEqual({
      mode: "connected_with_token",
      config: { currency: "USD", usd_rate_uzs: 12500, usd_rate_set_at: NOW },
      secretAction: "created",
    });
    expect(store.secretExists).toHaveBeenCalledWith("orphaned-uuid");
    expect(store.updateSecret).not.toHaveBeenCalled();
    expect(store.createSecret).toHaveBeenCalledWith("ws-1", "EAA_RESTORED");
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "USD", usd_rate_uzs: 12500, usd_rate_set_at: NOW },
      "vault-secret-new",
    );
  });

  it("preserves existing USD config when only META_CAPI_TOKEN is provided", async () => {
    const store = makeMetaStore(
      {
        id: "int-1",
        secret_id: "vault-existing-1",
        config: { currency: "USD", usd_rate_uzs: 12850 },
      },
      true,
    );
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      env: { META_CAPI_TOKEN: "EAA_ONLY_TOKEN" },
    });

    expect(res).toEqual({
      mode: "connected_with_token",
      config: { currency: "USD", usd_rate_uzs: 12850 },
      secretAction: "updated",
    });
    expect(store.updateSecret).toHaveBeenCalledWith(
      "vault-existing-1",
      "EAA_ONLY_TOKEN",
    );
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "USD", usd_rate_uzs: 12850 },
      "vault-existing-1",
    );
  });

  it("defaults to UZS when no existing integration exists and only META_CAPI_TOKEN is provided", async () => {
    const store = makeMetaStore(null);
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      env: { META_CAPI_TOKEN: "EAA_FIRST_TOKEN" },
    });

    expect(res).toEqual({
      mode: "connected_with_token",
      config: { currency: "UZS" },
      secretAction: "created",
    });
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "UZS" },
      "vault-secret-new",
    );
  });
});

describe("onboard:seller Atmos Vault sync", () => {
  const atmosEnv = {
    ATMOS_STORE_ID: "42",
    ATMOS_CONSUMER_KEY: "ck_1",
    ATMOS_CONSUMER_SECRET: "cs_1",
    ATMOS_API_KEY: "ak_1",
    ATMOS_TEST_MODE: "false",
  };

  it("skips when Atmos env vars are incomplete", async () => {
    const store = makeAtmosStore(null);
    expect(
      await syncAtmosIntegration(store, { workspaceId: "ws-1", env: {} }),
    ).toEqual({ mode: "skipped" });
    expect(store.getExisting).not.toHaveBeenCalled();
  });

  it("first run creates Atmos Vault secret and upserts config", async () => {
    const store = makeAtmosStore(null);
    const res = await syncAtmosIntegration(store, {
      workspaceId: "ws-1",
      env: atmosEnv,
    });

    expect(res).toEqual({
      mode: "connected",
      config: { store_id: 42, test_mode: false },
      secretAction: "created",
    });
    expect(store.createSecret).toHaveBeenCalledWith("ws-1", {
      consumer_key: "ck_1",
      consumer_secret: "cs_1",
      api_key: "ak_1",
    });
    expect(store.updateSecret).not.toHaveBeenCalled();
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { store_id: 42, test_mode: false },
      "atmos-secret-new",
    );
  });

  it("second run updates existing Vault secret AND updates config (store_id, test_mode)", async () => {
    const store = makeAtmosStore({ id: "int-a", secret_id: "atmos-existing-1" }, true);
    const res = await syncAtmosIntegration(store, {
      workspaceId: "ws-1",
      env: { ...atmosEnv, ATMOS_STORE_ID: "99", ATMOS_TEST_MODE: "true" },
    });

    expect(res).toEqual({
      mode: "connected",
      config: { store_id: 99, test_mode: true },
      secretAction: "updated",
    });
    expect(store.secretExists).toHaveBeenCalledWith("atmos-existing-1");
    expect(store.updateSecret).toHaveBeenCalledWith("atmos-existing-1", {
      consumer_key: "ck_1",
      consumer_secret: "cs_1",
      api_key: "ak_1",
    });
    expect(store.createSecret).not.toHaveBeenCalled();
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { store_id: 99, test_mode: true },
      "atmos-existing-1",
    );
  });

  it("restored DB with orphaned secret_id creates new Vault secret and links it", async () => {
    const store = makeAtmosStore({ id: "int-a", secret_id: "stale-id" }, false);
    const res = await syncAtmosIntegration(store, {
      workspaceId: "ws-1",
      env: atmosEnv,
    });

    expect(res).toEqual({
      mode: "connected",
      config: { store_id: 42, test_mode: false },
      secretAction: "created",
    });
    expect(store.updateSecret).not.toHaveBeenCalled();
    expect(store.createSecret).toHaveBeenCalledOnce();
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { store_id: 42, test_mode: false },
      "atmos-secret-new",
    );
  });
});

describe("M18: usd_rate_set_at", () => {
  const OLD = "2026-12-01T00:00:00.000Z";

  it("keeps the old date when the rate is unchanged", () => {
    expect(
      stampUsdRateSetAt(
        { currency: "USD", usd_rate_uzs: 12850 },
        { currency: "USD", usd_rate_uzs: 12850, usd_rate_set_at: OLD },
        NOW,
      ),
    ).toEqual({ currency: "USD", usd_rate_uzs: 12850, usd_rate_set_at: OLD });
  });

  it("sets a new date only when the rate changes", () => {
    expect(
      stampUsdRateSetAt(
        { currency: "USD", usd_rate_uzs: 12900 },
        { currency: "USD", usd_rate_uzs: 12850, usd_rate_set_at: OLD },
        NOW,
      ),
    ).toEqual({ currency: "USD", usd_rate_uzs: 12900, usd_rate_set_at: NOW });
  });

  it("does not invent a date for a legacy record with the same rate", () => {
    expect(
      stampUsdRateSetAt(
        { currency: "USD", usd_rate_uzs: 12850 },
        { currency: "USD", usd_rate_uzs: 12850 },
        NOW,
      ),
    ).toEqual({ currency: "USD", usd_rate_uzs: 12850 });
  });

  it("UZS has no date", () => {
    expect(
      stampUsdRateSetAt({ currency: "UZS" }, { currency: "USD", usd_rate_uzs: 1, usd_rate_set_at: OLD }, NOW),
    ).toEqual({ currency: "UZS" });
  });

  it("token-only save keeps the existing date", async () => {
    const store = makeMetaStore(
      {
        id: "int-1",
        secret_id: "vault-existing-1",
        config: { currency: "USD", usd_rate_uzs: 12850, usd_rate_set_at: OLD },
      },
      true,
    );
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      nowIso: NOW,
      env: { META_CAPI_TOKEN: "EAA_ONLY_TOKEN" },
    });
    expect(res).toMatchObject({
      config: { currency: "USD", usd_rate_uzs: 12850, usd_rate_set_at: OLD },
    });
  });
});
