import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { adminDb } from "@/lib/db/admin";
import { LEAD_FORM_PROVIDER, leadTokenMatches } from "@/lib/leads/form-source";
import { leadLogShape, parseFormLead } from "@/lib/leads/payload";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";
import { hitPostgresRateLimit } from "@/lib/rate-limit";
import { limitLogHeaders, readWebhookBody, type WebhookBody } from "@/lib/webhooks/body";

const MAX_BODY_BYTES = 32 * 1024;
const LEADS_PER_HOUR = 1000;
const LOGGED_HEADERS = ["content-type", "user-agent", "content-length"];

function bodyValue(request: Request, body: WebhookBody): unknown {
  if (body.kind === "json") return body.value;
  const type = request.headers.get("content-type") ?? "";
  if (body.kind === "invalid" && type.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(body.text));
  }
  return undefined;
}

/**
 * Forma lidini qabul qiladi. Maxfiy kalit manzilning o'zida: ko'p xizmat sarlavha qo'sha olmaydi.
 * Kalit xato bo'lsa hech narsa o'zgarmaydi. Kalit va manzil jurnalga yozilmaydi.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ integrationId: string; token: string }> },
): Promise<Response> {
  const { integrationId, token } = await context.params;
  const body = await readWebhookBody(request, MAX_BODY_BYTES);
  const value = bodyValue(request, body);

  try {
    const db = adminDb();
    const headers: Record<string, string> = {};
    for (const key of LOGGED_HEADERS) {
      const v = request.headers.get(key);
      if (v) headers[key] = v;
    }
    const { data: log, error: logErr } = await db
      .from("webhook_logs")
      .insert({
        provider: LEAD_FORM_PROVIDER,
        workspace_id: null,
        headers: limitLogHeaders(headers),
        body: { kind: body.kind, bytes: body.bytes },
        signature_ok: false,
      })
      .select("id")
      .single();
    if (logErr || !log) return Response.json({ ok: false }, { status: 500 });

    const finish = async (
      status: number,
      response: Record<string, unknown>,
      patch: Record<string, unknown> = {},
    ) => {
      await db
        .from("webhook_logs")
        .update({ response: { status, ...response }, ...patch })
        .eq("id", log.id);
      return Response.json({ ok: status === 200, ...response }, { status });
    };

    const { data: source, error: sourceErr } = z.uuid().safeParse(integrationId).success
      ? await db
          .from("integrations")
          .select("workspace_id, status, config")
          .eq("id", integrationId)
          .eq("provider", LEAD_FORM_PROVIDER)
          .maybeSingle()
      : { data: null, error: null };
    if (sourceErr) return await finish(500, {}, { error: "db_error" });

    const config = (source?.config ?? {}) as Record<string, unknown>;
    if (
      !source ||
      source.status !== "connected" ||
      !leadTokenMatches(token, config.token_hash) ||
      typeof config.funnel_id !== "string"
    ) {
      return await finish(404, {}, { error: "not_found" });
    }

    const workspaceId = String(source.workspace_id);
    const known = {
      workspace_id: workspaceId,
      signature_ok: true,
      body: { kind: body.kind, bytes: body.bytes, shape: leadLogShape(value ?? null) },
    };
    if (body.kind === "too_large") return await finish(413, {}, { ...known, error: "too_large" });
    if (value === undefined) return await finish(400, {}, { ...known, error: "invalid_body" });

    if (!(await hitPostgresRateLimit(`form_lead:${integrationId}`, 3600, LEADS_PER_HOUR))) {
      return await finish(429, {}, { ...known, error: "rate_limited" });
    }

    const lead = parseFormLead(value, body.text);
    if (!lead) {
      return await finish(
        422,
        { error: "phone_or_name_not_found" },
        { ...known, error: "fields_not_found" },
      );
    }

    const { data, error } = await db.rpc("ingest_form_lead", {
      p_workspace_id: workspaceId,
      p_funnel_id: config.funnel_id,
      p_external_id: lead.externalId,
      p_public_token: randomBytes(32).toString("base64url"),
      p_name: lead.name,
      p_phone: lead.phone,
      p_raw_phone: lead.rawPhone,
      p_is_test: lead.isTest,
      p_utm_source: "forma",
      p_campaign_name: lead.campaignName,
      p_ad_name: lead.adName,
      p_fb_campaign_id: lead.campaignId,
      p_fb_adset_id: lead.adsetId,
      p_fb_ad_id: lead.adId,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) {
      console.error("[form-lead] ingest xatosi:", sanitizeAdminError(error?.message ?? "bo'sh"));
      return await finish(500, {}, { ...known, error: "ingest_error" });
    }

    if (row.status === "created" && !row.repeated && row.order_id) {
      const orderId = String(row.order_id);
      scheduleAfter(() => runOrderOutboxFastPath(orderId));
    }
    return await finish(
      200,
      { result: row.status, ...(row.repeated ? { repeated: true } : {}) },
      { ...known, error: row.error_code ?? null },
    );
  } catch (err) {
    console.error(
      "[form-lead] ichki xato:",
      sanitizeAdminError(err instanceof Error ? err.message : String(err)),
    );
    return Response.json({ ok: false }, { status: 500 });
  }
}
