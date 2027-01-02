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
import { recordLeadGuard, type LeadGuardCode } from "@/lib/orders/lead-guard";
import { normalize as normalizePhone } from "@/lib/phone";
import {
  checkRateLimit,
  extractValidClientIp,
  hitPostgresRateLimit,
  orderIpRateLimitKey,
  orderPhoneRateLimitKey,
  orderUnverifiedFunnelRateLimitKey,
  orderUnverifiedIpRateLimitKey,
} from "@/lib/rate-limit";
import { MAX_FBCLID_LENGTH } from "@/lib/tracking/attribution";
import { verifyTurnstileToken } from "@/lib/turnstile";

// Mobil operatorda ko'p xaridor bitta IP'dan chiqadi, shuning uchun tekshiruvdan o'tganlarga keng.
const ORDER_IP_LIMIT = 30;
// Turnstile tokenisiz (yoki yaroqsiz token bilan) qabul qilinadigan lidlar chegarasi.
const ORDER_UNVERIFIED_IP_LIMIT = 5;
const ORDER_UNVERIFIED_FUNNEL_LIMIT = 30;
const ORDER_UNVERIFIED_FUNNEL_WINDOW_SEC = 3600;
const ORDER_IP_WINDOW_SEC = 60;
const ORDER_PHONE_LIMIT = 3;
const ORDER_PHONE_WINDOW_SEC = 3600;
// Tugallanmagan buyurtmasiga qaytayotgan xaridor (paket almashtirish, uzilgan javob): yangi lid ochilmaydi.
const ORDER_PHONE_RETURN_LIMIT = 20;
const OPEN_ORDER_WINDOW_MS = 30 * 60 * 1000;

export class RateLimitError extends AppError {
  readonly retryAfterSec: number;

  constructor(message: string, retryAfterSec: number) {
    super("RATE_LIMITED", message);
    this.name = "RateLimitError";
    this.retryAfterSec = retryAfterSec;
  }
}

/**
 * Reklama belgilari buyurtma uchun shart emas: noto'g'ri yoki juda uzun bo'lsa lid rad etilmaydi.
 * Matn kesiladi, Meta click ID esa tashlab yuboriladi (kesilgani yaroqsiz).
 */
const trackingText = (max: number) =>
  z
    .string()
    .transform((v) => v.trim().slice(0, max))
    .optional()
    .catch(undefined);
const clickId = z.string().trim().max(MAX_FBCLID_LENGTH + 50).optional().catch(undefined);

export const createOrderBodySchema = z.object({
  funnelId: z.uuid("Voronka ID noto'g'ri"),
  idempotencyKey: z.string().trim().min(8).max(128),
  offerId: z.uuid("Paketni tanlang"),
  name: z
    .string()
    .trim()
    .min(2, t("landing.nameError"))
    .transform((v) => v.slice(0, 120)),
  phone: z.string().trim().min(1, t("errors.phone.empty")).max(40),
  utm: z
    .object({
      source: trackingText(256),
      medium: trackingText(256),
      campaign: trackingText(256),
      content: trackingText(256),
      term: trackingText(256),
    })
    .optional()
    .catch(undefined),
  fb: z
    .object({
      campaignId: trackingText(256),
      adsetId: trackingText(256),
      adId: trackingText(256),
      fbclid: clickId,
      fbc: clickId,
      fbp: clickId,
    })
    .optional()
    .catch(undefined),
  landingUrl: trackingText(2048),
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

/**
 * Arzon oldindan tekshiruv: ochiq buyurtmasi yo'q raqam bazadagi raqamlash va qaytish limitini sarflamaydi.
 * Yakuniy qaror emas: orada holat o'zgarishi mumkin, yangi lid ochilmasligini `return_lead_order` kafolatlaydi.
 */
async function hasOpenOrder(funnelId: string, phone: string): Promise<boolean> {
  const db = adminDb();
  const { data: funnel } = await db
    .from("funnels")
    .select("workspace_id")
    .eq("id", funnelId)
    .maybeSingle();
  if (!funnel) return false;
  const { data } = await db
    .from("orders")
    .select("id")
    .eq("workspace_id", funnel.workspace_id)
    .eq("funnel_id", funnelId)
    .eq("customer_phone", phone)
    .neq("stage", "placed")
    .gte("created_at", new Date(Date.now() - OPEN_ORDER_WINDOW_MS).toISOString())
    .limit(1);
  return Boolean(data?.length);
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
 * Turnstile → rate limit (IP 30/daq, tekshiruvsiz 5/daq; telefon 3/soat) → Zod → telefon
 * normalizatsiya → funnel tekshiruvi (tekshiruvsiz lid: voronkada 30/soat) → create_lead_order RPC (bitta tranzaksiyada dublikat/idempotency/outbox).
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
  // Facebook ichki brauzeri yoki reklama bloklagich Turnstile'ni ishlatmasligi mumkin.
  // Bunday xaridor yo'qotilmaydi: lid qattiqroq chegara bilan qabul qilinadi va jurnalga yoziladi.
  let unverified: LeadGuardCode | null = null;
  try {
    await verifyTurnstileToken(rawTurnstileToken, clientIp);
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== "TURNSTILE_FAILED") throw err;
    unverified = rawTurnstileToken?.trim()
      ? "accepted:verify_failed"
      : "accepted:no_token";
  }

  const useFixture =
    isE2EFixturesEnabled() &&
    (rawObj?.funnelId === E2E_FIXTURE_FUNNEL_ID ||
      rawObj?.funnelId === E2E_FIXTURE_ATMOS_FUNNEL_ID ||
      rawObj?.funnelId === E2E_FIXTURE_USD_FUNNEL_ID ||
      rawObj?.funnelId === E2E_FIXTURE_TURNSTILE_FUNNEL_ID);

  // 2. IP rate limit — IP aniqlanmasa (null) o'tkazib yuboriladi, umumiy unknown bucket ishlatilmaydi
  if (clientIp !== null) {
    const ipKey = unverified
      ? orderUnverifiedIpRateLimitKey(clientIp)
      : orderIpRateLimitKey(clientIp);
    const ipAllowed = useFixture
      ? checkRateLimit(ipKey, 100, ORDER_IP_WINDOW_SEC * 1000).allowed
      : await hitPostgresRateLimit(
          ipKey,
          ORDER_IP_WINDOW_SEC,
          unverified ? ORDER_UNVERIFIED_IP_LIMIT : ORDER_IP_LIMIT,
        );

    if (!ipAllowed) {
      await recordLeadGuard(
        unverified ? "rejected:unverified_ip_limit" : "rejected:ip_limit",
        { funnelId: rawObj?.funnelId },
      );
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

  const returning =
    !phoneAllowed &&
    !useFixture &&
    (await hasOpenOrder(parsed.funnelId, normalizedPhone)) &&
    (await hitPostgresRateLimit(
      `${phoneKey}:return`,
      ORDER_PHONE_WINDOW_SEC,
      ORDER_PHONE_RETURN_LIMIT,
    ));

  if (!phoneAllowed && !returning) {
    await recordLeadGuard("rejected:phone_limit", { funnelId: parsed.funnelId });
    throw new RateLimitError(t("errors.phoneLimited"), ORDER_PHONE_WINDOW_SEC);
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
    await recordLeadGuard("rejected:internal", { funnelId: parsed.funnelId });
    throw new AppError("INTERNAL", t("errors.generic"), funnelError.message);
  }

  if (!funnel) {
    await recordLeadGuard("rejected:funnel_inactive", {
      funnelId: parsed.funnelId,
    });
    throw new AppError("FUNNEL_INACTIVE", t("errors.notFound"));
  }

  // Tekshiruvsiz lidlar soni bitta voronkada cheklanadi (tarqoq bot hujumiga qarshi)
  if (
    unverified &&
    !(await hitPostgresRateLimit(
      orderUnverifiedFunnelRateLimitKey(funnel.id),
      ORDER_UNVERIFIED_FUNNEL_WINDOW_SEC,
      ORDER_UNVERIFIED_FUNNEL_LIMIT,
    ))
  ) {
    await recordLeadGuard("rejected:unverified_funnel_limit", {
      funnelId: funnel.id,
      workspaceId: funnel.workspace_id,
    });
    throw new AppError("TURNSTILE_FAILED", t("errors.turnstile"));
  }

  // 7. 32 bayt base64url public_token yaratish
  const publicToken = randomBytes(32).toString("base64url");

  // 8. create_lead_order RPC (narx va product_id bazadan olinadi)
  //    Limitdan oshgan xaridorga return_lead_order: faqat bor buyurtma, yangisi ochilsa bekor bo'ladi
  const { data: rpcData, error: rpcError } = await db.rpc(
    returning ? "return_lead_order" : "create_lead_order",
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

  if (rpcError?.message.includes("PHONE_LIMIT")) {
    await recordLeadGuard("rejected:phone_limit", {
      funnelId: funnel.id,
      workspaceId: funnel.workspace_id,
    });
    throw new RateLimitError(t("errors.phoneLimited"), ORDER_PHONE_WINDOW_SEC);
  }
  if (rpcError) {
    await recordLeadGuard(
      rpcError.message.includes("FUNNEL_INACTIVE")
        ? "rejected:funnel_inactive"
        : rpcError.message.includes("OFFER_NOT_FOUND")
          ? "rejected:offer_not_found"
          : rpcError.message.includes("SUBSCRIPTION_INACTIVE")
            ? "rejected:subscription_inactive"
            : "rejected:internal",
      { funnelId: funnel.id, workspaceId: funnel.workspace_id },
    );
    if (rpcError.message.includes("FUNNEL_INACTIVE")) {
      throw new AppError("FUNNEL_INACTIVE", t("errors.notFound"));
    }
    if (rpcError.message.includes("OFFER_NOT_FOUND")) {
      throw new AppError("INVALID_OFFER", t("errors.invalidOffer"));
    }
    if (rpcError.message.includes("SUBSCRIPTION_INACTIVE")) {
      throw new AppError("SUBSCRIPTION_INACTIVE", t("errors.salesPaused"));
    }
    throw new AppError("INTERNAL", t("errors.generic"), rpcError.message);
  }

  const row = (
    Array.isArray(rpcData) ? rpcData[0] : rpcData
  ) as CreateLeadOrderRpcRow | null;

  if (!row?.order_id || !row?.public_token) {
    throw new AppError("INTERNAL", t("errors.generic"));
  }

  // Takroriy so'rov (is_new = false) ikkinchi marta sanalmaydi
  if (unverified && row.is_new) {
    await recordLeadGuard(unverified, {
      funnelId: funnel.id,
      workspaceId: funnel.workspace_id,
      orderId: row.order_id,
    });
  }

  return {
    orderToken: row.public_token,
    orderNumber: Number(row.number),
    eventId: `${row.order_id}:Lead`,
  };
}
