import { createHash } from "node:crypto";
import { z } from "zod";
import {
  computeMetaValue,
  type MetaPixelCurrency,
  type MetaValueResult,
} from "@/lib/integrations/meta-currency";
import { parseDbTiyin, type Tiyin } from "@/lib/money";
import { isErasedPhone, normalize as normalizePhone } from "@/lib/phone";

export type { MetaPixelCurrency, MetaValueResult };

export const DEFAULT_META_GRAPH_VERSION = "v27.0";
export const META_CAPI_TIMEOUT_MS = 10_000;

export const metaCapiConfigSchema = z.object({
  currency: z.enum(["UZS", "USD"]).default("UZS"),
  usd_rate_uzs: z.coerce.number().positive().optional(),
});

export type MetaCapiConfig = z.infer<typeof metaCapiConfigSchema>;

export type MetaCapiErrorKind = "transient" | "client";

export class MetaCapiApiError extends Error {
  readonly kind: MetaCapiErrorKind;
  readonly statusCode: number;
  readonly errorCode?: number;
  readonly fbtraceId?: string;

  constructor(
    kind: MetaCapiErrorKind,
    statusCode: number,
    message: string,
    opts?: { errorCode?: number; fbtraceId?: string },
  ) {
    super(message);
    this.name = "MetaCapiApiError";
    this.kind = kind;
    this.statusCode = statusCode;
    this.errorCode = opts?.errorCode;
    this.fbtraceId = opts?.fbtraceId;
  }
}

export function getMetaGraphVersion(): string {
  return process.env.META_GRAPH_VERSION?.trim() || DEFAULT_META_GRAPH_VERSION;
}

export function hashSha256(value: string): string {
  return createHash("sha256")
    .update(value.trim().toLowerCase(), "utf8")
    .digest("hex");
}

export function hashPhone(phone: string | null | undefined): string | undefined {
  if (!phone || isErasedPhone(phone)) return undefined;
  const norm = normalizePhone(phone);
  if (norm.ok) {
    return hashSha256(norm.phone);
  }
  const digits = phone.replace(/\D/g, "");
  return digits ? hashSha256(digits) : undefined;
}

function normalizeNameToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, "");
}

/**
 * Meta Customer Information Parameters bo'yicha:
 * birinchi so'z -> fn, qolgani (bo'lsa) -> ln; trim + lowercase + tinish belgilarsiz -> sha256.
 */
export function hashNameParts(name: string | null | undefined): {
  fn?: string;
  ln?: string;
} {
  if (!name) return {};
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {};

  const fnNorm = normalizeNameToken(parts[0]!);
  const fn = fnNorm ? hashSha256(fnNorm) : undefined;

  let ln: string | undefined;
  if (parts.length > 1) {
    const lnNorm = normalizeNameToken(parts.slice(1).join(""));
    if (lnNorm) {
      ln = hashSha256(lnNorm);
    }
  }

  return {
    ...(fn ? { fn } : {}),
    ...(ln ? { ln } : {}),
  };
}

export function hashFirstName(
  name: string | null | undefined,
): string | undefined {
  return hashNameParts(name).fn;
}

/**
 * docs/MVP.md 9-bo'lim va M7 4-band:
 * orders.fbc bo'lsa — o'zi; aks holda fbclid bo'lsa — fb.1.<order_created_at_ms>.<fbclid>.
 */
export function formatFbc(
  fbc: string | null | undefined,
  fbclid: string | null | undefined,
  orderCreatedAtMs: number,
): string | undefined {
  const cleanFbc = fbc?.trim();
  if (cleanFbc) return cleanFbc;

  const cleanFbclid = fbclid?.trim();
  if (!cleanFbclid) return undefined;
  if (cleanFbclid.startsWith("fb.1.")) return cleanFbclid;

  const ms = Number.isFinite(orderCreatedAtMs) ? Math.floor(orderCreatedAtMs) : 0;
  return `fb.1.${ms}.${cleanFbclid}`;
}

export function parseMetaCapiConfig(raw: unknown): MetaCapiConfig {
  if (
    raw &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    (raw as Record<string, unknown>).currency === "USD"
  ) {
    const rawRate = (raw as Record<string, unknown>).usd_rate_uzs;
    if (rawRate !== undefined && rawRate !== null && rawRate !== "") {
      const rateParsed = z.coerce.number().positive().safeParse(rawRate);
      if (rateParsed.success && Number.isFinite(rateParsed.data)) {
        return { currency: "USD", usd_rate_uzs: rateParsed.data };
      }
    }
    return { currency: "USD" };
  }
  const parsed = metaCapiConfigSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { currency: "UZS" };
}

export function toMetaPixelCurrency(config: MetaCapiConfig): MetaPixelCurrency {
  if (config.currency === "UZS") {
    return { currency: "UZS" };
  }
  const rate = config.usd_rate_uzs;
  return {
    currency: "USD",
    usdRateUzs:
      typeof rate === "number" && Number.isFinite(rate) && rate > 0
        ? rate
        : null,
  };
}

export function parseMetaPixelCurrency(raw: unknown): MetaPixelCurrency {
  return toMetaPixelCurrency(parseMetaCapiConfig(raw));
}

export function computeCapiValue(
  amountTiyin: Tiyin | string | number,
  config: MetaCapiConfig,
): MetaValueResult {
  return computeMetaValue(
    parseDbTiyin(amountTiyin),
    toMetaPixelCurrency(config),
  );
}

export interface MetaCapiUserData {
  ph?: string[];
  fn?: string[];
  ln?: string[];
  external_id?: string[];
  country?: string[];
  client_ip_address?: string;
  client_user_agent?: string;
  fbc?: string;
  fbp?: string;
}

export interface MetaCapiCustomData {
  currency: "UZS" | "USD";
  value: number;
  content_ids: string[];
  content_type: "product";
  order_id: string;
  payment_method?: "cod";
}

export interface MetaCapiEventPayload {
  event_name: "Lead" | "InitiateCheckout" | "Prepaid" | "Purchase";
  event_time: number;
  event_id: string;
  action_source: "website";
  event_source_url?: string;
  user_data: MetaCapiUserData;
  custom_data: MetaCapiCustomData;
}

export interface SendMetaCapiParams {
  pixelId: string;
  accessToken: string;
  event: MetaCapiEventPayload;
  graphVersion?: string;
  testEventCode?: string;
  fetchImpl?: typeof fetch;
  /** Ishchining vaqti siqilganda qisqaroq. Meta takrorni `event_id` bo'yicha o'zi ajratadi. */
  timeoutMs?: number;
}

export interface SendMetaCapiResult {
  eventsReceived: number;
  fbtraceId: string | null;
}

export async function sendMetaCapiEvent(
  params: SendMetaCapiParams,
): Promise<SendMetaCapiResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const version = params.graphVersion?.trim() || getMetaGraphVersion();
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(params.pixelId)}/events`;

  const body: Record<string, unknown> = {
    data: [params.event],
    access_token: params.accessToken,
  };
  const testCode = params.testEventCode?.trim();
  if (testCode) {
    body.test_event_code = testCode;
  }

  const timeoutMs = params.timeoutMs ?? META_CAPI_TIMEOUT_MS;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    throw new MetaCapiApiError(
      "transient",
      isTimeout ? 504 : 502,
      isTimeout ? `Meta CAPI timeout (${timeoutMs / 1000} s)` : "Meta CAPI tarmoq xatosi",
    );
  }

  const json = (await response.json().catch(() => null)) as {
    events_received?: number;
    fbtrace_id?: string;
    error?: {
      message?: string;
      code?: number;
      fbtrace_id?: string;
    };
  } | null;

  if (!response.ok) {
    const code = json?.error?.code;
    const fbtraceId = json?.error?.fbtrace_id;
    const safeDesc =
      code === 190
        ? "Meta CAPI token yaroqsiz (code 190)"
        : (json?.error?.message ?? `Meta Graph HTTP ${response.status}`).replaceAll(
            params.accessToken,
            "[REDACTED]",
          );

    if (response.status >= 500) {
      throw new MetaCapiApiError("transient", response.status, safeDesc, {
        errorCode: code,
        fbtraceId,
      });
    }
    throw new MetaCapiApiError("client", response.status, safeDesc, {
      errorCode: code,
      fbtraceId,
    });
  }

  return {
    eventsReceived: Number(json?.events_received ?? 1),
    fbtraceId: json?.fbtrace_id ?? null,
  };
}
