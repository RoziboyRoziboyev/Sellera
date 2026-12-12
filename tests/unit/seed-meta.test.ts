import { describe, expect, it, vi } from "vitest";
import {
  parseMetaCurrencyEnv,
  syncMetaCapiIntegration,
  type MetaCapiSeedStore,
} from "@/lib/funnel/seed-helpers";

function makeStore(existing: { id: string } | null) {
  const store: MetaCapiSeedStore = {
    getExisting: vi.fn().mockResolvedValue(existing),
    createSecret: vi.fn().mockResolvedValue("vault-secret-1"),
    upsertWithSecret: vi.fn().mockResolvedValue(undefined),
    updateConfigOnly: vi.fn().mockResolvedValue(undefined),
    insertConfigOnly: vi.fn().mockResolvedValue(undefined),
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
    const store = makeStore({ id: "int-1" });
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      env: { META_CURRENCY: "USD", META_USD_RATE_UZS: "12850" },
    });

    expect(res).toEqual({
      mode: "config_updated",
      config: { currency: "USD", usd_rate_uzs: 12850 },
    });
    expect(store.createSecret).not.toHaveBeenCalled();
    expect(store.upsertWithSecret).not.toHaveBeenCalled();
    expect(store.updateConfigOnly).toHaveBeenCalledWith("ws-1", {
      currency: "USD",
      usd_rate_uzs: 12850,
    });
  });

  it("inserts config without secret when no integration and no token yet", async () => {
    const store = makeStore(null);
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      env: { META_CURRENCY: "USD", META_USD_RATE_UZS: "12500" },
    });

    expect(res).toEqual({
      mode: "config_inserted",
      config: { currency: "USD", usd_rate_uzs: 12500 },
    });
    expect(store.createSecret).not.toHaveBeenCalled();
    expect(store.insertConfigOnly).toHaveBeenCalledWith("ws-1", {
      currency: "USD",
      usd_rate_uzs: 12500,
    });
  });

  it("creates Vault secret and upserts integration when META_CAPI_TOKEN is provided", async () => {
    const store = makeStore({ id: "int-1" });
    const res = await syncMetaCapiIntegration(store, {
      workspaceId: "ws-1",
      env: {
        META_CAPI_TOKEN: "EAA_TEST",
        META_CURRENCY: "USD",
        META_USD_RATE_UZS: "12500",
      },
    });

    expect(res).toEqual({
      mode: "connected_with_token",
      config: { currency: "USD", usd_rate_uzs: 12500 },
    });
    expect(store.createSecret).toHaveBeenCalledWith("ws-1", "EAA_TEST");
    expect(store.upsertWithSecret).toHaveBeenCalledWith(
      "ws-1",
      { currency: "USD", usd_rate_uzs: 12500 },
      "vault-secret-1",
    );
    expect(store.updateConfigOnly).not.toHaveBeenCalled();
  });
});
