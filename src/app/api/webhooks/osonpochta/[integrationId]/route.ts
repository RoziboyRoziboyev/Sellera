import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import {
  isOsonPochtaTestWebhook,
  verifyOsonPochtaSignature,
  type OsonPochtaVaultSecret,
} from "@/lib/integrations/oson-pochta-service";
import { readJsonSecret } from "@/lib/secrets/vault";
import {
  UNTRUSTED_LOG_BODY_BYTES,
  limitLogHeaders,
  readWebhookBody,
  webhookLogBody,
} from "@/lib/webhooks/body";

const POCHTA_WEBHOOK_MAX_BODY_BYTES = 16 * 1024;
const SECRET_HEADER_KEYS = new Set([
  "x-oson-signature",
  "authorization",
  "cookie",
]);
const uuidSchema = z.string().uuid();

function sanitizeHeaders(headers: Headers): Record<string, string> {
  const safe: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (SECRET_HEADER_KEYS.has(lower)) return;
    safe[lower] = value;
  });
  return safe;
}

async function finalizeWebhookLog(
  db: ReturnType<typeof adminDb>,
  logId: number,
  patch: {
    workspace_id?: string | null;
    signature_ok?: boolean;
    body?: unknown;
    response?: unknown;
    error?: string | null;
  },
): Promise<boolean> {
  try {
    const { error } = await db
      .from("webhook_logs")
      .update({
        ...(patch.workspace_id !== undefined
          ? { workspace_id: patch.workspace_id }
          : {}),
        ...(patch.signature_ok !== undefined
          ? { signature_ok: patch.signature_ok }
          : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(patch.response !== undefined ? { response: patch.response } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
      })
      .eq("id", logId);
    if (error) return false;
    return true;
  } catch {
    return false;
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ integrationId: string }> },
): Promise<Response> {
  const { integrationId } = await context.params;
  const safeHeaders = sanitizeHeaders(request.headers);
  const body = await readWebhookBody(request, POCHTA_WEBHOOK_MAX_BODY_BYTES);

  let db: ReturnType<typeof adminDb>;
  try {
    db = adminDb();
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }

  // 1) Imzo tekshirilmasdan oldin webhook_logs ga ko'pi bilan 4 KB yozamiz
  let logId: number;
  try {
    const { data: logRow, error: logErr } = await db
      .from("webhook_logs")
      .insert({
        provider: "oson_pochta",
        workspace_id: null,
        headers: limitLogHeaders(safeHeaders),
        body: webhookLogBody(body, UNTRUSTED_LOG_BODY_BYTES),
        signature_ok: false,
      })
      .select("id")
      .single();

    if (logErr || logRow?.id == null) {
      return Response.json({ ok: false }, { status: 500 });
    }
    logId = Number(logRow.id);
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }

  // 2) UUID bo'lmagan integrationId -> 404 (500 emas)
  if (!uuidSchema.safeParse(integrationId).success) {
    await finalizeWebhookLog(db, logId, {
      error: "invalid_uuid",
      response: { status: 404 },
    });
    return Response.json({ ok: false }, { status: 404 });
  }

  try {
    // 3) Integratsiya topilmasa, disabled yoki webhook_secret yo'q -> 404 (sababi aytilmaydi)
    const { data: intRow, error: intErr } = await db
      .from("integrations")
      .select("id, workspace_id, status, secret_id")
      .eq("id", integrationId)
      .eq("provider", "oson_pochta")
      .maybeSingle();

    if (intErr) {
      await finalizeWebhookLog(db, logId, { error: "db_error" });
      return Response.json({ ok: false }, { status: 500 });
    }

    if (!intRow || intRow.status === "disabled" || !intRow.secret_id) {
      await finalizeWebhookLog(db, logId, {
        error: "not_found_or_disabled",
        response: { status: 404 },
      });
      return Response.json({ ok: false }, { status: 404 });
    }

    const workspaceId = String(intRow.workspace_id);

    let webhookSecret: string | null = null;
    try {
      const secretObj = await readJsonSecret<OsonPochtaVaultSecret>(
        String(intRow.secret_id),
      );
      webhookSecret = secretObj?.webhook_secret?.trim() || null;
    } catch {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        error: "vault_error",
      });
      return Response.json({ ok: false }, { status: 500 });
    }

    if (!webhookSecret) {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        error: "missing_secret",
        response: { status: 404 },
      });
      return Response.json({ ok: false }, { status: 404 });
    }

    // 4) 16 KB dan katta tana -> 413
    if (body.kind === "too_large") {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        error: "too_large",
        response: { status: 413 },
      });
      return Response.json({ ok: false }, { status: 413 });
    }

    // 5) Xom matn bo'yicha HMAC-SHA256 + 300s replay + timing-safe tekshiruv
    const sigOk = verifyOsonPochtaSignature({
      header: request.headers.get("x-oson-signature"),
      rawBody: body.text,
      secret: webhookSecret,
    });
    if (!sigOk) {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        signature_ok: false,
        error: "invalid_signature",
        response: { status: 401 },
      });
      return Response.json({ ok: false }, { status: 401 });
    }

    // 6) Imzo tasdiqlangach 16 KB gacha to'liq tana logga yoziladi
    const updatedLogOk = await finalizeWebhookLog(db, logId, {
      workspace_id: workspaceId,
      signature_ok: true,
      body: webhookLogBody(body, POCHTA_WEBHOOK_MAX_BODY_BYTES),
    });
    if (!updatedLogOk) {
      return Response.json({ ok: false }, { status: 500 });
    }

    // 7) Imzosi to'g'ri, lekin JSON buzuq -> 400
    if (
      body.kind !== "json" ||
      typeof body.value !== "object" ||
      body.value === null ||
      Array.isArray(body.value)
    ) {
      await finalizeWebhookLog(db, logId, {
        error: "invalid_json",
        response: { status: 400 },
      });
      return Response.json({ ok: false }, { status: 400 });
    }

    // 8) Atomik ravishda last_webhook_at ni yangilaymiz (config poygasiga qarshi)
    const { error: patchErr } = await db.rpc("patch_integration_config", {
      p_integration_id: intRow.id,
      p_workspace_id: workspaceId,
      p_patch: { last_webhook_at: new Date().toISOString() },
    });
    if (patchErr) {
      await finalizeWebhookLog(db, logId, { error: "patch_config_error" });
      return Response.json({ ok: false }, { status: 500 });
    }

    const payload = body.value as Record<string, unknown>;
    const isTestEvent = isOsonPochtaTestWebhook(request.headers, payload);

    // Item 9: shipment.status -> tracking, topilmasa data.external_ref bo'yicha shu workspace'da qidirish;
    // evt id 1–100 belgi; SINOV hodisasi faqat is_test=true jo'natmaga aynan mos kelsa pochta.sync yozadi.
    if (payload.type !== "shipment.status") {
      await finalizeWebhookLog(db, logId, {
        response: isTestEvent
          ? { ok: true, test: true }
          : { ok: true, ignored: true },
      });
      return Response.json({ ok: true });
    }

    const evtId = typeof payload.id === "string" ? payload.id.trim() : "";
    if (!evtId || evtId.length > 100) {
      await finalizeWebhookLog(db, logId, {
        response: isTestEvent
          ? { ok: true, test: true }
          : { ok: true, ignored: true, reason: "invalid_event_id" },
      });
      return Response.json({ ok: true });
    }

    const dataObj =
      payload.data &&
      typeof payload.data === "object" &&
      !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : null;
    const tracking =
      dataObj && typeof dataObj.tracking === "string"
        ? dataObj.tracking.trim()
        : "";
    const externalRef =
      dataObj && typeof dataObj.external_ref === "string"
        ? dataObj.external_ref.trim()
        : "";

    if (!tracking && !externalRef) {
      await finalizeWebhookLog(db, logId, {
        response: isTestEvent
          ? { ok: true, test: true }
          : { ok: true, ignored: true, reason: "missing_tracking_or_ref" },
      });
      return Response.json({ ok: true });
    }

    let shipRow: { id: string; order_id: string; is_test: boolean } | null = null;
    if (tracking) {
      const { data: byTracking, error: trackErr } = await db
        .from("pochta_shipments")
        .select("id, order_id, is_test")
        .eq("workspace_id", workspaceId)
        .eq("tracking", tracking)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (trackErr) {
        await finalizeWebhookLog(db, logId, { error: "shipment_lookup_error" });
        return Response.json({ ok: false }, { status: 500 });
      }
      if (byTracking) {
        shipRow = {
          id: String(byTracking.id),
          order_id: String(byTracking.order_id),
          is_test: Boolean(byTracking.is_test),
        };
      }
    }

    if (!shipRow && externalRef) {
      const { data: byRef, error: refErr } = await db
        .from("pochta_shipments")
        .select("id, order_id, is_test")
        .eq("workspace_id", workspaceId)
        .eq("external_ref", externalRef)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (refErr) {
        await finalizeWebhookLog(db, logId, { error: "shipment_lookup_error" });
        return Response.json({ ok: false }, { status: 500 });
      }
      if (byRef) {
        shipRow = {
          id: String(byRef.id),
          order_id: String(byRef.order_id),
          is_test: Boolean(byRef.is_test),
        };
      }
    }

    if (!shipRow) {
      await finalizeWebhookLog(db, logId, {
        response: isTestEvent
          ? { ok: true, test: true, ignored: true }
          : { ok: true, ignored: true, reason: "unknown_tracking" },
      });
      return Response.json({ ok: true });
    }

    // Item 9(b): imzosi to'g'ri SINOV hodisasi faqat is_test=true jo'natmaga aynan mos kelsa pochta.sync yozadi
    if (isTestEvent && !shipRow.is_test) {
      await finalizeWebhookLog(db, logId, {
        response: { ok: true, test: true, ignored: true },
      });
      return Response.json({ ok: true });
    }

    const { error: outboxErr } = await db.from("outbox").upsert(
      {
        workspace_id: workspaceId,
        topic: "pochta.sync",
        order_id: shipRow.order_id,
        payload: { shipment_id: shipRow.id, source: "webhook" },
        dedupe_key: `pochta:sync:${integrationId}:${evtId}`,
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    );
    if (outboxErr) {
      await finalizeWebhookLog(db, logId, { error: "outbox_enqueue_error" });
      return Response.json({ ok: false }, { status: 500 });
    }

    await finalizeWebhookLog(db, logId, {
      response: isTestEvent
        ? { ok: true, test: true, enqueued: true }
        : { ok: true, enqueued: true },
    });
    return Response.json({ ok: true });
  } catch {
    await finalizeWebhookLog(db, logId, { error: "internal_error" });
    return Response.json({ ok: false }, { status: 500 });
  }
}
