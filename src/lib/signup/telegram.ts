import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalize } from "@/lib/phone";
import { tSeller, type SellerMessageKey } from "@/lib/seller/i18n";
import { hashSignupToken } from "./tokens";

const START_REGEX = /^\/start(?:@[A-Za-z0-9_]+)?\s+reg_([A-Za-z0-9_-]{32})$/;

export interface PrivateTelegramMessage {
  chat: { id: number };
  from?: { id: number };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
}

function reply(
  chatId: number,
  key: SellerMessageKey,
  vars?: Record<string, string>,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { method: "sendMessage", chat_id: chatId, text: tSeller(key, vars), ...extra };
}

/**
 * Botning shaxsiy chati: ro'yxatdan o'tayotgan sotuvchi raqamini bir tugma bilan tasdiqlaydi.
 * Javob webhook "response method" orqali ketadi (tashqi HTTP yo'q). null — javobsiz.
 */
export async function handleSignupMessage(
  db: SupabaseClient,
  updateId: number,
  message: PrivateTelegramMessage,
): Promise<Record<string, unknown> | null> {
  const chatId = message.chat.id;
  const fromId = message.from?.id;
  if (fromId === undefined) return null;

  if (message.contact) {
    // Birovning kontaktini yuborib bo'lmaydi: user_id yuboruvchining o'ziniki bo'lishi shart
    if (message.contact.user_id !== fromId) {
      return reply(chatId, "seller.signup.bot.foreignContact");
    }
    const phone = normalize(message.contact.phone_number);
    if (!phone.ok) return reply(chatId, "seller.signup.bot.badPhone");

    const { data, error } = await db.rpc("verify_signup_contact", {
      p_telegram_user_id: fromId,
      p_phone: phone.phone,
      p_update_id: updateId,
    });
    if (error) throw new Error(error.message);
    const result = String(data ?? "");
    const removeKeyboard = { reply_markup: { remove_keyboard: true } };
    if (result === "duplicate") return null;
    if (result === "ok") return reply(chatId, "seller.signup.bot.verified", {}, removeKeyboard);
    if (result === "phone_taken") {
      return reply(chatId, "seller.signup.bot.phoneTaken", {}, removeKeyboard);
    }
    return reply(chatId, "seller.signup.bot.expired", {}, removeKeyboard);
  }

  const match = START_REGEX.exec(message.text?.trim() ?? "");
  if (!match) return null;

  const { data, error } = await db.rpc("bind_signup_telegram", {
    p_token_hash: hashSignupToken(match[1]),
    p_telegram_user_id: fromId,
    p_update_id: updateId,
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as {
    result?: string;
    shop_name?: string | null;
  } | null;
  if (row?.result === "duplicate") return null;
  if (row?.result === "already") return reply(chatId, "seller.signup.bot.verified");
  if (row?.result !== "ok") return reply(chatId, "seller.signup.bot.expired");

  return reply(
    chatId,
    "seller.signup.bot.askContact",
    { shop: row.shop_name ?? "" },
    {
      reply_markup: {
        keyboard: [
          [{ text: tSeller("seller.signup.bot.contactButton"), request_contact: true }],
        ],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    },
  );
}
