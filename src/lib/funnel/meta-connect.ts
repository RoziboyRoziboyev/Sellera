import {
  extractExistingMetaCurrencyConfig,
  parseMetaCurrencyEnv,
  syncMetaCapiIntegration,
  type MetaCapiSeedStore,
  type MetaCurrencySeedConfig,
  type SyncMetaCapiResult,
} from "./seed-helpers";

const META_PIXEL_ID_REGEX = /^\d{14,17}$/;

/**
 * Meta Pixel ID ni tekshiradi (14–17 xonali raqamlar). Bo'sh bo'lsa null qaytaradi.
 */
export function validateMetaPixelId(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return null;
  }
  if (!META_PIXEL_ID_REGEX.test(trimmed)) {
    throw new Error(
      "META_PIXEL_ID noto'g'ri formatda: faqat 14–17 xonali raqam bo'lishi kerak",
    );
  }
  return trimmed;
}

export interface MetaConnectWorkspace {
  id: string;
  name: string;
  slug: string;
  meta_pixel_id: string | null;
}

export interface MetaConnectExistingIntegration {
  id: string;
  config: Record<string, unknown> | null;
  secret_id: string | null;
}

export interface MetaConnectStore {
  getWorkspaceBySlug(slug: string): Promise<MetaConnectWorkspace | null>;
  getExistingMetaIntegration(
    workspaceId: string,
  ): Promise<MetaConnectExistingIntegration | null>;
  updateWorkspacePixel(workspaceId: string, pixelId: string): Promise<void>;
  metaCapiStore: MetaCapiSeedStore;
}

export interface MetaConnectInput {
  shopSlug: string;
  env: Record<string, string | undefined>;
  supabaseUrl: string;
  dryRun?: boolean;
  yes?: boolean;
  confirm?: () => Promise<boolean>;
  log?: (line: string) => void;
}

export type MetaConnectResult =
  | {
      dryRun: true;
      workspaceId: string;
      pixelId: string | null;
      config: MetaCurrencySeedConfig | Record<string, unknown> | null;
      hasSecret: boolean;
    }
  | {
      dryRun: false;
      workspaceId: string;
      pixelId: string | null;
      capiResult: SyncMetaCapiResult;
      hasSecret: boolean;
    };

function formatCurrencyDisplay(
  config: MetaCurrencySeedConfig | Record<string, unknown> | null,
): string {
  if (!config || typeof config.currency !== "string") {
    return "o'zgarmaydi";
  }
  if (config.currency === "USD") {
    return `USD (1 USD = ${config.usd_rate_uzs} so'm)`;
  }
  return config.currency;
}

function formatUnchangedCurrencyDisplay(config: MetaCurrencySeedConfig): string {
  if (config.currency === "USD") {
    return `o'zgarmaydi (USD, 1 USD = ${config.usd_rate_uzs} so'm)`;
  }
  return `o'zgarmaydi (${config.currency})`;
}

/**
 * Mavjud workspace'ga Meta Pixel + CAPI ni xavfsiz ulaydi / yangilaydi.
 * Mahsulot, voronka, paketlar, Telegram yoki Atmos'ga tegmaydi.
 * Token qiymati, qismi yoki uzunligi hech qachon logga chiqarilmaydi.
 */
export async function runMetaConnect(
  store: MetaConnectStore,
  input: MetaConnectInput,
): Promise<MetaConnectResult> {
  const log = input.log ?? console.log;
  const shopSlug = input.shopSlug.trim();
  if (!shopSlug) {
    throw new Error("--shop-slug majburiy");
  }

  const pixelId = validateMetaPixelId(input.env.META_PIXEL_ID);
  const hasToken = Boolean(input.env.META_CAPI_TOKEN?.trim());
  const hasCurrencyOrRate = Boolean(
    input.env.META_CURRENCY?.trim() || input.env.META_USD_RATE_UZS?.trim(),
  );

  if (!pixelId && !hasToken && !hasCurrencyOrRate) {
    throw new Error(
      "Kamida bitta sozlama kerak: META_PIXEL_ID, META_CAPI_TOKEN yoki META_CURRENCY",
    );
  }

  const parsedEnv = hasCurrencyOrRate ? parseMetaCurrencyEnv(input.env) : null;

  const ws = await store.getWorkspaceBySlug(shopSlug);
  if (!ws) {
    throw new Error(`Workspace topilmadi: ${shopSlug}`);
  }

  const existing = await store.getExistingMetaIntegration(ws.id);

  let tokenPlan = "tegilmaydi";
  let existingSecretValid = false;
  if (hasToken) {
    if (
      existing?.secret_id &&
      (await store.metaCapiStore.secretExists(existing.secret_id))
    ) {
      existingSecretValid = true;
      tokenPlan = "mavjud Vault siri yangilanadi";
    } else {
      tokenPlan = "yangi Vault siri yaratiladi";
    }
  } else if (existing?.secret_id) {
    existingSecretValid = true;
  }

  const existingCurrencyConfig = extractExistingMetaCurrencyConfig(
    existing?.config,
  );
  let plannedConfig: MetaCurrencySeedConfig | Record<string, unknown> | null;
  let currencyPlanDisplay: string;

  if (parsedEnv) {
    plannedConfig = parsedEnv.config;
    currencyPlanDisplay = formatCurrencyDisplay(parsedEnv.config);
  } else if (existingCurrencyConfig) {
    plannedConfig = existingCurrencyConfig;
    currencyPlanDisplay = formatUnchangedCurrencyDisplay(existingCurrencyConfig);
  } else if (hasToken) {
    plannedConfig = { currency: "UZS" };
    currencyPlanDisplay = "UZS";
  } else {
    plannedConfig = existing?.config ?? null;
    currencyPlanDisplay = "o'zgarmaydi";
  }

  const nextPixelId = pixelId ?? ws.meta_pixel_id;

  log("Meta Pixel + CAPI ulash rejasi:");
  log(`  Workspace: ${ws.name} (${ws.slug})`);
  log(`  Supabase:  ${input.supabaseUrl}`);
  log(
    `  Pixel:     ${
      pixelId !== null
        ? `${ws.meta_pixel_id ?? "(yo'q)"} → ${pixelId}`
        : `${ws.meta_pixel_id ?? "(yo'q)"} (tegilmaydi)`
    }`,
  );
  log(`  Valyuta:   ${currencyPlanDisplay}`);
  log(`  Token:     ${tokenPlan}`);

  if (input.dryRun) {
    log("Dry-run rejimi: bazaga hech narsa yozilmadi.");
    return {
      dryRun: true,
      workspaceId: ws.id,
      pixelId: nextPixelId,
      config: plannedConfig,
      hasSecret: existingSecretValid,
    };
  }

  if (!input.yes && input.confirm) {
    const confirmed = await input.confirm();
    if (!confirmed) {
      throw new Error("Bekor qilindi");
    }
  }

  if (pixelId !== null) {
    await store.updateWorkspacePixel(ws.id, pixelId);
  }

  const capiResult = await syncMetaCapiIntegration(store.metaCapiStore, {
    workspaceId: ws.id,
    env: input.env,
  });

  const hasSecret =
    capiResult.mode === "connected_with_token" ? true : Boolean(existing?.secret_id);
  const finalConfig =
    capiResult.mode === "skipped" ? (existing?.config ?? null) : capiResult.config;

  log("✅ Meta ulash yakunlandi:");
  log(`  Pixel ID: ${nextPixelId ?? "(yo'q)"}`);
  log(`  Valyuta:  ${formatCurrencyDisplay(finalConfig)}`);
  log(`  Secret:   ${hasSecret}`);

  return {
    dryRun: false,
    workspaceId: ws.id,
    pixelId: nextPixelId,
    capiResult,
    hasSecret,
  };
}

export interface MetaConnectFormAdapterInput {
  shopSlug: string;
  pixelId?: string | null;
  currency?: "UZS" | "USD";
  usdRateUzs?: number | null;
  capiToken?: string | null;
  supabaseUrl?: string;
}

/**
 * Admin paneli forma qiymatlarini runMetaConnect kirishiga (env-shaklidagi obyekt,
 * yes: true, dryRun: false, log: no-op) o'giruvchi adapter.
 */
export function buildMetaConnectInputFromForm(
  input: MetaConnectFormAdapterInput,
): MetaConnectInput {
  const env: Record<string, string | undefined> = {};
  if (input.pixelId && input.pixelId.trim()) {
    env.META_PIXEL_ID = input.pixelId.trim();
  }
  if (input.currency) {
    env.META_CURRENCY = input.currency;
  }
  if (
    input.currency === "USD" &&
    input.usdRateUzs !== undefined &&
    input.usdRateUzs !== null
  ) {
    env.META_USD_RATE_UZS = String(input.usdRateUzs);
  }
  if (input.capiToken && input.capiToken.trim()) {
    env.META_CAPI_TOKEN = input.capiToken.trim();
  }

  return {
    shopSlug: input.shopSlug,
    env,
    supabaseUrl: input.supabaseUrl ?? "",
    dryRun: false,
    yes: true,
    log: () => {},
  };
}
