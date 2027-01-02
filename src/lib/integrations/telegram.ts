import type { TelegramInlineKeyboardMarkup } from "@/lib/telegram/render";

/** Bitta so'rov shuncha kutadi. Yangi xabar bundan kam vaqt qolganda boshlanmaydi. */
export const TELEGRAM_TIMEOUT_MS = 15_000;

export type TelegramErrorKind =
  | "rate_limit"
  | "not_modified"
  | "permanent"
  | "transient";

export class TelegramApiError extends Error {
  readonly kind: TelegramErrorKind;
  readonly statusCode: number;
  readonly retryAfterSec?: number;
  readonly description: string;

  constructor(
    kind: TelegramErrorKind,
    statusCode: number,
    description: string,
    retryAfterSec?: number,
  ) {
    super(description);
    this.name = "TelegramApiError";
    this.kind = kind;
    this.statusCode = statusCode;
    this.description = description;
    this.retryAfterSec = retryAfterSec;
  }
}

/** Karta guruhdan o'chirilgan yoki do'kon boshqa guruhga ulangan: tahrirlab bo'lmaydi, yangisi kerak. */
export function isMessageGone(err: unknown): boolean {
  return (
    err instanceof TelegramApiError &&
    err.kind === "permanent" &&
    /message to edit not found|message can't be edited|message_id_invalid/i.test(err.description)
  );
}

export interface SendMessageParams {
  chatId: number | string;
  text: string;
  parseMode?: "HTML";
  replyMarkup?: TelegramInlineKeyboardMarkup;
  replyToMessageId?: number;
  disableWebPagePreview?: boolean;
}

export interface EditMessageTextParams {
  chatId: number | string;
  messageId: number;
  text: string;
  parseMode?: "HTML";
  replyMarkup?: TelegramInlineKeyboardMarkup;
  disableWebPagePreview?: boolean;
  /** Ishchining vaqti oz qolgan bo'lsa qisqaroq. Faqat tahrirda: uni takrorlash xavfsiz. */
  timeoutMs?: number;
}

export interface AnswerCallbackQueryParams {
  callbackQueryId: string;
  text?: string;
  showAlert?: boolean;
}

export interface TelegramClient {
  sendMessage(params: SendMessageParams): Promise<{ messageId: number }>;
  editMessageText(
    params: EditMessageTextParams,
  ): Promise<{ edited: boolean; notModified: boolean }>;
  answerCallbackQuery(params: AnswerCallbackQueryParams): Promise<void>;
}

interface TelegramApiResponse<T> {
  ok?: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
    migrate_to_chat_id?: number;
  };
}

function classifyError(
  statusCode: number,
  description: string,
  retryAfter?: number,
): TelegramApiError {
  const lower = description.toLowerCase();
  if (statusCode === 429) {
    const wait =
      typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.ceil(retryAfter)
        : 5;
    return new TelegramApiError("rate_limit", 429, description || "Too Many Requests", wait);
  }
  if (statusCode === 400 && lower.includes("message is not modified")) {
    return new TelegramApiError("not_modified", 400, description);
  }
  if (lower.includes("upgraded to a supergroup")) {
    // Yangi chat_id webhook orqali keladi (telegram_migrate_chat): lid yo'qolmasin, qayta urinamiz
    return new TelegramApiError("transient", statusCode, description);
  }
  if (statusCode >= 400 && statusCode < 500) {
    return new TelegramApiError("permanent", statusCode, description || `Telegram ${statusCode}`);
  }
  return new TelegramApiError("transient", statusCode || 502, description || "Telegram tarmoq xatosi");
}

export function createTelegramClient(options?: {
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): TelegramClient {
  const token = options?.token ?? process.env.TELEGRAM_BOT_TOKEN;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? TELEGRAM_TIMEOUT_MS;

  async function callApi<T>(method: string, body: Record<string, unknown>, limitMs = timeoutMs): Promise<T> {
    if (!token) {
      throw new TelegramApiError(
        "permanent",
        500,
        "TELEGRAM_BOT_TOKEN sozlanmagan",
      );
    }

    let response: Response;
    try {
      response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(timeoutMs, limitMs)),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Telegram ulanish xatosi";
      // Token URL ga tushib qolmasligi uchun umumiy tavsif qaytaramiz.
      const safeMsg = token ? msg.replaceAll(token, "[REDACTED]") : msg;
      throw new TelegramApiError("transient", 502, safeMsg);
    }

    let payload: TelegramApiResponse<T> = {};
    try {
      payload = (await response.json()) as TelegramApiResponse<T>;
    } catch {
      if (!response.ok) {
        throw classifyError(response.status, `Telegram HTTP ${response.status}`);
      }
      throw new TelegramApiError("transient", response.status, "Telegram JSON javobi yaroqsiz");
    }

    if (!response.ok || !payload.ok || payload.result === undefined) {
      const code = payload.error_code ?? response.status;
      const desc = payload.description ?? `Telegram HTTP ${code}`;
      throw classifyError(code, desc, payload.parameters?.retry_after);
    }

    return payload.result;
  }

  return {
    async sendMessage(params) {
      const result = await callApi<{ message_id: number }>("sendMessage", {
        chat_id: params.chatId,
        text: params.text,
        parse_mode: params.parseMode ?? "HTML",
        reply_markup: params.replyMarkup,
        ...(params.replyToMessageId !== undefined
          ? {
              // Karta o'chirilgan bo'lsa ham xabar yetib borsin
              reply_parameters: {
                message_id: params.replyToMessageId,
                allow_sending_without_reply: true,
              },
            }
          : {}),
        link_preview_options: {
          is_disabled: params.disableWebPagePreview ?? true,
        },
      });
      return { messageId: result.message_id };
    },

    async editMessageText(params) {
      try {
        await callApi<unknown>("editMessageText", {
          chat_id: params.chatId,
          message_id: params.messageId,
          text: params.text,
          parse_mode: params.parseMode ?? "HTML",
          reply_markup: params.replyMarkup,
          link_preview_options: {
            is_disabled: params.disableWebPagePreview ?? true,
          },
        }, params.timeoutMs);
        return { edited: true, notModified: false };
      } catch (err) {
        if (err instanceof TelegramApiError && err.kind === "not_modified") {
          return { edited: false, notModified: true };
        }
        throw err;
      }
    },

    async answerCallbackQuery(params) {
      await callApi<boolean>("answerCallbackQuery", {
        callback_query_id: params.callbackQueryId,
        ...(params.text ? { text: params.text } : {}),
        ...(params.showAlert ? { show_alert: true } : {}),
      });
    },
  };
}
