import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import type { GapiVaultSecret } from "@/lib/agent/service";
import { verifyBearerSecret } from "@/lib/ops/bearer";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";
import { readJsonSecret } from "@/lib/secrets/vault";
import {
  limitLogHeaders,
  readWebhookBody,
  type WebhookBody,
} from "@/lib/webhooks/body";

const GAPI_WEBHOOK_MAX_BODY_BYTES = 16 * 1024;
const SECRET_HEADER_KEYS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
]);
const uuidSchema = z.string().uuid();

const gapiSaveResultSchema = z
  .object({
    name: z.literal("save_result"),
    room: z.string().max(200).optional(),
    call: z.string().max(200).optional(),
    arguments: z.object({
      decision: z.enum(["confirmed", "refused", "callback", "do_not_call"]),
      address: z.string().max(500).optional(),
      callback_time: z.string().max(500).optional(),
      note: z.string().max(500).optional(),
    }),
  })
  .refine(
    (data) =>
      Boolean(data.room?.trim()) || Boolean(data.call?.trim()),
    { message: "room or call required" },
  );

function sanitizeHeaders(headers: Headers): Record<string, string> {
  const safe: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (SECRET_HEADER_KEYS.has(lower)) return;
    safe[lower] = value;
  });
  return safe;
}

/**
 * AGENTS.md 8-qoidasidan ongli istisno: erase_customer_data webhook_logs ni tozalamaydi,
 * shuning uchun address, note va callback_time o'rniga faqat uzunligi yoziladi;
 * notanish argumentlar mutlaqo yozilmaydi (401 da ham!).
 */
export function sanitizeGapiWebhookBody(body: WebhookBody): Record<string, unknown> {
  if (
    body.kind !== "json" ||
    typeof body.value !== "object" ||
    body.value === null ||
    Array.isArray(body.value)
  ) {
    return {
      kind: body.kind,
      bytes: body.bytes,
    };
  }

  const obj = body.value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof obj.name === "string") {
    out.name = obj.name.slice(0, 64);
  }
  if (typeof obj.room === "string") {
    out.room = obj.room.slice(0, 200);
  }
  if (typeof obj.call === "string") {
    out.call = obj.call.slice(0, 200);
  }

  if (
    obj.arguments &&
    typeof obj.arguments === "object" &&
    !Array.isArray(obj.arguments)
  ) {
    const args = obj.arguments as Record<string, unknown>;
    const safeArgs: Record<string, unknown> = {};
    if (typeof args.decision === "string") {
      safeArgs.decision = args.decision.slice(0, 64);
    }
    if (typeof args.address === "string") {
      safeArgs.address_len = args.address.length;
    }
    if (typeof args.note === "string") {
      safeArgs.note_len = args.note.length;
    }
    if (typeof args.callback_time === "string") {
      safeArgs.callback_time_len = args.callback_time.length;
    }
    out.arguments = safeArgs;
  }

  return out;
}

async function finalizeWebhookLog(
  db: ReturnType<typeof adminDb>,
  logId: number,
  patch: {
    workspace_id?: string | null;
    signature_ok?: boolean;
    response?: unknown;
    error?: string | null;
  },
): Promise<void> {
  try {
    await db
      .from("webhook_logs")
      .update({
        ...(patch.workspace_id !== undefined
          ? { workspace_id: patch.workspace_id }
          : {}),
        ...(patch.signature_ok !== undefined
          ? { signature_ok: patch.signature_ok }
          : {}),
        ...(patch.response !== undefined ? { response: patch.response } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
      })
      .eq("id", logId);
  } catch {
    // Log yangilash xatosi javobni buzmasin
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ integrationId: string }> },
): Promise<Response> {
  const { integrationId } = await context.params;
  const safeHeaders = limitLogHeaders(sanitizeHeaders(request.headers));
  const body = await readWebhookBody(request, GAPI_WEBHOOK_MAX_BODY_BYTES);
  const sanitizedBody = sanitizeGapiWebhookBody(body);

  let db: ReturnType<typeof adminDb>;
  try {
    db = adminDb();
  } catch {
    return Response.json({ error: "internal_error" }, { status: 500 });
  }

  // Har qanday natijada (jumladan 401 da ham) tozalangan yozuv webhook_logs ga tushadi
  let logId: number | null = null;
  try {
    const { data: logRow, error: logErr } = await db
      .from("webhook_logs")
      .insert({
        provider: "gapi",
        workspace_id: null,
        headers: safeHeaders,
        body: sanitizedBody,
        signature_ok: false,
      })
      .select("id")
      .single();

    if (logErr || logRow?.id == null) {
      return Response.json({ error: "log_error" }, { status: 500 });
    }
    logId = Number(logRow.id);
  } catch {
    return Response.json({ error: "log_error" }, { status: 500 });
  }

  if (!uuidSchema.safeParse(integrationId).success) {
    await finalizeWebhookLog(db, logId, {
      error: "invalid_uuid",
      response: { status: 404 },
    });
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  try {
    const { data: intRow, error: intErr } = await db
      .from("integrations")
      .select("id, workspace_id, status, secret_id")
      .eq("id", integrationId)
      .eq("provider", "gapi")
      .maybeSingle();

    if (intErr) {
      await finalizeWebhookLog(db, logId, { error: "db_error" });
      return Response.json({ error: "internal_error" }, { status: 500 });
    }

    if (!intRow || intRow.status === "disabled" || !intRow.secret_id) {
      await finalizeWebhookLog(db, logId, {
        error: "not_found_or_disabled",
        response: { status: 404 },
      });
      return Response.json({ error: "not_found" }, { status: 404 });
    }

    const workspaceId = String(intRow.workspace_id);

    let functionSecret: string | undefined;
    try {
      const secretObj = await readJsonSecret<GapiVaultSecret>(
        String(intRow.secret_id),
      );
      functionSecret = secretObj?.function_secret?.trim() || undefined;
    } catch {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        error: "vault_error",
      });
      return Response.json({ error: "internal_error" }, { status: 500 });
    }

    if (!functionSecret) {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        error: "missing_secret",
        response: { status: 404 },
      });
      return Response.json({ error: "not_found" }, { status: 404 });
    }

    if (!verifyBearerSecret(request, functionSecret)) {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        signature_ok: false,
        error: "invalid_authorization",
        response: { status: 401 },
      });
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }

    if (body.kind === "too_large") {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        signature_ok: true,
        error: "too_large",
        response: { status: 413 },
      });
      return Response.json({ error: "too_large" }, { status: 413 });
    }

    const parsed =
      body.kind === "json"
        ? gapiSaveResultSchema.safeParse(body.value)
        : { success: false as const };

    if (!parsed.success) {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        signature_ok: true,
        error: "invalid_arguments",
        response: { error: "invalid_arguments" },
      });
      return Response.json({ error: "invalid_arguments" }, { status: 200 });
    }

    const { room, call, arguments: args } = parsed.data;
    const { data: rpcData, error: rpcErr } = await db.rpc("save_agent_result", {
      p_workspace_id: workspaceId,
      p_room: room?.trim() || null,
      p_gapi_call_id: call?.trim() || null,
      p_decision: args.decision,
      p_heard_address: args.address?.trim() || null,
      p_callback_text: args.callback_time?.trim() || null,
      p_heard_note: args.note?.trim() || null,
    });

    if (rpcErr) {
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        signature_ok: true,
        error: "rpc_error",
      });
      return Response.json({ error: "internal_error" }, { status: 500 });
    }

    const resObj =
      rpcData && typeof rpcData === "object" && !Array.isArray(rpcData)
        ? (rpcData as Record<string, unknown>)
        : {};

    if (resObj.saved !== true) {
      const code =
        typeof resObj.error === "string" ? resObj.error : "call_not_found";
      await finalizeWebhookLog(db, logId, {
        workspace_id: workspaceId,
        signature_ok: true,
        response: { error: code },
      });
      return Response.json({ error: code }, { status: 200 });
    }

    const orderId =
      typeof resObj.order_id === "string" && resObj.order_id.trim()
        ? resObj.order_id.trim()
        : null;
    if (orderId) {
      scheduleAfter(() => runOrderOutboxFastPath(orderId));
    }

    await finalizeWebhookLog(db, logId, {
      workspace_id: workspaceId,
      signature_ok: true,
      response: { saved: true },
    });
    return Response.json({ saved: true }, { status: 200 });
  } catch {
    if (logId != null) {
      await finalizeWebhookLog(db, logId, { error: "internal_error" });
    }
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
}
