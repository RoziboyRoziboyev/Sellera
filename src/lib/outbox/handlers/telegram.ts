import {
  createTelegramClient,
  TelegramApiError,
  type TelegramClient,
} from "@/lib/integrations/telegram";
import type {
  FulfillmentStatus,
  OrderStage,
  PaymentStatus,
} from "@/lib/orders/transitions";
import {
  renderLateReplyMessage,
  renderOrderMessage,
  type TelegramOrderAuditEvent,
} from "@/lib/telegram/render";

export const SUPPORTED_OUTBOX_TOPICS = [
  "telegram.send",
  "telegram.edit",
  "telegram.reply",
  "capi.send",
] as const;

export type SupportedOutboxTopic = (typeof SUPPORTED_OUTBOX_TOPICS)[number];

export interface OutboxRow {
  id: number;
  workspace_id: string;
  topic: string;
  order_id: string | null;
  payload: Record<string, unknown>;
  dedupe_key: string | null;
  status: string;
  attempts: number;
  next_attempt_at: string;
  locked_until: string | null;
  last_error: string | null;
  created_at: string;
}

export interface TelegramOrderBundle {
  workspace: {
    id: string;
    telegramChatId: number | null;
  };
  order: {
    id: string;
    workspaceId: string;
    number: number;
    stage: OrderStage;
    paymentStatus: PaymentStatus;
    fulfillmentStatus: FulfillmentStatus;
    paymentMethod: string | null;
    totalTiyin: string | number | bigint;
    paidTiyin: string | number | bigint;
    prepayTiyin: string | number | bigint;
    discountTiyin: string | number | bigint;
    customerName: string;
    customerPhone: string;
    region: string | null;
    district: string | null;
    address: string | null;
    customerComment: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    utmContent: string | null;
    utmTerm: string | null;
    telegramMessageId: number | null;
    createdAt: string;
  };
  productTitle: string;
  offerTitle: string | null;
  auditEvents: TelegramOrderAuditEvent[];
  sendOutboxStatus: string | null;
}

export interface TelegramHandlerStore {
  getWorkspaceChatId?(workspaceId: string): Promise<number | null>;
  getOrderBundle(
    workspaceId: string,
    orderId: string,
  ): Promise<TelegramOrderBundle | null>;
  setTelegramMessageId(
    workspaceId: string,
    orderId: string,
    messageId: number,
  ): Promise<void>;
}

export interface TelegramHandlerDeps {
  store: TelegramHandlerStore;
  telegram?: TelegramClient;
  now?: () => number;
}

export type OutboxHandlerResult =
  | { outcome: "done"; note?: string }
  | {
      outcome: "retry";
      error: string;
      retryAfterSec?: number;
      countAttempt?: boolean;
      forceDead?: boolean;
    };

const MAX_DEFER_MS = 24 * 60 * 60 * 1000;
const DEFER_RETRY_AFTER_SEC = 5;

function toRenderInput(bundle: TelegramOrderBundle) {
  return {
    orderId: bundle.order.id,
    orderNumber: bundle.order.number,
    stage: bundle.order.stage,
    paymentStatus: bundle.order.paymentStatus,
    fulfillmentStatus: bundle.order.fulfillmentStatus,
    paymentMethod: bundle.order.paymentMethod,
    customerName: bundle.order.customerName,
    customerPhone: bundle.order.customerPhone,
    productTitle: bundle.productTitle,
    offerTitle: bundle.offerTitle,
    totalTiyin: bundle.order.totalTiyin,
    paidTiyin: bundle.order.paidTiyin,
    prepayTiyin: bundle.order.prepayTiyin,
    discountTiyin: bundle.order.discountTiyin,
    region: bundle.order.region,
    district: bundle.order.district,
    address: bundle.order.address,
    customerComment: bundle.order.customerComment,
    utmSource: bundle.order.utmSource,
    utmMedium: bundle.order.utmMedium,
    utmCampaign: bundle.order.utmCampaign,
    utmContent: bundle.order.utmContent,
    utmTerm: bundle.order.utmTerm,
    createdAt: bundle.order.createdAt,
    auditEvents: bundle.auditEvents,
  };
}

function mapTelegramError(err: unknown): OutboxHandlerResult {
  if (err instanceof TelegramApiError) {
    if (err.kind === "not_modified") {
      return { outcome: "done", note: "not_modified" };
    }
    if (err.kind === "rate_limit") {
      return {
        outcome: "retry",
        error: err.description,
        retryAfterSec: err.retryAfterSec ?? 5,
        countAttempt: false,
      };
    }
    if (err.kind === "permanent") {
      return {
        outcome: "retry",
        error: err.description,
        countAttempt: true,
        forceDead: true,
      };
    }
    return {
      outcome: "retry",
      error: err.description,
      countAttempt: true,
    };
  }
  return {
    outcome: "retry",
    error: err instanceof Error ? err.message : "Noma'lum Telegram xatosi",
    countAttempt: true,
  };
}

function deferOrExpire(row: OutboxRow, nowMs: number): OutboxHandlerResult {
  const createdMs = Date.parse(row.created_at);
  if (Number.isFinite(createdMs) && nowMs - createdMs >= MAX_DEFER_MS) {
    return {
      outcome: "retry",
      error: "message_id kutish muddati tugadi",
      countAttempt: false,
      forceDead: true,
    };
  }
  return {
    outcome: "retry",
    error: "telegram_message_id kutilmoqda",
    retryAfterSec: DEFER_RETRY_AFTER_SEC,
    countAttempt: false,
  };
}

function isSendTerminalOrMissing(sendStatus: string | null): boolean {
  return sendStatus === "done" || sendStatus === "dead" || sendStatus === null;
}

export async function handleTelegramOutbox(
  row: OutboxRow,
  deps: TelegramHandlerDeps,
): Promise<OutboxHandlerResult> {
  if (row.topic === "telegram.send" && row.payload?.kind === "test") {
    if (!deps.store.getWorkspaceChatId) {
      return {
        outcome: "retry",
        error: "getWorkspaceChatId store metodi mavjud emas",
        countAttempt: false,
        forceDead: true,
      };
    }

    const telegram = deps.telegram ?? createTelegramClient();
    try {
      const chatId = await deps.store.getWorkspaceChatId(row.workspace_id);
      if (chatId == null) {
        return { outcome: "done", note: "skipped" };
      }
      await telegram.sendMessage({
        chatId,
        text: "✅ Sellera Telegram guruh ulandi! Test xabar muvaffaqiyatli keldi.",
        parseMode: "HTML",
      });
      return { outcome: "done" };
    } catch (err) {
      return mapTelegramError(err);
    }
  }

  const orderId =
    row.order_id ??
    (typeof row.payload?.order_id === "string" ? row.payload.order_id : null);

  if (!orderId) {
    return {
      outcome: "retry",
      error: "Outbox yozuvida order_id yo'q",
      countAttempt: false,
      forceDead: true,
    };
  }

  const bundle = await deps.store.getOrderBundle(row.workspace_id, orderId);
  if (!bundle) {
    return {
      outcome: "retry",
      error: "Buyurtma yoki workspace topilmadi",
      countAttempt: false,
      forceDead: true,
    };
  }

  const chatId = bundle.workspace.telegramChatId;
  if (chatId == null) {
    return { outcome: "done", note: "skipped" };
  }

  const telegram = deps.telegram ?? createTelegramClient();
  const nowMs = (deps.now ?? Date.now)();

  try {
    if (row.topic === "telegram.send") {
      const rendered = renderOrderMessage(toRenderInput(bundle));
      if (bundle.order.telegramMessageId != null) {
        // Idempotentlik: agar telegram_message_id allaqachon yozilgan bo'lsa, qayta yubormay tahrirlaymiz.
        await telegram.editMessageText({
          chatId,
          messageId: bundle.order.telegramMessageId,
          text: rendered.text,
          parseMode: rendered.parseMode,
          replyMarkup: rendered.replyMarkup,
        });
        return { outcome: "done" };
      }
      const sent = await telegram.sendMessage({
        chatId,
        text: rendered.text,
        parseMode: rendered.parseMode,
        replyMarkup: rendered.replyMarkup,
      });
      await deps.store.setTelegramMessageId(
        bundle.workspace.id,
        bundle.order.id,
        sent.messageId,
      );
      return { outcome: "done" };
    }

    if (row.topic === "telegram.edit") {
      const rendered = renderOrderMessage(toRenderInput(bundle));
      if (bundle.order.telegramMessageId != null) {
        await telegram.editMessageText({
          chatId,
          messageId: bundle.order.telegramMessageId,
          text: rendered.text,
          parseMode: rendered.parseMode,
          replyMarkup: rendered.replyMarkup,
        });
        return { outcome: "done" };
      }

      if (isSendTerminalOrMissing(bundle.sendOutboxStatus)) {
        const sent = await telegram.sendMessage({
          chatId,
          text: rendered.text,
          parseMode: rendered.parseMode,
          replyMarkup: rendered.replyMarkup,
        });
        await deps.store.setTelegramMessageId(
          bundle.workspace.id,
          bundle.order.id,
          sent.messageId,
        );
        return { outcome: "done" };
      }

      return deferOrExpire(row, nowMs);
    }

    if (row.topic === "telegram.reply") {
      const rawText =
        typeof row.payload?.text === "string" && row.payload.text.trim()
          ? row.payload.text
          : "Buyurtmada yangi o'zgarish";
      const replyText = renderLateReplyMessage({
        orderNumber: bundle.order.number,
        text: rawText,
      });

      if (bundle.order.telegramMessageId != null) {
        await telegram.sendMessage({
          chatId,
          text: replyText,
          parseMode: "HTML",
          replyToMessageId: bundle.order.telegramMessageId,
        });
        return { outcome: "done" };
      }

      if (isSendTerminalOrMissing(bundle.sendOutboxStatus)) {
        await telegram.sendMessage({
          chatId,
          text: replyText,
          parseMode: "HTML",
        });
        return { outcome: "done" };
      }

      return deferOrExpire(row, nowMs);
    }

    return {
      outcome: "retry",
      error: `Qo'llab-quvvatlanmaydigan mavzu: ${row.topic}`,
      countAttempt: false,
    };
  } catch (err) {
    return mapTelegramError(err);
  }
}
