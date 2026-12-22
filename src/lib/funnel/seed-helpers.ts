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
      payload: FunnelSharedFields & { updated_at: string };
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
  nowIso?: string;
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
      payload: {
        ...shared,
        updated_at: input.nowIso ?? new Date().toISOString(),
      },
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
  | { currency: "USD"; usd_rate_uzs: number; usd_rate_set_at?: string };

/**
 * M18: USD kursi qachon o'rnatilganini yozadi. Sana faqat kurs (yoki valyuta) o'zgarganda yangilanadi;
 * kurs o'sha bo'lsa — eski sana saqlanadi (eski yozuvda sana yo'q bo'lsa, yo'qligicha qoladi).
 * Meta'ga yuboriladigan qiymatga ta'sir qilmaydi.
 */
export function stampUsdRateSetAt(
  next: MetaCurrencySeedConfig,
  existingRaw: Record<string, unknown> | null | undefined,
  nowIso: string,
): MetaCurrencySeedConfig {
  if (next.currency !== "USD") {
    return { currency: "UZS" };
  }
  const prev = extractExistingMetaCurrencyConfig(existingRaw);
  if (prev?.currency === "USD" && prev.usd_rate_uzs === next.usd_rate_uzs) {
    const prevSetAt = existingRaw?.usd_rate_set_at;
    return typeof prevSetAt === "string" && prevSetAt
      ? { currency: "USD", usd_rate_uzs: next.usd_rate_uzs, usd_rate_set_at: prevSetAt }
      : { currency: "USD", usd_rate_uzs: next.usd_rate_uzs };
  }
  return { currency: "USD", usd_rate_uzs: next.usd_rate_uzs, usd_rate_set_at: nowIso };
}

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

/**
 * Mavjud integrations.config dan valyuta sozlamasini xavfsiz ajratib oladi.
 * Noto'g'ri yoki bo'sh bo'lsa null qaytaradi.
 */
export function extractExistingMetaCurrencyConfig(
  raw: Record<string, unknown> | null | undefined,
): MetaCurrencySeedConfig | null {
  if (!raw || typeof raw.currency !== "string") {
    return null;
  }
  if (raw.currency === "USD") {
    const rate =
      typeof raw.usd_rate_uzs === "number"
        ? raw.usd_rate_uzs
        : Number(raw.usd_rate_uzs);
    if (Number.isFinite(rate) && rate > 0) {
      return { currency: "USD", usd_rate_uzs: rate };
    }
    return null;
  }
  if (raw.currency === "UZS") {
    return { currency: "UZS" };
  }
  return null;
}

export interface VaultSecretStore<
  TPayload,
  TExisting extends { id: string; secret_id: string | null } = {
    id: string;
    secret_id: string | null;
  },
> {
  getExisting(workspaceId: string): Promise<TExisting | null>;
  secretExists(secretId: string): Promise<boolean>;
  createSecret(workspaceId: string, payload: TPayload): Promise<string>;
  updateSecret(secretId: string, payload: TPayload): Promise<void>;
}

/**
 * Mavjud Vault siri bo'lsa va vault.secrets da topilsa — app_update_secret orqali yangilaydi;
 * aks holda yangi Vault siri yaratadi. Yangi loyihaga tiklanganda secret_id yetim qolsa ham xavfsiz.
 */
async function upsertVaultSecret<
  TPayload,
  TExisting extends { id: string; secret_id: string | null },
>(
  store: VaultSecretStore<TPayload, TExisting>,
  workspaceId: string,
  payload: TPayload,
): Promise<{
  existing: TExisting | null;
  secretId: string;
  secretAction: "created" | "updated";
}> {
  const existing = await store.getExisting(workspaceId);
  if (existing?.secret_id && (await store.secretExists(existing.secret_id))) {
    await store.updateSecret(existing.secret_id, payload);
    return { existing, secretId: existing.secret_id, secretAction: "updated" };
  }

  const secretId = await store.createSecret(workspaceId, payload);
  return { existing, secretId, secretAction: "created" };
}

export interface ExistingMetaCapiIntegration {
  id: string;
  secret_id: string | null;
  config?: Record<string, unknown> | null;
}

export interface MetaCapiSeedStore
  extends VaultSecretStore<string, ExistingMetaCapiIntegration> {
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
 *   META_CURRENCY va META_USD_RATE_UZS bo'sh bo'lsa va mavjud config.currency bo'lsa — mavjud config saqlanadi.
 * - Token berilmasa, lekin META_CURRENCY/META_USD_RATE_UZS berilsa:
 *   mavjud integratsiyada faqat config ni yangilaydi (Vault/secret_id ga tegmaydi).
 */
function preserveMetaTestEventFields(
  next: MetaCurrencySeedConfig,
  existingRaw: Record<string, unknown> | null | undefined,
): MetaCurrencySeedConfig {
  if (!existingRaw) return next;
  const extra: Record<string, unknown> = {};
  if (typeof existingRaw.test_event_code === "string" && existingRaw.test_event_code) {
    extra.test_event_code = existingRaw.test_event_code;
  }
  if (typeof existingRaw.test_event_until === "string" && existingRaw.test_event_until) {
    extra.test_event_until = existingRaw.test_event_until;
  }
  return Object.keys(extra).length > 0 ? { ...next, ...extra } : next;
}

export async function syncMetaCapiIntegration(
  store: MetaCapiSeedStore,
  input: {
    workspaceId: string;
    env: Record<string, string | undefined>;
    nowIso?: string;
  },
): Promise<SyncMetaCapiResult> {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const token = input.env.META_CAPI_TOKEN?.trim() || "";
  const rawCurrency = input.env.META_CURRENCY?.trim();
  const rawRate = input.env.META_USD_RATE_UZS?.trim();
  if (!token && !rawCurrency && !rawRate) {
    return { mode: "skipped" };
  }

  const { config, hasExplicitConfig } = parseMetaCurrencyEnv(input.env);

  if (token) {
    const { existing, secretId, secretAction } = await upsertVaultSecret(
      store,
      input.workspaceId,
      token,
    );
    const preservedConfig = !hasExplicitConfig
      ? extractExistingMetaCurrencyConfig(existing?.config)
      : null;
    const effectiveConfig = preserveMetaTestEventFields(
      stampUsdRateSetAt(preservedConfig ?? config, existing?.config, nowIso),
      existing?.config,
    );
    await store.upsertWithSecret(input.workspaceId, effectiveConfig, secretId);
    return {
      mode: "connected_with_token",
      config: effectiveConfig,
      secretAction,
    };
  }

  const existing = await store.getExisting(input.workspaceId);
  if (existing) {
    const stamped = preserveMetaTestEventFields(
      stampUsdRateSetAt(config, existing.config, nowIso),
      existing.config,
    );
    await store.updateConfigOnly(input.workspaceId, stamped);
    return { mode: "config_updated", config: stamped };
  }

  const stamped = stampUsdRateSetAt(config, null, nowIso);
  await store.insertConfigOnly(input.workspaceId, stamped);
  return { mode: "config_inserted", config: stamped };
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

export interface DesiredFunnelOffer {
  title: string;
  quantity: number;
  price_tiyin: string;
  badge: string | null;
  is_default: boolean;
  sort: number;
}

export interface ExistingFunnelOffer extends DesiredFunnelOffer {
  id: string;
}

export interface FunnelOffersSyncStore {
  listOffers(
    workspaceId: string,
    funnelId: string,
  ): Promise<ExistingFunnelOffer[]>;
  countOrdersForOffer(workspaceId: string, offerId: string): Promise<number>;
  countOpenOrdersForOffer(
    workspaceId: string,
    offerId: string,
  ): Promise<number>;
  updateOffer(
    workspaceId: string,
    offerId: string,
    patch: Omit<DesiredFunnelOffer, "quantity">,
  ): Promise<void>;
  insertOffer(
    workspaceId: string,
    funnelId: string,
    offer: DesiredFunnelOffer,
  ): Promise<void>;
  deleteOffer(workspaceId: string, offerId: string): Promise<void>;
}

export interface FunnelOffersSyncPlan {
  toUpdate: Array<{
    offerId: string;
    quantity: number;
    patch: Omit<DesiredFunnelOffer, "quantity">;
  }>;
  toInsert: DesiredFunnelOffer[];
  toDelete: Array<{
    offerId: string;
    title: string;
    quantity: number;
  }>;
  warnings: string[];
}

/**
 * Mavjud paketlarni quantity bo'yicha solishtirib, xavfsiz yangilash rejasini tuzadi:
 * - Takroriy quantity bo'lsa pre-flight'da xato bilan to'xtaydi;
 * - Buyurtmaga bog'langan paket argumentlardan olib tashlansa pre-flight'da xato bilan to'xtaydi;
 * - Narxi o'zgargan paketda ochiq buyurtmalar bo'lsa ogohlantirish qaytaradi (to'xtatmaydi).
 */
export async function planFunnelOffersSync(
  store: Pick<
    FunnelOffersSyncStore,
    "listOffers" | "countOrdersForOffer" | "countOpenOrdersForOffer"
  >,
  input: {
    workspaceId: string;
    funnelId: string;
    desiredOffers: DesiredFunnelOffer[];
  },
): Promise<FunnelOffersSyncPlan> {
  const existingOffers = await store.listOffers(
    input.workspaceId,
    input.funnelId,
  );

  const existingByQty = new Map<number, ExistingFunnelOffer>();
  for (const offer of existingOffers) {
    if (existingByQty.has(offer.quantity)) {
      throw new Error(
        `Voronkada quantity=${offer.quantity} bo'lgan bir nechta paket topildi — avval dublikat paketlarni bazada bartaraf qiling`,
      );
    }
    existingByQty.set(offer.quantity, offer);
  }

  const desiredByQty = new Map<number, DesiredFunnelOffer>();
  for (const desired of input.desiredOffers) {
    if (desiredByQty.has(desired.quantity)) {
      throw new Error(
        `Argumentlarda quantity=${desired.quantity} takrorlangan`,
      );
    }
    desiredByQty.set(desired.quantity, desired);
  }

  const toUpdate: FunnelOffersSyncPlan["toUpdate"] = [];
  const toInsert: FunnelOffersSyncPlan["toInsert"] = [];
  const toDelete: FunnelOffersSyncPlan["toDelete"] = [];
  const warnings: string[] = [];

  for (const desired of input.desiredOffers) {
    const existing = existingByQty.get(desired.quantity);
    if (!existing) {
      toInsert.push(desired);
      continue;
    }

    toUpdate.push({
      offerId: existing.id,
      quantity: desired.quantity,
      patch: {
        title: desired.title,
        price_tiyin: desired.price_tiyin,
        badge: desired.badge,
        is_default: desired.is_default,
        sort: desired.sort,
      },
    });

    if (BigInt(existing.price_tiyin) !== BigInt(desired.price_tiyin)) {
      const openCount = await store.countOpenOrdersForOffer(
        input.workspaceId,
        existing.id,
      );
      if (openCount > 0) {
        warnings.push(
          `⚠️ ${existing.title} paketida ${openCount} ta ochiq buyurtma eski narxda qoladi; yangi narx faqat yangi lidlarga`,
        );
      }
    }
  }

  for (const existing of existingOffers) {
    if (desiredByQty.has(existing.quantity)) {
      continue;
    }

    const totalOrders = await store.countOrdersForOffer(
      input.workspaceId,
      existing.id,
    );
    if (totalOrders > 0) {
      throw new Error(
        `${existing.title} paketida ${totalOrders} ta buyurtma bor, uni olib tashlab bo'lmaydi — argumentlarda shu paketni qoldiring`,
      );
    }

    toDelete.push({
      offerId: existing.id,
      title: existing.title,
      quantity: existing.quantity,
    });
  }

  return { toUpdate, toInsert, toDelete, warnings };
}

/**
 * Rejalashtirilgan paket o'zgarishlarini joyida qo'llaydi (mavjud ID'lar saqlanadi).
 */
export async function applyFunnelOffersSync(
  store: Pick<
    FunnelOffersSyncStore,
    "updateOffer" | "insertOffer" | "deleteOffer"
  >,
  input: {
    workspaceId: string;
    funnelId: string;
    plan: FunnelOffersSyncPlan;
  },
): Promise<void> {
  for (const item of input.plan.toUpdate) {
    await store.updateOffer(input.workspaceId, item.offerId, item.patch);
  }
  for (const offer of input.plan.toInsert) {
    await store.insertOffer(input.workspaceId, input.funnelId, offer);
  }
  for (const item of input.plan.toDelete) {
    await store.deleteOffer(input.workspaceId, item.offerId);
  }
}
