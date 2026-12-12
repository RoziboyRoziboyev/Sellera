export interface PilotProductStore {
  updateProduct(
    productId: string,
    workspaceId: string,
    patch: { name: string; mxik_code: string | null },
  ): Promise<{ id: string }>;
  insertProduct(input: {
    workspace_id: string;
    name: string;
    mxik_code: string | null;
  }): Promise<{ id: string }>;
}

export interface ExistingFunnelRef {
  id: string;
  workspace_id: string;
  product_id: string | null;
}

/**
 * Voronka allaqachon mavjud bo'lsa, uning product_id sini qayta ishlatadi
 * (nom va mxik_code ni yangilaydi); yangi products qatori yaratmaydi.
 */
export async function upsertPilotProduct(
  store: PilotProductStore,
  input: {
    workspaceId: string;
    existingProductId: string | null | undefined;
    name: string;
    mxikCode: string | null;
  },
): Promise<{ id: string; reused: boolean }> {
  if (input.existingProductId) {
    const updated = await store.updateProduct(
      input.existingProductId,
      input.workspaceId,
      {
        name: input.name,
        mxik_code: input.mxikCode,
      },
    );
    return { id: updated.id, reused: true };
  }

  const inserted = await store.insertProduct({
    workspace_id: input.workspaceId,
    name: input.name,
    mxik_code: input.mxikCode,
  });
  return { id: inserted.id, reused: false };
}

export function assertFunnelOwnership(
  existingFunnel: ExistingFunnelRef | null,
  workspaceId: string | null | undefined,
  slug: string,
): void {
  if (existingFunnel && (!workspaceId || existingFunnel.workspace_id !== workspaceId)) {
    throw new Error(`Bu slug boshqa do'konga tegishli: ${slug}`);
  }
}

export interface FunnelSharedFields {
  workspace_id: string;
  product_id: string;
  slug: string;
  status: string;
  price_tiyin: string;
  old_price_tiyin: string | null;
  delivery_fee_tiyin: string;
  payment_settings: Record<string, unknown>;
}

export type FunnelWritePlan =
  | {
      mode: "insert";
      payload: FunnelSharedFields & { content: Record<string, unknown> };
    }
  | {
      mode: "update";
      funnelId: string;
      payload: FunnelSharedFields;
    };

/**
 * Yangi voronka yaratishda default content yoziladi;
 * mavjud voronkada content saqlab qolinadi (faqat narx, yetkazish, to'lov, status, product_id yangilanadi).
 */
export function buildFunnelWritePlan(input: {
  existingFunnel: ExistingFunnelRef | null;
  workspaceId: string;
  productId: string;
  slug: string;
  status: string;
  priceTiyin: string;
  oldPriceTiyin: string | null;
  deliveryFeeTiyin: string;
  paymentSettings: Record<string, unknown>;
  defaultContent: Record<string, unknown>;
}): FunnelWritePlan {
  assertFunnelOwnership(input.existingFunnel, input.workspaceId, input.slug);

  const shared: FunnelSharedFields = {
    workspace_id: input.workspaceId,
    product_id: input.productId,
    slug: input.slug,
    status: input.status,
    price_tiyin: input.priceTiyin,
    old_price_tiyin: input.oldPriceTiyin,
    delivery_fee_tiyin: input.deliveryFeeTiyin,
    payment_settings: input.paymentSettings,
  };

  if (input.existingFunnel) {
    return {
      mode: "update",
      funnelId: input.existingFunnel.id,
      payload: shared,
    };
  }

  return {
    mode: "insert",
    payload: {
      ...shared,
      content: input.defaultContent,
    },
  };
}

export type MetaCurrencySeedConfig =
  | { currency: "UZS" }
  | { currency: "USD"; usd_rate_uzs: number };

export interface ParsedMetaCurrencyEnv {
  config: MetaCurrencySeedConfig;
  hasExplicitConfig: boolean;
}

/**
 * .env / muhit o'zgaruvchilaridan META_CURRENCY (UZS|USD) va META_USD_RATE_UZS ni tekshiradi.
 * USD bo'lsa kurs majburiy va musbat son bo'lishi shart.
 */
export function parseMetaCurrencyEnv(
  env: Record<string, string | undefined>,
): ParsedMetaCurrencyEnv {
  const rawCurrency = env.META_CURRENCY?.trim().toUpperCase();
  const rawRate = env.META_USD_RATE_UZS?.trim();
  const hasExplicitConfig = Boolean(rawCurrency || rawRate);
  const currency = rawCurrency || "UZS";

  if (currency !== "UZS" && currency !== "USD") {
    throw new Error(
      `META_CURRENCY faqat UZS yoki USD bo'lishi mumkin (keldi: ${currency})`,
    );
  }

  if (currency === "USD") {
    const rate = rawRate ? Number(rawRate) : NaN;
    if (!rawRate || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(
        "META_CURRENCY=USD uchun META_USD_RATE_UZS musbat son bo'lishi shart",
      );
    }
    return {
      config: { currency: "USD", usd_rate_uzs: rate },
      hasExplicitConfig,
    };
  }

  return {
    config: { currency: "UZS" },
    hasExplicitConfig,
  };
}

export interface VaultSecretStore<TPayload> {
  getExisting(
    workspaceId: string,
  ): Promise<{ id: string; secret_id: string | null } | null>;
  secretExists(secretId: string): Promise<boolean>;
  createSecret(workspaceId: string, payload: TPayload): Promise<string>;
  updateSecret(secretId: string, payload: TPayload): Promise<void>;
}

/**
 * Mavjud Vault siri bo'lsa va vault.secrets da topilsa — app_update_secret orqali yangilaydi;
 * aks holda yangi Vault siri yaratadi. Yangi loyihaga tiklanganda secret_id yetim qolsa ham xavfsiz.
 */
async function upsertVaultSecret<TPayload>(
  store: VaultSecretStore<TPayload>,
  workspaceId: string,
  payload: TPayload,
): Promise<{ secretId: string; secretAction: "created" | "updated" }> {
  const existing = await store.getExisting(workspaceId);
  if (existing?.secret_id && (await store.secretExists(existing.secret_id))) {
    await store.updateSecret(existing.secret_id, payload);
    return { secretId: existing.secret_id, secretAction: "updated" };
  }

  const secretId = await store.createSecret(workspaceId, payload);
  return { secretId, secretAction: "created" };
}

export interface MetaCapiSeedStore extends VaultSecretStore<string> {
  upsertWithSecret(
    workspaceId: string,
    config: MetaCurrencySeedConfig,
    secretId: string,
  ): Promise<void>;
  updateConfigOnly(
    workspaceId: string,
    config: MetaCurrencySeedConfig,
  ): Promise<void>;
  insertConfigOnly(
    workspaceId: string,
    config: MetaCurrencySeedConfig,
  ): Promise<void>;
}

export type SyncMetaCapiResult =
  | { mode: "skipped" }
  | {
      mode: "connected_with_token";
      config: MetaCurrencySeedConfig;
      secretAction: "created" | "updated";
    }
  | { mode: "config_updated"; config: MetaCurrencySeedConfig }
  | { mode: "config_inserted"; config: MetaCurrencySeedConfig };

/**
 * Meta CAPI integratsiyasini sinxronlaydi:
 * - META_CAPI_TOKEN berilsa: mavjud secret_id Vault'da bo'lsa app_update_secret, aks holda app_create_secret.
 * - Token berilmasa, lekin META_CURRENCY/META_USD_RATE_UZS berilsa:
 *   mavjud integratsiyada faqat config ni yangilaydi (Vault/secret_id ga tegmaydi).
 */
export async function syncMetaCapiIntegration(
  store: MetaCapiSeedStore,
  input: {
    workspaceId: string;
    env: Record<string, string | undefined>;
  },
): Promise<SyncMetaCapiResult> {
  const token = input.env.META_CAPI_TOKEN?.trim() || "";
  const rawCurrency = input.env.META_CURRENCY?.trim();
  const rawRate = input.env.META_USD_RATE_UZS?.trim();
  if (!token && !rawCurrency && !rawRate) {
    return { mode: "skipped" };
  }

  const { config } = parseMetaCurrencyEnv(input.env);

  if (token) {
    const { secretId, secretAction } = await upsertVaultSecret(
      store,
      input.workspaceId,
      token,
    );
    await store.upsertWithSecret(input.workspaceId, config, secretId);
    return { mode: "connected_with_token", config, secretAction };
  }

  const existing = await store.getExisting(input.workspaceId);
  if (existing) {
    await store.updateConfigOnly(input.workspaceId, config);
    return { mode: "config_updated", config };
  }

  await store.insertConfigOnly(input.workspaceId, config);
  return { mode: "config_inserted", config };
}

export interface AtmosSecretPayload {
  consumer_key: string;
  consumer_secret: string;
  api_key: string;
}

export interface AtmosSeedConfig {
  store_id: number;
  test_mode: boolean;
}

export interface AtmosSeedStore extends VaultSecretStore<AtmosSecretPayload> {
  upsertWithSecret(
    workspaceId: string,
    config: AtmosSeedConfig,
    secretId: string,
  ): Promise<void>;
}

export type SyncAtmosResult =
  | { mode: "skipped" }
  | {
      mode: "connected";
      config: AtmosSeedConfig;
      secretAction: "created" | "updated";
    };

/**
 * Atmos integratsiyasini sinxronlaydi:
 * kalitlar berilmasa o'tkazib yuboradi; berilsa mavjud Vault sirini yangilaydi yoki yaratadi,
 * hamda config (store_id, test_mode) ni ham yangilaydi.
 */
export async function syncAtmosIntegration(
  store: AtmosSeedStore,
  input: {
    workspaceId: string;
    env: Record<string, string | undefined>;
  },
): Promise<SyncAtmosResult> {
  const storeIdRaw = input.env.ATMOS_STORE_ID?.trim();
  const consumerKey = input.env.ATMOS_CONSUMER_KEY?.trim();
  const consumerSecret = input.env.ATMOS_CONSUMER_SECRET?.trim();
  const apiKey = input.env.ATMOS_API_KEY?.trim();
  if (!storeIdRaw || !consumerKey || !consumerSecret || !apiKey) {
    return { mode: "skipped" };
  }

  const storeId = Number(storeIdRaw);
  if (!Number.isInteger(storeId) || storeId <= 0) {
    throw new Error("ATMOS_STORE_ID musbat butun son bo'lishi kerak");
  }

  const config: AtmosSeedConfig = {
    store_id: storeId,
    test_mode: input.env.ATMOS_TEST_MODE !== "false",
  };
  const payload: AtmosSecretPayload = {
    consumer_key: consumerKey,
    consumer_secret: consumerSecret,
    api_key: apiKey,
  };

  const { secretId, secretAction } = await upsertVaultSecret(
    store,
    input.workspaceId,
    payload,
  );
  await store.upsertWithSecret(input.workspaceId, config, secretId);
  return { mode: "connected", config, secretAction };
}
