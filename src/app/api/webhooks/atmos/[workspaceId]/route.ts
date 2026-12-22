import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import {
  assertTransition,
  InvalidTransitionError,
  type OrderStage,
  type PaymentStatus,
} from "@/lib/orders/transitions";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";
import {
  createAtmosProvider,
  isAtmosIpAllowed,
  loadAtmosProviderContext,
} from "@/lib/payments/atmos";
import {
  ATMOS_MAX_BODY_BYTES,
  limitLogHeaders,
  readWebhookBody,
  webhookLogBody,
} from "@/lib/webhooks/body";

const SECRET_HEADER_KEYS = new Set(["authorization", "cookie"]);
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

function extractClientIp(headers: Headers): string | null {
  const fwd = headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  return realIp || null;
}

async function finalizeWebhookLog(
  logId: number | null,
  patch: {
    signature_ok?: boolean;
    response?: unknown;
    error?: string | null;
  },
): Promise<void> {
  if (logId == null) return;
  try {
    const db = adminDb();
    await db
      .from("webhook_logs")
      .update({
        ...(patch.signature_ok !== undefined
          ? { signature_ok: patch.signature_ok }
          : {}),
        ...(patch.response !== undefined ? { response: patch.response } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
      })
      .eq("id", logId);
  } catch (err) {
    console.error(
      "Atmos webhook_logs yangilash xatosi:",
      err instanceof Error ? err.message : "Noma'lum xato",
    );
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> },
): Promise<Response> {
  const { workspaceId } = await context.params;
  const validWorkspaceId = uuidSchema.safeParse(workspaceId).success;
  const safeHeaders = sanitizeHeaders(request.headers);

  const body = await readWebhookBody(request, ATMOS_MAX_BODY_BYTES);

  const db = adminDb();
  let logId: number | null = null;
  try {
    const { data: logRow } = await db
      .from("webhook_logs")
      .insert({
        provider: "atmos",
        workspace_id: validWorkspaceId ? workspaceId : null,
        headers: limitLogHeaders(safeHeaders),
        body: webhookLogBody(body, ATMOS_MAX_BODY_BYTES),
        signature_ok: false,
      })
      .select("id")
      .single();
    if (logRow?.id != null) {
      logId = Number(logRow.id);
    }
  } catch (err) {
    console.error(
      "Atmos webhook_logs yozish xatosi:",
      err instanceof Error ? err.message : "Noma'lum xato",
    );
  }

  if (!validWorkspaceId) {
    const res = { status: 0, message: "Workspace ID noto'g'ri" };
    await finalizeWebhookLog(logId, { response: res, error: res.message });
    return Response.json(res);
  }

  if (body.kind !== "json") {
    const res = {
      status: 0,
      message:
        body.kind === "too_large" ? "So'rov hajmi juda katta" : "JSON yaroqsiz",
    };
    await finalizeWebhookLog(logId, { response: res, error: res.message });
    return Response.json(res);
  }

  try {
    const ctx = await loadAtmosProviderContext(workspaceId);
    if (!ctx) {
      const res = { status: 0, message: "Atmos integratsiyasi topilmadi" };
      await finalizeWebhookLog(logId, { response: res, error: res.message });
      return Response.json(res);
    }

    const clientIp = extractClientIp(request.headers);
    if (!isAtmosIpAllowed(clientIp, ctx.testMode)) {
      const res = { status: 0, message: "Ruxsat etilmagan IP" };
      await finalizeWebhookLog(logId, {
        signature_ok: false,
        response: res,
        error: res.message,
      });
      return Response.json(res);
    }

    const provider = createAtmosProvider();
    const cb = await provider.handleCallback(ctx, body.value);
    if (!cb.ok) {
      const res = { status: 0, message: cb.reason ?? "Imzo noto'g'ri" };
      await finalizeWebhookLog(logId, {
        signature_ok: false,
        response: res,
        error: res.message,
      });
      return Response.json(res);
    }

    const invoiceNum = Number(cb.invoice);
    if (!Number.isSafeInteger(invoiceNum) || invoiceNum <= 0) {
      const res = { status: 0, message: "Invoice raqami noto'g'ri" };
      await finalizeWebhookLog(logId, {
        signature_ok: true,
        response: { ...res, sign_algo: cb.signAlgo },
        error: res.message,
      });
      return Response.json(res);
    }

    const { data: paymentRow, error: payErr } = await db
      .from("payments")
      .select("id, order_id, state")
      .eq("workspace_id", workspaceId)
      .eq("account_no", invoiceNum)
      .maybeSingle();

    if (payErr || !paymentRow) {
      const res = { status: 0, message: "To'lov topilmadi" };
      await finalizeWebhookLog(logId, {
        signature_ok: true,
        response: { ...res, sign_algo: cb.signAlgo },
        error: res.message,
      });
      return Response.json(res);
    }

    // Takroriy bo'lmagan holatlarda RPC dan oldin TS tomonda holat o'tishini tekshiramiz.
    if (paymentRow.state !== "paid") {
      const { data: orderRow } = await db
        .from("orders")
        .select("id, stage, payment_status, total_tiyin, paid_tiyin")
        .eq("workspace_id", workspaceId)
        .eq("id", paymentRow.order_id)
        .maybeSingle();

      if (orderRow) {
        try {
          const nextPaid =
            BigInt(String(orderRow.paid_tiyin ?? 0)) + cb.amountTiyin;
          const nextPayStatus: PaymentStatus =
            nextPaid >= BigInt(String(orderRow.total_tiyin ?? 0))
              ? "paid"
              : "partially_paid";
          assertTransition(
            "payment_status",
            orderRow.payment_status as PaymentStatus,
            nextPayStatus,
          );
          if (orderRow.stage !== "placed") {
            assertTransition("stage", orderRow.stage as OrderStage, "placed");
          }
        } catch (err) {
          if (err instanceof InvalidTransitionError) {
            const res = { status: 0, message: err.message };
            await finalizeWebhookLog(logId, {
              signature_ok: true,
              response: { ...res, sign_algo: cb.signAlgo },
              error: res.message,
            });
            return Response.json(res);
          }
          throw err;
        }
      }
    }

    const { data: rpcRows, error: rpcErr } = await db.rpc(
      "apply_payment_callback",
      {
        p_workspace_id: workspaceId,
        p_payment_id: paymentRow.id,
        p_provider_txn_id: cb.transactionId,
        p_amount_tiyin: cb.amountTiyin.toString(),
      },
    );

    if (rpcErr) {
      const res = { status: 0, message: "Ichki xatolik" };
      await finalizeWebhookLog(logId, {
        signature_ok: true,
        response: { ...res, sign_algo: cb.signAlgo },
        error: rpcErr.message,
      });
      return Response.json(res, { status: 500 });
    }

    const row = (Array.isArray(rpcRows) ? rpcRows[0] : rpcRows) as {
      result?: string;
      message?: string;
      order_id?: string | null;
      changed?: boolean;
    } | null;

    if (row?.result === "paid" || row?.result === "already_paid") {
      if (row.changed && row.order_id) {
        const orderId = row.order_id;
        scheduleAfter(() => runOrderOutboxFastPath(orderId));
      }
      const res = { status: 1, message: "muvaffaqiyatli" };
      await finalizeWebhookLog(logId, {
        signature_ok: true,
        response: { ...res, sign_algo: cb.signAlgo, result: row.result },
      });
      return Response.json(res);
    }

    const errRes = { status: 0, message: row?.message || "Rad etildi" };
    await finalizeWebhookLog(logId, {
      signature_ok: true,
      response: { ...errRes, sign_algo: cb.signAlgo },
      error: errRes.message,
    });
    return Response.json(errRes);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Noma'lum xato";
    const res = { status: 0, message: "Ichki xatolik" };
    await finalizeWebhookLog(logId, { response: res, error: errMsg });
    return Response.json(res, { status: 500 });
  }
}
