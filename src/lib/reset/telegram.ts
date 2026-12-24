import "server-only";
import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tSeller, type SellerMessageKey } from "@/lib/seller/i18n";
import type { PrivateTelegramMessage } from "@/lib/signup/telegram";
import { hashSignupToken } from "@/lib/signup/tokens";

export const RESET_START_PREFIX = "rst_";
const START_REGEX = /^\/start(?:@[A-Za-z0-9_]+)?\s+rst_([A-Za-z0-9_-]{32})$/;

/**
 * Parolni tiklash: kod faqat do'kon egasining tasdiqlangan Telegram akkauntiga boradi.
 * undefined — bu xabar tiklashga tegishli emas. `log` — jurnalga yoziladigan, kodsiz javob.
 */
export async function handleResetMessage(
  db: SupabaseClient,
  updateId: number,
  message: PrivateTelegramMessage,
  newCode: () => string = () => String(randomInt(1_000_000)).padStart(6, "0"),
): Promise<{ reply: Record<string, unknown> | null; log: Record<string, unknown> } | undefined> {
  const match = START_REGEX.exec(message.text?.trim() ?? "");
  const fromId = message.from?.id;
  if (!match || fromId === undefined) return undefined;

  const code = newCode();
  const { data, error } = await db.rpc("bind_password_reset", {
    p_telegram_hash: hashSignupToken(match[1]),
    p_telegram_user_id: fromId,
    p_code: code,
    p_update_id: updateId,
  });
  if (error) throw new Error(error.message);
  const result = String(data ?? "");
  const log = { ok: true, reset: result };
  if (result === "duplicate") return { reply: null, log };

  const key: SellerMessageKey =
    result === "ok"
      ? "seller.reset.bot.code"
      : result === "not_owner"
        ? "seller.reset.bot.notOwner"
        : "seller.reset.bot.expired";
  return {
    reply: {
      method: "sendMessage",
      chat_id: message.chat.id,
      text: tSeller(key, { code }),
      ...(result === "ok" ? { parse_mode: "HTML", protect_content: true } : {}),
    },
    log,
  };
}
