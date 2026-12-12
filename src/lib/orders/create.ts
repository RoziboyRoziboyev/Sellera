import { randomBytes } from "node:crypto";
import { z, ZodError } from "zod";
import { adminDb } from "@/lib/db/admin";
import { AppError } from "@/lib/errors";
import {
  createE2EFixtureLeadOrder,
  E2E_FIXTURE_ATMOS_FUNNEL_ID,
  E2E_FIXTURE_FUNNEL_ID,
  E2E_FIXTURE_TURNSTILE_FUNNEL_ID,
  E2E_FIXTURE_USD_FUNNEL_ID,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import { t } from "@/lib/i18n";
import { normalize as normalizePhone } from "@/lib/phone";
import {
  checkRateLimit,
  extractValidClientIp,
  hitPostgresRateLimit,
  orderIpRateLimitKey,
  orderPhoneRateLimitKey,
} from "@/lib/rate-limit";
import { verifyTurnstileToken } from "@/lib/turnstile";

const ORDER_IP_LIMIT = 5;
const ORDER_IP_WINDOW_SEC = 60;
const ORDER_PHONE_LIMIT = 3;
const ORDER_PHONE_WINDOW_SEC = 3600;

export class RateLimitError extends AppError {
  readonly retryAfterSec: number;

  constructor(message: string, retryAfterSec: number) {
    super("RATE_LIMITED", message);
    this.name = "RateLimitError";
    this.retryAfterSec = retryAfterSec;
  }
}

export const createOrderBodySchema = z.object({
  funnelId: z.uuid("Voronka ID noto'g'ri"),
  idempotencyKey: z.string().trim().min(8).max(128),
  offerId: z.uuid("Paketni tanlang"),
  name: z.string().trim().min(2, t("landing.nameError")).max(120),
  phone: z.string().trim().min(1, t("errors.phone.empty")).max(40),
  utm: z
    .object({
      source: z.string().trim().max(256).optional(),
      medium: z.string().trim().max(256).optional(),
      campaign: z.string().trim().max(256).optional(),
      content: z.string().trim().max(256).optional(),
      term: z.string().trim().max(256).optional(),
    })
    .optional(),
  fb: z
    .object({
      campaignId: z.string().trim().max(256).optional(),
      adsetId: z.string().trim().max(256).optional(),
      adId: z.string().trim().max(256).optional(),
      fbclid: z.string().trim().max(256).optional(),
      fbc: z.string().trim().max(256).optional(),
      fbp: z.string().trim().max(256).optional(),
    })
    .optional(),
  landingUrl: z.string().trim().max(2048).optional(),
  turnstileToken: z.string().trim().max(2048).optional(),
});

export type CreateOrderBody = z.infer<typeof createOrderBodySchema>;

export interface CreateLeadOrderResult {
  orderToken: string;
  orderNumber: number;
  eventId: string;
}

interface CreateLeadOrderRpcRow {
  order_id: string;
  public_token: string;
  number: number | string;
  is_new: boolean;
}

function emptyToNull(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export async function parseOrderRequestJson(
  request: Request,
): Promise<unknown> {
  const rawText = await request.text();
  if (!rawText.trim()) {
    throw new AppError("VALIDATION", "So'rov tanasi bo'sh");
  }
  try {
    return JSON.parse(rawText);
  } catch {
    throw new AppError("VALIDATION", "Noto'g'ri JSON format");
  }
}

/**
 * docs/MVP.md 6-bo'lim "POST /api/v1/orders":
 * Turnstile → rate limit (IP 5/daq, telefon 3/soat) → Zod → telefon normalizatsiya →
 * funnel tekshiruvi → create_lead_order RPC (bitta tranzaksiyada dublikat/idempotency/outbox).
 */
export async function createLeadOrder(
  request: Request,
): Promise<CreateLeadOrderResult> {
  const rawBody = await parseOrderRequestJson(request);
  const rawObj =
    rawBody && typeof rawBody === "object"
      ? (rawBody as Record<string, unknown>)
      : null;

  const clientIp = extractValidClientIp(request);
  const userAgent = request.headers.get("user-agent")?.trim() || null;

  // 1. Turnstile
  const rawTurnstileToken =
    typeof rawObj?.turnstileToken === "string"
      ? rawObj.turnstileToken
      : undefined;
  await verifyTurnstileToken(rawTurnstileToken, clientIp);

  const useFixture =
    isE2EFixturesEnabled() &&
    (rawObj?.funnelId === E2E_FIXTURE_FUNNEL_ID ||
      rawObj?.funnelId === E2E_FIXTURE_ATMOS_FUNNEL_ID ||
      rawObj?.funnelId === E2E_FIXTURE_USD_FUNNEL_ID ||
      rawObj?.funnelId === E2E_FIXTURE_TURNSTILE_FUNNEL_ID);

  // 2. IP rate limit (5/daq) — IP aniqlanmasa (null) o'tkazib yuboriladi, umumiy unknown bucket ishlatilmaydi
  if (clientIp !== null) {
    const ipKey = orderIpRateLimitKey(clientIp);
    const ipAllowed = useFixture
      ? checkRateLimit(ipKey, 100, ORDER_IP_WINDOW_SEC * 1000).allowed
      : await hitPostgresRateLimit(ipKey, ORDER_IP_WINDOW_SEC, ORDER_IP_LIMIT);

    if (!ipAllowed) {
      throw new RateLimitError(t("errors.rateLimited"), ORDER_IP_WINDOW_SEC);
    }
  }

  // 3. Zod validatsiya
  let parsed: CreateOrderBody;
  try {
    parsed = createOrderBodySchema.parse(rawBody);
  } catch (err) {
    if (err instanceof ZodError) {
      const firstIssue = err.issues[0];
      throw new AppError(
        "VALIDATION",
        firstIssue?.message ?? "Kiritilgan ma'lumotlar noto'g'ri",
      );
    }
    throw err;
  }

  // 4. Telefon normalizatsiya (src/lib/phone.ts)
  const phoneResult = normalizePhone(parsed.phone);
  if (!phoneResult.ok) {
    const errorKey =
      phoneResult.error === "empty"
        ? "errors.phone.empty"
        : phoneResult.error === "prefix"
          ? "errors.phone.prefix"
          : "errors.phone.format";
    throw new AppError("INVALID_PHONE", t(errorKey));
  }
  const normalizedPhone = phoneResult.phone;

  // 5. Telefon rate limit (3/soat)
  const phoneKey = orderPhoneRateLimitKey(normalizedPhone);
  const phoneAllowed = useFixture
    ? checkRateLimit(phoneKey, ORDER_PHONE_LIMIT, ORDER_PHONE_WINDOW_SEC * 1000)
        .allowed
    : await hitPostgresRateLimit(
        phoneKey,
        ORDER_PHONE_WINDOW_SEC,
        ORDER_PHONE_LIMIT,
      );

  if (!phoneAllowed) {
    throw new RateLimitError(t("errors.rateLimited"), ORDER_PHONE_WINDOW_SEC);
  }

  // E2E fixture rejimi (production'da hech qachon ishlamaydi)
  if (useFixture) {
    return createE2EFixtureLeadOrder({
      funnelId: parsed.funnelId,
      offerId: parsed.offerId,
      idempotencyKey: parsed.idempotencyKey,
      name: parsed.name,
      phone: normalizedPhone,
    });
  }

  // 6. Faol voronkani tekshirish (workspace_id ni serverdan olish)
  const db = adminDb();
  const { data: funnel, error: funnelError } = await db
    .from("funnels")
    .select("id, workspace_id")
    .eq("id", parsed.funnelId)
    .eq("status", "active")
    .maybeSingle();

  if (funnelError) {
    throw new AppError("INTERNAL", t("errors.generic"), funnelError.message);
  }

  if (!funnel) {
    throw new AppError("FUNNEL_INACTIVE", t("errors.notFound"));
  }

  // 7. 32 bayt base64url public_token yaratish
  const publicToken = randomBytes(32).toString("base64url");

  // 8. create_lead_order RPC (narx va product_id bazadan olinadi)
  const { data: rpcData, error: rpcError } = await db.rpc(
    "create_lead_order",
    {
      p_workspace_id: funnel.workspace_id,
      p_funnel_id: funnel.id,
      p_offer_id: parsed.offerId,
      p_idempotency_key: parsed.idempotencyKey,
      p_public_token: publicToken,
      p_customer_name: parsed.name,
      p_customer_phone: normalizedPhone,
      p_utm_source: emptyToNull(parsed.utm?.source),
      p_utm_medium: emptyToNull(parsed.utm?.medium),
      p_utm_campaign: emptyToNull(parsed.utm?.campaign),
      p_utm_content: emptyToNull(parsed.utm?.content),
      p_utm_term: emptyToNull(parsed.utm?.term),
      p_fb_campaign_id: emptyToNull(parsed.fb?.campaignId),
      p_fb_adset_id: emptyToNull(parsed.fb?.adsetId),
      p_fb_ad_id: emptyToNull(parsed.fb?.adId),
      p_fbclid: emptyToNull(parsed.fb?.fbclid),
      p_fbc: emptyToNull(parsed.fb?.fbc),
      p_fbp: emptyToNull(parsed.fb?.fbp),
      p_client_ip: clientIp,
      p_user_agent: userAgent ? userAgent.slice(0, 512) : null,
      p_landing_url: emptyToNull(parsed.landingUrl),
    },
  );

  if (rpcError) {
    if (rpcError.message.includes("FUNNEL_INACTIVE")) {
      throw new AppError("FUNNEL_INACTIVE", t("errors.notFound"));
    }
    if (rpcError.message.includes("OFFER_NOT_FOUND")) {
      throw new AppError("INVALID_OFFER", t("errors.invalidOffer"));
    }
    throw new AppError("INTERNAL", t("errors.generic"), rpcError.message);
  }

  const row = (
    Array.isArray(rpcData) ? rpcData[0] : rpcData
  ) as CreateLeadOrderRpcRow | null;

  if (!row?.order_id || !row?.public_token) {
    throw new AppError("INTERNAL", t("errors.generic"));
  }

  return {
    orderToken: row.public_token,
    orderNumber: Number(row.number),
    eventId: `${row.order_id}:Lead`,
  };
}
