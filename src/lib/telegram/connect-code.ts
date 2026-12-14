import { randomBytes } from "node:crypto";

/**
 * Telegram guruhni ulash uchun bir martalik / yangilanadigan kod generatsiyasi.
 * onboard:seller, M11-B do'kon yaratish va M11-C kod yangilashda ishlatiladi.
 */
export function generateTelegramConnectCode(
  randomFn: () => string = () => randomBytes(9).toString("base64url"),
): string {
  for (let i = 0; i < 10; i += 1) {
    const code = randomFn();
    if (!code.startsWith("ops_")) {
      return code;
    }
  }
  return `w_${randomBytes(9).toString("base64url")}`;
}
