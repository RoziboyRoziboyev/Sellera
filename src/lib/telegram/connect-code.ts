import { randomBytes } from "node:crypto";

/**
 * Telegram guruhni ulash uchun bir martalik / yangilanadigan kod generatsiyasi.
 * onboard:seller, M11-B do'kon yaratish va M11-C kod yangilashda ishlatiladi.
 */
export function generateTelegramConnectCode(): string {
  return randomBytes(9).toString("base64url");
}
