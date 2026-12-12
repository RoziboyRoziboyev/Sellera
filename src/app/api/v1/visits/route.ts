import { z, ZodError } from "zod";
import { adminDb } from "@/lib/db/admin";
import { AppError, jsonError } from "@/lib/errors";
import {
  E2E_FIXTURE_ATMOS_FUNNEL_ID,
  E2E_FIXTURE_FUNNEL_ID,
  E2E_FIXTURE_TURNSTILE_FUNNEL_ID,
  E2E_FIXTURE_USD_FUNNEL_ID,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import { t } from "@/lib/i18n";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

const VISIT_RATE_LIMIT = 60;
const VISIT_WINDOW_MS = 60_000;

export const visitBodySchema = z.object({
  funnelId: z.uuid(),
  visitorId: z.string().trim().min(1).max(128),
  utm: z
    .object({
      source: z.string().trim().max(256).optional(),
      medium: z.string().trim().max(256).optional(),
      campaign: z.string().trim().max(256).optional(),
      content: z.string().trim().max(256).optional(),
      term: z.string().trim().max(256).optional(),
    })
    .optional(),
  fbAdId: z.string().trim().max(256).optional(),
});

async function parseRequestJson(request: Request): Promise<unknown> {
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
 * POST /api/v1/visits
 * Body: { funnelId, visitorId, utm?: {...}, fbAdId? } -> 204
 * Rate limit: IP bo'yicha 60/daq. navigator.sendBeacon orqali chaqiriladi.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const ip = extractClientIp(request);
    const rate = checkRateLimit(
      `visits:${ip}`,
      VISIT_RATE_LIMIT,
      VISIT_WINDOW_MS,
    );

    if (!rate.allowed) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: "RATE_LIMITED", message: t("errors.rateLimited") },
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "retry-after": String(rate.retryAfterSec),
          },
        },
      );
    }

    const rawBody = await parseRequestJson(request);
    const parsed = visitBodySchema.parse(rawBody);

    if (
      isE2EFixturesEnabled() &&
      (parsed.funnelId === E2E_FIXTURE_FUNNEL_ID ||
        parsed.funnelId === E2E_FIXTURE_ATMOS_FUNNEL_ID ||
        parsed.funnelId === E2E_FIXTURE_USD_FUNNEL_ID ||
        parsed.funnelId === E2E_FIXTURE_TURNSTILE_FUNNEL_ID)
    ) {
      return new Response(null, { status: 204 });
    }

    const db = adminDb();

    const { data: funnel, error: funnelError } = await db
      .from("funnels")
      .select("id, workspace_id")
      .eq("id", parsed.funnelId)
      .eq("status", "active")
      .maybeSingle();

    if (funnelError || !funnel) {
      throw new AppError("FUNNEL_INACTIVE", t("errors.notFound"));
    }

    const { error: insertError } = await db.from("visits").insert({
      workspace_id: funnel.workspace_id,
      funnel_id: funnel.id,
      visitor_id: parsed.visitorId,
      utm_campaign: parsed.utm?.campaign ?? null,
      fb_ad_id: parsed.fbAdId ?? null,
    });

    if (insertError) {
      throw new AppError("INTERNAL", t("errors.generic"));
    }

    return new Response(null, { status: 204 });
  } catch (err) {
    if (err instanceof ZodError) {
      const firstIssue = err.issues[0];
      return jsonError(
        new AppError("VALIDATION", firstIssue?.message ?? "Noto'g'ri so'rov"),
      );
    }
    return jsonError(err);
  }
}
