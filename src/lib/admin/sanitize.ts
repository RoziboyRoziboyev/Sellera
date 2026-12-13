import { sanitizeSentryString } from "@/lib/sentry/sanitize";

/**
 * Admin panelda outbox.last_error va webhook_logs.error matnlarini ko'rsatishdan oldin
 * mavjud Sentry tozalovchisi orqali telefon, bot token, Bearer va query sirlarini olib tashlaydi.
 */
export function sanitizeAdminError(
  input: string | null | undefined,
  maxLen = 400,
): string | null {
  const trimmed = input?.trim();
  if (!trimmed) return null;

  const cleaned = sanitizeSentryString(trimmed);
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}
