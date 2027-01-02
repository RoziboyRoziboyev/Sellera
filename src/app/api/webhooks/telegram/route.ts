import { handleResetMessage } from "@/lib/reset/telegram";
import { handleSignupMessage } from "@/lib/signup/telegram";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import { t } from "@/lib/i18n";
import {
  matchPochtaDistrict,
  type PochtaDistrictRow,
} from "@/lib/integrations/pochta-districts";
import {
  POCHTA_REQUEST_ERRORS,
  POCHTA_SHIPMENT_ACTIVE_ERROR,
} from "@/lib/integrations/oson-pochta-shipments";
import {
  isCancelReasonCode,
  type CancelReasonCode,
} from "@/lib/orders/cancel-reasons";
import {
  assertTransition,
  InvalidTransitionError,
  type FulfillmentStatus,
  type OrderStage,
} from "@/lib/orders/transitions";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";
import {
  UNTRUSTED_LOG_BODY_BYTES,
  limitLogHeaders,
  readWebhookBody,
  WEBHOOK_MAX_BODY_BYTES,
  telegramLogBody,
} from "@/lib/webhooks/body";

const SECRET_HEADER_KEYS = new Set([
  "x-telegram-bot-api-secret-token",
  "authorization",
  "cookie",
]);

const telegramUserSchema = z
  .object({
    id: z.number().int(),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
    username: z.string().optional(),
  })
  .passthrough();

const telegramChatSchema = z
  .object({
    id: z.number().int(),
    type: z.string().optional(),
    title: z.string().optional(),
  })
  .passthrough();

const telegramContactSchema = z
  .object({
    phone_number: z.string().max(40),
    user_id: z.number().int().optional(),
  })
  .passthrough();

const telegramMessageSchema = z
  .object({
    message_id: z.number().int().optional(),
    chat: telegramChatSchema,
    from: telegramUserSchema.optional(),
    text: z.string().optional(),
    contact: telegramContactSchema.optional(),
    migrate_to_chat_id: z.number().int().optional(),
  })
  .passthrough();

const telegramCallbackQuerySchema = z
  .object({
    id: z.string().min(1),
    from: telegramUserSchema,
    message: z
      .object({
        message_id: z.number().int().optional(),
        chat: telegramChatSchema,
      })
      .passthrough()
      .optional(),
    data: z.string().optional(),
  })
  .passthrough();

const telegramUpdateSchema = z
  .object({
    update_id: z.number().int(),
    message: telegramMessageSchema.optional(),
    callback_query: telegramCallbackQuerySchema.optional(),
  })
  .passthrough();

const START_CODE_REGEX =
  /^\/start(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]{4,64})\s*$/;
const CALLBACK_DATA_REGEX =
  /^(call|confirm|cancel|back|ship|deliver|return|pochta|pcancel):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?::v(\d{1,9}))?$/i;
const CANCEL_REASON_CALLBACK_REGEX =
  /^cxr:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([a-z_]+)(?::v(\d{1,9}))?$/i;

export type ParsedTelegramCallback =
  | {
      kind:
        | "call"
        | "confirm"
        | "cancel"
        | "back"
        | "ship"
        | "deliver"
        | "return"
        | "pochta"
        | "pcancel";
      orderId: string;
      /** Karta chizilgandagi `orders.status_version`. M62 dan oldingi kartalarda yo'q. */
      seenVersion?: number;
    }
  | {
      kind: "cancel_reason";
      orderId: string;
      reason: CancelReasonCode;
      seenVersion?: number;
    };

export function parseTelegramCallbackData(
  raw: string | undefined,
): ParsedTelegramCallback | null {
  if (!raw) return null;
  const standard = CALLBACK_DATA_REGEX.exec(raw);
  if (standard) {
    return {
      kind: standard[1].toLowerCase() as
        | "call"
        | "confirm"
        | "cancel"
        | "back"
        | "ship"
        | "deliver"
        | "return"
        | "pochta"
        | "pcancel",
      orderId: standard[2].toLowerCase(),
      ...(standard[3] ? { seenVersion: Number(standard[3]) } : {}),
    };
  }
  const reasonMatch = CANCEL_REASON_CALLBACK_REGEX.exec(raw);
  if (reasonMatch) {
    const code = reasonMatch[2].toLowerCase();
    if (!isCancelReasonCode(code)) {
      return null;
    }
    return {
      kind: "cancel_reason",
      orderId: reasonMatch[1].toLowerCase(),
      reason: code,
      ...(reasonMatch[3] ? { seenVersion: Number(reasonMatch[3]) } : {}),
    };
  }
  return null;
}

function verifyTelegramSecret(request: Request): boolean {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return false;

  const provided = request.headers.get("x-telegram-bot-api-secret-token");
  if (!provided) return false;

  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b) && provided.length === secret.length;
}

function sanitizeHeaders(headers: Headers): Record<string, string> {
  const safe: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (SECRET_HEADER_KEYS.has(lower)) return;
    safe[lower] = value;
  });
  return safe;
}

function formatTelegramActor(from: z.infer<typeof telegramUserSchema>): string {
  const fullName = [from.first_name, from.last_name]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(" ")
    .trim();
  const label =
    fullName || (from.username ? `@${from.username}` : `tg:${from.id}`);
  return `telegram:${label.slice(0, 64)}`;
}

async function finalizeWebhookLog(
  logId: number | null,
  patch: {
    workspace_id?: string | null;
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
        ...(patch.workspace_id !== undefined
          ? { workspace_id: patch.workspace_id }
          : {}),
        ...(patch.response !== undefined ? { response: patch.response } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
      })
      .eq("id", logId);
  } catch (err) {
    console.error(
      "webhook_logs yangilash xatosi:",
      err instanceof Error ? err.message : "Noma'lum xato",
    );
  }
}

async function handlePriceMismatch(params: {
  db: ReturnType<typeof adminDb>;
  workspaceId: string;
  orderId: string;
  action: "deliver" | "confirm";
  callbackQueryId: string;
  logId: number | null;
}): Promise<Response> {
  let alertErrMsg: string | null = null;
  try {
    const { error: alertErr } = await params.db.rpc("enqueue_ops_alert", {
      p_workspace_id: params.workspaceId,
      p_order_id: params.orderId,
      p_alert: "price_mismatch",
      p_action: params.action,
    });
    if (alertErr) {
      alertErrMsg = alertErr.message;
    } else {
      scheduleAfter(() => runOrderOutboxFastPath(params.orderId));
    }
  } catch (err) {
    alertErrMsg = err instanceof Error ? err.message : "Noma'lum xato";
  }

  const mismatchPayload = {
    method: "answerCallbackQuery",
    callback_query_id: params.callbackQueryId,
    text: "Buyurtma summasida nomuvofiqlik — holat o'zgarmadi. Asoschiga xabar yuborildi, tugmani qayta bosmang.",
    show_alert: true,
  };
  await finalizeWebhookLog(params.logId, {
    workspace_id: params.workspaceId,
    response: mismatchPayload,
    error: alertErrMsg
      ? `PRICE_MISMATCH; alert: ${alertErrMsg.slice(0, 120)}`
      : "PRICE_MISMATCH",
  });
  return Response.json(mismatchPayload);
}

export async function POST(request: Request): Promise<Response> {
  const signatureOk = verifyTelegramSecret(request);
  const safeHeaders = sanitizeHeaders(request.headers);

  const body = await readWebhookBody(
    request,
    signatureOk ? WEBHOOK_MAX_BODY_BYTES : UNTRUSTED_LOG_BODY_BYTES,
  );

  const db = adminDb();
  let logId: number | null = null;
  try {
    const { data: logRow } = await db
      .from("webhook_logs")
      .insert({
        provider: "telegram",
        headers: limitLogHeaders(safeHeaders),
        body: telegramLogBody(
          body,
          signatureOk ? WEBHOOK_MAX_BODY_BYTES : UNTRUSTED_LOG_BODY_BYTES,
        ),
        signature_ok: signatureOk,
      })
      .select("id")
      .single();
    if (logRow?.id != null) {
      logId = Number(logRow.id);
    }
  } catch (err) {
    console.error(
      "webhook_logs yozish xatosi:",
      err instanceof Error ? err.message : "Noma'lum xato",
    );
  }

  if (!signatureOk) {
    await finalizeWebhookLog(logId, { error: "Noto'g'ri webhook secret" });
    return Response.json({ ok: false }, { status: 401 });
  }

  if (body.kind === "too_large") {
    // 200: aks holda Telegram shu update'ni qayta-qayta yuboradi.
    await finalizeWebhookLog(logId, { error: "Update hajmi juda katta" });
    return Response.json({ ok: true });
  }

  if (body.kind === "invalid") {
    await finalizeWebhookLog(logId, { error: "JSON yaroqsiz" });
    return Response.json({ ok: false }, { status: 400 });
  }

  const parsed = telegramUpdateSchema.safeParse(body.value);
  if (!parsed.success) {
    await finalizeWebhookLog(logId, { error: "Update sxemasi mos emas" });
    return Response.json({ ok: true });
  }

  const update = parsed.data;
  let workspaceIdForLog: string | null = null;

  try {
    // 1. Guruh -> supergroup migratsiyasi
    if (update.message?.migrate_to_chat_id !== undefined) {
      const oldChatId = update.message.chat.id;
      const newChatId = update.message.migrate_to_chat_id;
      const { data, error } = await db.rpc("telegram_migrate_chat", {
        p_old_chat_id: oldChatId,
        p_new_chat_id: newChatId,
        p_update_id: update.update_id,
      });
      if (error) throw new Error(error.message);
      const row = Array.isArray(data) ? data[0] : data;
      workspaceIdForLog = row?.workspace_id ? String(row.workspace_id) : null;
      const responsePayload = {
        ok: true,
        migrated: Boolean(row?.changed),
        ...(row?.already_connected ? { alreadyConnected: true } : {}),
      };
      await finalizeWebhookLog(logId, {
        workspace_id: workspaceIdForLog,
        response: responsePayload,
      });
      return Response.json(responsePayload);
    }

    // 1b. Ro'yxatdan o'tish: faqat shaxsiy chat. Guruhdagi oqimga ta'sir qilmaydi.
    if (update.message?.chat.type === "private") {
      const reset = await handleResetMessage(db, update.update_id, update.message);
      if (reset) {
        // Javobda tiklash kodi bor: jurnalga faqat natija yoziladi
        await finalizeWebhookLog(logId, { response: reset.log });
        return Response.json(reset.reply ?? { ok: true });
      }
      const reply = await handleSignupMessage(db, update.update_id, update.message);
      const payload = reply ?? { ok: true };
      await finalizeWebhookLog(logId, { response: payload });
      return Response.json(payload);
    }

    // 2. Guruhni ulash (/start <code> yoki ?startgroup=<code>)
    if (update.message?.text) {
      const match = START_CODE_REGEX.exec(update.message.text.trim());
      const chatType = update.message.chat.type;
      if (match && (chatType === "group" || chatType === "supergroup")) {
        const code = match[1];
        const chatId = update.message.chat.id;

        if (code.startsWith("ops_")) {
          const opsCode = code.slice(4);
          const { data, error } = await db.rpc("ops_alert_connect", {
            p_code: opsCode,
            p_chat_id: chatId,
            p_update_id: update.update_id,
          });
          if (error) throw new Error(error.message);

          const row = Array.isArray(data) ? data[0] : data;
          if (row?.duplicate) {
            const dupPayload = { ok: true, duplicate: true };
            await finalizeWebhookLog(logId, { response: dupPayload });
            return Response.json(dupPayload);
          }
          if (row?.conflict_workspace) {
            const conflictPayload = {
              method: "sendMessage",
              chat_id: chatId,
              text: t("telegram.opsConflictWorkspace"),
            };
            await finalizeWebhookLog(logId, { response: conflictPayload });
            return Response.json(conflictPayload);
          }
          if (row?.changed) {
            const replyPayload = {
              method: "sendMessage",
              chat_id: chatId,
              text: "✅ Sellera ogohlantirish guruhi ulandi",
            };
            await finalizeWebhookLog(logId, { response: replyPayload });
            return Response.json(replyPayload);
          }

          await finalizeWebhookLog(logId, { response: { ok: true } });
          return Response.json({ ok: true });
        }

        const { data, error } = await db.rpc("telegram_connect", {
          p_code: code,
          p_chat_id: chatId,
          p_update_id: update.update_id,
        });
        if (error) throw new Error(error.message);

        const row = Array.isArray(data) ? data[0] : data;
        if (row?.duplicate) {
          const dupPayload = { ok: true, duplicate: true };
          await finalizeWebhookLog(logId, { response: dupPayload });
          return Response.json(dupPayload);
        }

        if (row?.already_connected) {
          const conflictPayload = {
            method: "sendMessage",
            chat_id: chatId,
            text: t("telegram.alreadyConnected"),
          };
          await finalizeWebhookLog(logId, { response: conflictPayload });
          return Response.json(conflictPayload);
        }

        if (row?.changed && row?.workspace_id) {
          workspaceIdForLog = String(row.workspace_id);
          const wsName = String(row.workspace_name ?? "Do'kon");
          const replyPayload = {
            method: "sendMessage",
            chat_id: chatId,
            text: `✅ "${wsName}" guruhi ulandi! Yangi buyurtmalar shu yerga keladi.`,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: replyPayload,
          });
          return Response.json(replyPayload);
        }

        const invalidPayload = {
          method: "sendMessage",
          chat_id: chatId,
          text: "❌ Ulash kodi topilmadi yoki allaqachon ishlatilgan.",
        };
        await finalizeWebhookLog(logId, { response: invalidPayload });
        return Response.json(invalidPayload);
      }
    }

    // 3. Operator inline tugmalari (call / confirm / cancel)
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat.id;
      const parsedData = parseTelegramCallbackData(cq.data);

      if (chatId === undefined || !parsedData) {
        const badPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: "Noto'g'ri tugma ma'lumoti",
        };
        await finalizeWebhookLog(logId, { response: badPayload });
        return Response.json(badPayload);
      }

      const action = parsedData.kind;
      const orderId = parsedData.orderId;

      const { data: ws, error: wsErr } = await db
        .from("workspaces")
        .select("id, telegram_chat_id")
        .eq("telegram_chat_id", chatId)
        .maybeSingle();

      if (wsErr) throw new Error(wsErr.message);

      if (!ws) {
        const noWsPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: "Bu guruh hech bir do'konga ulanmagan",
        };
        await finalizeWebhookLog(logId, { response: noWsPayload });
        return Response.json(noWsPayload);
      }

      workspaceIdForLog = String(ws.id);

      const { data: orderRow, error: orderErr } = await db
        .from("orders")
        .select("id, stage, fulfillment_status, status_version, region, district, address")
        .eq("id", orderId)
        .eq("workspace_id", ws.id)
        .maybeSingle();

      if (orderErr) throw new Error(orderErr.message);

      if (!orderRow) {
        const notFoundPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: "Buyurtma topilmadi",
        };
        await finalizeWebhookLog(logId, {
          workspace_id: workspaceIdForLog,
          response: notFoundPayload,
        });
        return Response.json(notFoundPayload);
      }

      const currentStatus = orderRow.fulfillment_status as FulfillmentStatus;
      const isFulfillmentAction =
        action === "ship" || action === "deliver" || action === "return";
      const actor = formatTelegramActor(cq.from);

      // Karta eskirgan (yoki M62 dan oldin yuborilgan): amal bajarilmaydi, karta yangi tugmalar bilan qayta
      // chiziladi. Versiya faqat oshadi, shuning uchun bu yerda mos kelmagani keyin ham mos kelmaydi.
      // Mos kelganini baza qulf ostida yana tekshiradi. Pochta tugmalari o'z RPC'sida tekshiriladi.
      const replyStaleCard = async (): Promise<Response> => {
        scheduleAfter(() => runOrderOutboxFastPath(orderId));
        const stalePayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: t("telegram.staleCard"),
          show_alert: true,
        };
        await finalizeWebhookLog(logId, {
          workspace_id: workspaceIdForLog,
          response: stalePayload,
        });
        return Response.json(stalePayload);
      };
      const seenVersion = parsedData.seenVersion ?? null;
      if (
        action !== "pochta" &&
        action !== "pcancel" &&
        seenVersion !== Number(orderRow.status_version)
      ) {
        const { error: staleErr } = await db.rpc("apply_operator_action", {
          p_workspace_id: ws.id,
          p_order_id: orderId,
          p_action: action,
          p_actor: actor,
          p_expected_version: seenVersion,
          p_update_id: update.update_id,
        });
        if (staleErr) throw new Error(staleErr.message);
        return replyStaleCard();
      }

      try {
        if (action === "confirm" && currentStatus === "new") {
          const currentStage = orderRow.stage as OrderStage;
          if (currentStage === "payment_started") {
            const busyPayload = {
              method: "answerCallbackQuery",
              callback_query_id: cq.id,
              text: "Mijoz hozir onlayn to'layapti — 15 daqiqa kuting.",
              show_alert: true,
            };
            await finalizeWebhookLog(logId, {
              workspace_id: workspaceIdForLog,
              response: busyPayload,
            });
            return Response.json(busyPayload);
          }
          if (currentStage !== "placed") {
            assertTransition("stage", currentStage, "placed");
          }
          assertTransition("fulfillment_status", currentStatus, "confirmed");
        } else if (action === "cancel" && currentStatus !== "cancelled") {
          assertTransition("fulfillment_status", currentStatus, "cancelled");
        } else if (action === "back" && currentStatus !== "new" && currentStatus !== "confirmed") {
          throw new InvalidTransitionError(
            "fulfillment_status",
            currentStatus,
            "new",
          );
        } else if (action === "cancel_reason" && currentStatus !== "cancelled") {
          assertTransition("fulfillment_status", currentStatus, "cancelled");
        } else if (isFulfillmentAction) {
          if (orderRow.stage !== "placed") {
            throw new InvalidTransitionError(
              "stage",
              String(orderRow.stage),
              "placed",
            );
          }
          const targetMap = {
            ship: "shipped",
            deliver: "delivered",
            return: "returned",
          } as const;
          assertTransition(
            "fulfillment_status",
            currentStatus,
            targetMap[action],
          );
        }
      } catch (err) {
        if (err instanceof InvalidTransitionError) {
          const invalidPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: t("telegram.invalidTransition"),
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: invalidPayload,
          });
          return Response.json(invalidPayload);
        }
        throw err;
      }

      // Item 10 + Fix #12: ochiq pochta jo'natmasi tekshiruvi alohida so'rovda va faqat ship/cancel/cxr uchun;
      // xato bersa log yozib davom etamiz (bazadagi triggerning o'zi himoya qiladi).
      if (
        action === "ship" ||
        action === "cancel" ||
        action === "cancel_reason"
      ) {
        try {
          const { data: openShip, error: openShipErr } = await db
            .from("pochta_shipments")
            .select("id")
            .eq("workspace_id", ws.id)
            .eq("order_id", orderId)
            .in("state", ["creating", "active"])
            .limit(1)
            .maybeSingle();

          if (openShipErr) {
            console.error(
              "[telegram] pochta_shipments tekshiruvi xatosi:",
              openShipErr.message,
            );
          } else if (openShip) {
            const activePayload = {
              method: "answerCallbackQuery",
              callback_query_id: cq.id,
              text: POCHTA_SHIPMENT_ACTIVE_ERROR,
              show_alert: true,
            };
            await finalizeWebhookLog(logId, {
              workspace_id: workspaceIdForLog,
              response: activePayload,
            });
            return Response.json(activePayload);
          }
        } catch (err) {
          console.error(
            "[telegram] pochta_shipments tekshiruvi xatosi:",
            err instanceof Error ? err.message : "Noma'lum xato",
          );
        }
      }

      if (action === "pochta") {
        const region = orderRow.region ? String(orderRow.region).trim() : "";
        const district = orderRow.district
          ? String(orderRow.district).trim()
          : "";
        const streetAddress = orderRow.address
          ? String(orderRow.address).trim()
          : "";

        if (!region || !district) {
          const missingPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Avval viloyat va tumanni kiriting",
            show_alert: true,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: missingPayload,
          });
          return Response.json(missingPayload);
        }
        if (!streetAddress) {
          const addrPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Avval ko'cha va uyni kiriting",
            show_alert: true,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: addrPayload,
          });
          return Response.json(addrPayload);
        }

        const { data: districtRows, error: distErr } = await db
          .from("pochta_districts")
          .select("id, region_id, region_name, name_uz, active")
          .eq("active", true);
        if (distErr) throw new Error(distErr.message);

        const matched = matchPochtaDistrict(
          region,
          district,
          (districtRows ?? []) as PochtaDistrictRow[],
        );
        if (!matched) {
          const unmappedPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Tuman Oson Pochta ro'yxatida topilmadi",
            show_alert: true,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: unmappedPayload,
          });
          return Response.json(unmappedPayload);
        }

        const { data: reqRows, error: reqErr } = await db.rpc(
          "request_pochta_shipment",
          {
            p_workspace_id: ws.id,
            p_order_id: orderId,
            p_district_id: matched.id,
            p_expected_region: orderRow.region,
            p_expected_district: orderRow.district,
            p_actor: actor,
            p_update_id: update.update_id,
          },
        );
        if (reqErr) {
          const errTextMap: ReadonlyArray<readonly [string, string]> = [
            ["INVALID_TRANSITION", t("telegram.invalidTransition")],
            ...POCHTA_REQUEST_ERRORS,
          ];
          const hit = errTextMap.find(([code]) => reqErr.message.includes(code));
          if (hit) {
            const errPayload = {
              method: "answerCallbackQuery",
              callback_query_id: cq.id,
              text: hit[1],
              show_alert: true,
            };
            await finalizeWebhookLog(logId, {
              workspace_id: workspaceIdForLog,
              response: errPayload,
              error: hit[0],
            });
            return Response.json(errPayload);
          }
          throw new Error(reqErr.message);
        }

        const rRow = Array.isArray(reqRows) ? reqRows[0] : reqRows;
        if (rRow?.duplicate) {
          const dupPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: { ...dupPayload, duplicate: true },
          });
          return Response.json(dupPayload);
        }
        if (rRow?.already_open) {
          const openPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Jo'natma allaqachon ochilmoqda yoki faol",
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: openPayload,
          });
          return Response.json(openPayload);
        }

        scheduleAfter(() => runOrderOutboxFastPath(orderId));
        const okPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: rRow?.is_test
            ? "📮 Sinov jo'natmasi navbatga qo'yildi"
            : "📮 Jo'natma navbatga qo'yildi",
        };
        await finalizeWebhookLog(logId, {
          workspace_id: workspaceIdForLog,
          response: okPayload,
        });
        return Response.json(okPayload);
      }

      if (action === "pcancel") {
        const { data: cancelRows, error: cancelErr } = await db.rpc(
          "request_pochta_cancel",
          {
            p_workspace_id: ws.id,
            p_order_id: orderId,
            p_actor: actor,
            p_update_id: update.update_id,
          },
        );
        if (cancelErr) {
          if (cancelErr.message.includes("SHIPMENT_NOT_CANCELLABLE")) {
            const ncPayload = {
              method: "answerCallbackQuery",
              callback_query_id: cq.id,
              text: "Bu jo'natmani bekor qilib bo'lmaydi",
              show_alert: true,
            };
            await finalizeWebhookLog(logId, {
              workspace_id: workspaceIdForLog,
              response: ncPayload,
              error: "SHIPMENT_NOT_CANCELLABLE",
            });
            return Response.json(ncPayload);
          }
          throw new Error(cancelErr.message);
        }

        const cRow = Array.isArray(cancelRows) ? cancelRows[0] : cancelRows;
        if (cRow?.duplicate) {
          const dupPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: { ...dupPayload, duplicate: true },
          });
          return Response.json(dupPayload);
        }
        if (cRow?.already_cancelling) {
          const pendingPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Bekor qilish so'rovi allaqachon yuborilgan, kuting",
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: pendingPayload,
          });
          return Response.json(pendingPayload);
        }

        scheduleAfter(() => runOrderOutboxFastPath(orderId));
        const okPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: "↩️ Pochtadan bekor qilish yuborildi",
        };
        await finalizeWebhookLog(logId, {
          workspace_id: workspaceIdForLog,
          response: okPayload,
        });
        return Response.json(okPayload);
      }

      if (isFulfillmentAction) {
        const { data: fulfillRows, error: fulfillErr } = await db.rpc(
          "apply_operator_action",
          {
            p_workspace_id: ws.id,
            p_order_id: orderId,
            p_action: action,
            p_actor: actor,
            p_expected_version: seenVersion,
            p_actor_tg_id: cq.from.id,
            p_update_id: update.update_id,
          },
        );

        if (fulfillErr) {
          if (fulfillErr.message.includes("PAYMENT_IN_PROGRESS")) {
            const busyPayload = {
              method: "answerCallbackQuery",
              callback_query_id: cq.id,
              text: "Onlayn to'lov jarayonida — avval to'lov yakunlanishini kuting.",
              show_alert: true,
            };
            await finalizeWebhookLog(logId, {
              workspace_id: workspaceIdForLog,
              response: busyPayload,
            });
            return Response.json(busyPayload);
          }
          if (fulfillErr.message.includes("PRICE_MISMATCH")) {
            return handlePriceMismatch({
              db,
              workspaceId: String(ws.id),
              orderId,
              action: "deliver",
              callbackQueryId: cq.id,
              logId,
            });
          }
          if (fulfillErr.message.includes("SHIPMENT_ACTIVE")) {
            const activePayload = {
              method: "answerCallbackQuery",
              callback_query_id: cq.id,
              text: POCHTA_SHIPMENT_ACTIVE_ERROR,
              show_alert: true,
            };
            await finalizeWebhookLog(logId, {
              workspace_id: workspaceIdForLog,
              response: activePayload,
              error: "SHIPMENT_ACTIVE",
            });
            return Response.json(activePayload);
          }
          if (fulfillErr.message.includes("INVALID_TRANSITION")) {
            const invalidPayload = {
              method: "answerCallbackQuery",
              callback_query_id: cq.id,
              text: t("telegram.invalidTransition"),
            };
            await finalizeWebhookLog(logId, {
              workspace_id: workspaceIdForLog,
              response: invalidPayload,
            });
            return Response.json(invalidPayload);
          }
          throw new Error(fulfillErr.message);
        }

        const fRow = Array.isArray(fulfillRows) ? fulfillRows[0] : fulfillRows;
        if (fRow?.duplicate) {
          const dupPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: { ...dupPayload, duplicate: true },
          });
          return Response.json(dupPayload);
        }

        if (fRow?.stale) return replyStaleCard();

        if (fRow?.armed) {
          const armPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text:
              action === "deliver"
                ? "Ishonchingiz komilmi? Pul olingan bo'lsa, 30 soniya ichida yana bir marta bosing."
                : "Ishonchingiz komilmi? Buyurtma qaytgan bo'lsa, 30 soniya ichida yana bir marta bosing.",
            show_alert: true,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: armPayload,
          });
          return Response.json(armPayload);
        }

        if (fRow?.changed) {
          scheduleAfter(() => runOrderOutboxFastPath(orderId));
          const textByFulfillment = {
            ship: "🚚 Buyurtma jo'natildi deb belgilandi",
            deliver: "📬 Yetkazildi va pul olindi deb belgilandi",
            return: "↩️ Buyurtma qaytdi deb belgilandi",
          } as const;
          const okPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: textByFulfillment[action],
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: okPayload,
          });
          return Response.json(okPayload);
        }

        const noopPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: "Buyurtma holati allaqachon o'zgartirilgan",
        };
        await finalizeWebhookLog(logId, {
          workspace_id: workspaceIdForLog,
          response: noopPayload,
        });
        return Response.json(noopPayload);
      }

      const rpcAction =
        action === "cancel"
          ? "cancel_ask"
          : action === "back"
            ? "cancel_back"
            : action === "cancel_reason"
              ? "cancel"
              : action;

      const rpcParams: Record<string, unknown> = {
        p_workspace_id: ws.id,
        p_order_id: orderId,
        p_action: rpcAction,
        p_actor: actor,
        p_expected_version: seenVersion,
        p_update_id: update.update_id,
      };
      if (parsedData.kind === "cancel_reason") {
        rpcParams.p_cancel_reason = parsedData.reason;
      }

      const { data: actionRows, error: actionErr } = await db.rpc(
        "apply_operator_action",
        rpcParams,
      );

      if (actionErr) {
        if (actionErr.message.includes("PAYMENT_IN_PROGRESS")) {
          const busyPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Mijoz hozir onlayn to'layapti — 15 daqiqa kuting.",
            show_alert: true,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: busyPayload,
          });
          return Response.json(busyPayload);
        }
        if (actionErr.message.includes("ALREADY_PAID_PARTIAL")) {
          const partialPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Buyurtmani tasdiqlab bo'lmadi — to'lov holatini tekshiring.",
            show_alert: true,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: partialPayload,
            error: "ALREADY_PAID_PARTIAL",
          });
          return Response.json(partialPayload);
        }
        if (actionErr.message.includes("PRICE_MISMATCH")) {
          return handlePriceMismatch({
            db,
            workspaceId: String(ws.id),
            orderId,
            action: "confirm",
            callbackQueryId: cq.id,
            logId,
          });
        }
        if (actionErr.message.includes("INVALID_CANCEL_REASON")) {
          const invalidReasonPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: "Bekor qilish sababi noto'g'ri",
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: invalidReasonPayload,
            error: "INVALID_CANCEL_REASON",
          });
          return Response.json(invalidReasonPayload);
        }
        if (actionErr.message.includes("SHIPMENT_ACTIVE")) {
          const activePayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: POCHTA_SHIPMENT_ACTIVE_ERROR,
            show_alert: true,
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: activePayload,
            error: "SHIPMENT_ACTIVE",
          });
          return Response.json(activePayload);
        }
        if (actionErr.message.includes("INVALID_TRANSITION")) {
          const invalidPayload = {
            method: "answerCallbackQuery",
            callback_query_id: cq.id,
            text: t("telegram.invalidTransition"),
          };
          await finalizeWebhookLog(logId, {
            workspace_id: workspaceIdForLog,
            response: invalidPayload,
          });
          return Response.json(invalidPayload);
        }
        throw new Error(actionErr.message);
      }
      const resRow = Array.isArray(actionRows) ? actionRows[0] : actionRows;

      if (resRow?.duplicate) {
        const dupPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
        };
        await finalizeWebhookLog(logId, {
          workspace_id: workspaceIdForLog,
          response: { ...dupPayload, duplicate: true },
        });
        return Response.json(dupPayload);
      }

      if (resRow?.stale) return replyStaleCard();

      if (resRow?.changed) {
        scheduleAfter(() => runOrderOutboxFastPath(orderId));
        const textByAction = {
          call: "📞 Qo'ng'iroq qayd etildi",
          confirm: "✅ Buyurtma tasdiqlandi",
          cancel: "Sababni tanlang",
          back: "Orqaga qaytildi",
          cancel_reason: "❌ Buyurtma bekor qilindi",
        } as const;
        const okPayload = {
          method: "answerCallbackQuery",
          callback_query_id: cq.id,
          text: textByAction[action],
        };
        await finalizeWebhookLog(logId, {
          workspace_id: workspaceIdForLog,
          response: okPayload,
        });
        return Response.json(okPayload);
      }

      const noopPayload = {
        method: "answerCallbackQuery",
        callback_query_id: cq.id,
        text: "Buyurtma holati allaqachon o'zgartirilgan",
      };
      await finalizeWebhookLog(logId, {
        workspace_id: workspaceIdForLog,
        response: noopPayload,
      });
      return Response.json(noopPayload);
    }

    const ignoredPayload = { ok: true };
    await finalizeWebhookLog(logId, { response: ignoredPayload });
    return Response.json(ignoredPayload);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Webhook xatosi";
    await finalizeWebhookLog(logId, {
      workspace_id: workspaceIdForLog,
      error: message,
    });
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
