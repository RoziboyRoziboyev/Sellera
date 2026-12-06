import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import { AppError } from "@/lib/errors";
import type { PricingResult } from "@/lib/orders/pricing";
import type {
  CallbackResult,
  CreatePaymentInput,
  CreatePaymentResult,
  OfdItem,
  PaymentProvider,
  PaymentRemoteStatus,
  ProviderCtx,
} from "@/lib/payments/types";
import { readJsonSecret } from "@/lib/secrets/vault";

const ATMOS_TIMEOUT_MS = 10_000;
const TOKEN_REFRESH_BUFFER_MS = 60_000;
const DEFAULT_ATMOS_API_BASE = "https://apigw.atmos.uz";
const DEFAULT_ATMOS_PROD_CHECKOUT_BASE = "https://checkout.pays.uz/invoice/get";
const DEFAULT_ATMOS_TEST_CHECKOUT_BASE =
  "https://test-checkout.pays.uz/invoice/get";
const DEFAULT_ATMOS_ALLOWED_CIDR = "92.63.207.0/24";
const TEST_MODE_FALLBACK_MXIK = "00000000000000000";

export type AtmosErrorKind = "timeout" | "transient" | "permanent";

export class AtmosApiError extends Error {
  readonly kind: AtmosErrorKind;
  readonly statusCode: number;

  constructor(kind: AtmosErrorKind, statusCode: number, message: string) {
    super(message);
    this.name = "AtmosApiError";
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CachedToken>();

export function resetAtmosTokenCache(): void {
  tokenCache.clear();
}

const atmosConfigSchema = z.object({
  store_id: z.coerce.number().int().positive(),
  test_mode: z.boolean().default(true),
  delivery_mxik: z.string().trim().min(1).optional().nullable(),
});

const atmosVaultSecretSchema = z.object({
  consumer_key: z.string().min(1),
  consumer_secret: z.string().min(1),
  api_key: z.string().min(1),
});

const atmosCallbackBodySchema = z.object({
  store_id: z.union([z.number().int(), z.string().min(1)]),
  transaction_id: z.union([z.number().int(), z.string().min(1)]),
  transaction_time: z.union([z.string(), z.number()]).optional(),
  amount: z.union([z.number().int(), z.string().regex(/^\d+$/)]),
  invoice: z.union([z.number().int(), z.string().min(1)]),
  sign: z.string().min(1),
});

export function getAtmosApiBase(): string {
  return (process.env.ATMOS_API_BASE || DEFAULT_ATMOS_API_BASE).replace(
    /\/+$/,
    "",
  );
}

export function getAtmosCheckoutBase(testMode: boolean): string {
  if (testMode) {
    return (
      process.env.ATMOS_CHECKOUT_BASE || DEFAULT_ATMOS_TEST_CHECKOUT_BASE
    ).replace(/\/+$/, "");
  }
  return DEFAULT_ATMOS_PROD_CHECKOUT_BASE;
}

export function buildAtmosRedirectUrl(params: {
  testMode: boolean;
  storeId: number;
  transactionId: string;
  redirectLink: string;
}): string {
  const base = getAtmosCheckoutBase(params.testMode);
  const url = new URL(base);
  if (url.pathname === "/" || url.pathname === "") {
    url.pathname = "/invoice/get";
  }
  url.searchParams.set("storeId", String(params.storeId));
  url.searchParams.set("transactionId", params.transactionId);
  url.searchParams.set("redirectLink", params.redirectLink);
  return url.toString();
}

/**
 * Atmos merchant/pay/create uchun ofd_items tuzadi.
 * Hujjat bo'yicha quantity yuborilmaydi; to'liq summa amount (tiyin) da beriladi.
 * sum(ofd_items.amount) === expectedAmountTiyin sharti tekshiriladi.
 */
export function buildAtmosOfdItems(input: {
  method: "atmos_full" | "atmos_prepay";
  productName: string;
  productMxikCode: string | null;
  deliveryMxikCode?: string | null;
  pricing: PricingResult;
  testMode: boolean;
}): OfdItem[] {
  let productMxik = input.productMxikCode?.trim() || null;
  if (!productMxik) {
    if (!input.testMode) {
      console.error(
        "[atmos] Mahsulot mxik_code kiritilmagan (prod rejimda to'lov o'chiq)",
      );
      throw new AppError(
        "PAYMENT_METHOD_DISABLED",
        "Onlayn to'lov hozircha mavjud emas",
      );
    }
    console.warn(
      "[atmos] Mahsulot mxik_code yo'q — test_mode da vaqtinchalik kod ishlatildi",
    );
    productMxik = TEST_MODE_FALLBACK_MXIK;
  }

  const items: OfdItem[] = [];

  if (input.method === "atmos_prepay") {
    items.push({
      ofd_code: productMxik,
      name: input.productName,
      amount: Number(input.pricing.prepay),
    });
  } else {
    const productAmount = input.pricing.subtotal - input.pricing.discount;
    items.push({
      ofd_code: productMxik,
      name: input.productName,
      amount: Number(productAmount),
    });

    if (input.pricing.delivery > 0n) {
      let deliveryMxik = input.deliveryMxikCode?.trim() || null;
      if (!deliveryMxik) {
        if (!input.testMode) {
          console.error(
            "[atmos] Yetkazib berish delivery_mxik kiritilmagan (prod rejimda to'lov o'chiq)",
          );
          throw new AppError(
            "PAYMENT_METHOD_DISABLED",
            "Onlayn to'lov hozircha mavjud emas",
          );
        }
        console.warn(
          "[atmos] delivery_mxik yo'q — test_mode da vaqtinchalik kod ishlatildi",
        );
        deliveryMxik = TEST_MODE_FALLBACK_MXIK;
      }
      items.push({
        ofd_code: deliveryMxik,
        name: "Yetkazib berish",
        amount: Number(input.pricing.delivery),
      });
    }
  }

  const sumTiyin = items.reduce((acc, item) => acc + BigInt(item.amount), 0n);
  if (sumTiyin !== input.pricing.dueNow) {
    throw new AppError(
      "INTERNAL",
      `OFD summasi mos emas: ${sumTiyin.toString()} !== ${input.pricing.dueNow.toString()}`,
    );
  }

  return items;
}

export function verifyAtmosSignature(params: {
  storeId: string | number;
  transactionId: string | number;
  invoice: string | number;
  amount: string | number;
  apiKey: string;
  sign: string;
}): { valid: boolean; algo: "md5" | "sha256" | null } {
  const providedHex = params.sign.trim().toLowerCase();
  const raw = `${params.storeId}${params.transactionId}${params.invoice}${params.amount}${params.apiKey}`;

  if (/^[0-9a-f]{32}$/.test(providedHex)) {
    const expected = createHash("md5").update(raw).digest("hex");
    const valid = timingSafeEqual(
      Buffer.from(providedHex, "utf8"),
      Buffer.from(expected, "utf8"),
    );
    return { valid, algo: valid ? "md5" : null };
  }

  if (/^[0-9a-f]{64}$/.test(providedHex)) {
    const expected = createHash("sha256").update(raw).digest("hex");
    const valid = timingSafeEqual(
      Buffer.from(providedHex, "utf8"),
      Buffer.from(expected, "utf8"),
    );
    return { valid, algo: valid ? "sha256" : null };
  }

  return { valid: false, algo: null };
}

function parseIpv4Int(ip: string): number | null {
  const normalized = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  const parts = normalized.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

export function isAtmosIpAllowed(
  clientIp: string | null,
  testMode: boolean,
  allowedCidr: string | undefined = process.env.ATMOS_ALLOWED_CIDR ??
    DEFAULT_ATMOS_ALLOWED_CIDR,
): boolean {
  if (testMode) return true;
  if (!allowedCidr || !allowedCidr.trim()) return true;
  if (!clientIp) return false;

  const ipInt = parseIpv4Int(clientIp.trim());
  if (ipInt === null) return false;

  const cidrs = allowedCidr
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

  for (const cidr of cidrs) {
    const [netStr, prefixStr] = cidr.split("/");
    const netInt = parseIpv4Int(netStr ?? "");
    if (netInt === null) continue;
    const prefix = prefixStr === undefined ? 32 : Number(prefixStr);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    if ((ipInt & mask) === (netInt & mask)) {
      return true;
    }
  }

  return false;
}

export async function loadAtmosProviderContext(
  workspaceId: string,
): Promise<ProviderCtx | null> {
  const db = adminDb();
  const { data: integration, error } = await db
    .from("integrations")
    .select("status, config, secret_id")
    .eq("workspace_id", workspaceId)
    .eq("provider", "atmos")
    .eq("status", "connected")
    .maybeSingle();

  if (error || !integration || !integration.secret_id) {
    return null;
  }

  const parsedConfig = atmosConfigSchema.safeParse(integration.config);
  if (!parsedConfig.success) {
    return null;
  }

  const rawSecret = await readJsonSecret<unknown>(
    String(integration.secret_id),
  );
  const parsedSecret = atmosVaultSecretSchema.safeParse(rawSecret);
  if (!parsedSecret.success) {
    return null;
  }

  return {
    workspaceId,
    storeId: parsedConfig.data.store_id,
    testMode: parsedConfig.data.test_mode,
    deliveryMxik: parsedConfig.data.delivery_mxik ?? null,
    secrets: {
      consumerKey: parsedSecret.data.consumer_key,
      consumerSecret: parsedSecret.data.consumer_secret,
      apiKey: parsedSecret.data.api_key,
    },
  };
}

export async function isAtmosConnected(workspaceId: string): Promise<boolean> {
  const db = adminDb();
  const { data } = await db
    .from("integrations")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("provider", "atmos")
    .eq("status", "connected")
    .maybeSingle();
  return Boolean(data);
}

export function createAtmosProvider(options?: {
  fetchImpl?: typeof fetch;
  now?: () => number;
}): PaymentProvider {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = options?.now ?? Date.now;

  async function fetchWithTimeout(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(ATMOS_TIMEOUT_MS),
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError");
      throw new AtmosApiError(
        isTimeout ? "timeout" : "transient",
        504,
        isTimeout
          ? "Atmos javob vaqti tugadi"
          : "Atmos bilan ulanishda tarmoq xatosi",
      );
    }
  }

  async function getAccessToken(ctx: ProviderCtx): Promise<string> {
    const cacheKey = ctx.secrets.consumerKey;
    const cached = tokenCache.get(cacheKey);
    const currentMs = now();
    if (cached && currentMs < cached.expiresAtMs - TOKEN_REFRESH_BUFFER_MS) {
      return cached.accessToken;
    }

    const basic = Buffer.from(
      `${ctx.secrets.consumerKey}:${ctx.secrets.consumerSecret}`,
      "utf8",
    ).toString("base64");

    const response = await fetchWithTimeout(
      `${getAtmosApiBase()}/token?grant_type=client_credentials`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
        },
      },
    );

    const json = (await response.json().catch(() => null)) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
    } | null;

    if (!response.ok || !json?.access_token) {
      throw new AtmosApiError(
        response.status >= 500 ? "transient" : "permanent",
        response.status || 502,
        `Atmos token olinmadi (${response.status})`,
      );
    }

    const expiresInSec =
      typeof json.expires_in === "number" && json.expires_in > 0
        ? json.expires_in
        : 3600;
    tokenCache.set(cacheKey, {
      accessToken: json.access_token,
      expiresAtMs: currentMs + expiresInSec * 1000,
    });

    return json.access_token;
  }

  return {
    async createPayment(
      ctx: ProviderCtx,
      input: CreatePaymentInput,
    ): Promise<CreatePaymentResult> {
      const accessToken = await getAccessToken(ctx);
      const accountVal = Number(input.accountNo);
      const account = Number.isSafeInteger(accountVal)
        ? accountVal
        : String(input.accountNo);

      const response = await fetchWithTimeout(
        `${getAtmosApiBase()}/merchant/pay/create`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            store_id: ctx.storeId,
            amount: Number(input.amountTiyin),
            account,
            lang: input.locale,
            ofd_items: input.ofdItems,
          }),
        },
      );

      const json = (await response.json().catch(() => null)) as {
        transaction_id?: number | string;
        result?: { code?: string; description?: string };
      } | null;

      if (
        !response.ok ||
        !json ||
        json.result?.code !== "OK" ||
        json.transaction_id === undefined ||
        json.transaction_id === null
      ) {
        const desc =
          json?.result?.description ?? `Atmos HTTP ${response.status}`;
        throw new AtmosApiError(
          response.status >= 500 ? "transient" : "permanent",
          response.status || 502,
          `Atmos createPayment xatosi: ${desc}`,
        );
      }

      const providerTxnId = String(json.transaction_id);
      const redirectUrl = buildAtmosRedirectUrl({
        testMode: ctx.testMode,
        storeId: ctx.storeId,
        transactionId: providerTxnId,
        redirectLink: input.returnUrl,
      });

      return {
        providerTxnId,
        redirectUrl,
        rawPayload: json as Record<string, unknown>,
      };
    },

    async handleCallback(
      ctx: ProviderCtx,
      body: unknown,
    ): Promise<CallbackResult> {
      const parsed = atmosCallbackBodySchema.safeParse(body);
      if (!parsed.success) {
        return {
          ok: false,
          signAlgo: null,
          storeId: 0,
          transactionId: "",
          invoice: "",
          amountTiyin: 0n,
          reason: "Callback maydonlari yaroqsiz",
        };
      }

      const data = parsed.data;
      const storeId = Number(data.store_id);
      if (!Number.isInteger(storeId) || storeId !== ctx.storeId) {
        return {
          ok: false,
          signAlgo: null,
          storeId: Number.isInteger(storeId) ? storeId : 0,
          transactionId: String(data.transaction_id),
          invoice: String(data.invoice),
          amountTiyin: BigInt(data.amount),
          reason: "store_id mos emas",
        };
      }

      const signCheck = verifyAtmosSignature({
        storeId: data.store_id,
        transactionId: data.transaction_id,
        invoice: data.invoice,
        amount: data.amount,
        apiKey: ctx.secrets.apiKey,
        sign: data.sign,
      });

      if (!signCheck.valid) {
        return {
          ok: false,
          signAlgo: null,
          storeId,
          transactionId: String(data.transaction_id),
          invoice: String(data.invoice),
          amountTiyin: BigInt(data.amount),
          reason: "Imzo noto'g'ri",
        };
      }

      return {
        ok: true,
        signAlgo: signCheck.algo,
        storeId,
        transactionId: String(data.transaction_id),
        invoice: String(data.invoice),
        amountTiyin: BigInt(data.amount),
        transactionTime:
          data.transaction_time !== undefined
            ? String(data.transaction_time)
            : undefined,
      };
    },

    async getStatus(): Promise<PaymentRemoteStatus> {
      // Hujjatda merchant/pay/get holat kodlari to'liq tasdiqlanguncha 'unknown' qaytaradi.
      return "unknown";
    },
  };
}
