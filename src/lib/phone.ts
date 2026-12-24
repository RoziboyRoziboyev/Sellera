/**
 * Telefon raqamlari. Bazada doim 12 raqam, plyussiz: "998901234567".
 */
import { UZ_MOBILE_PREFIXES } from "@/config/phone-prefixes";

export type PhoneResult =
  | { ok: true; phone: string }
  | { ok: false; error: "empty" | "format" | "prefix" };

export function normalize(input: string | null | undefined): PhoneResult {
  if (!input || !input.trim()) return { ok: false, error: "empty" };

  let digits = input.replace(/\D/g, "");

  if (digits.length === 9) {
    digits = `998${digits}`; // 90 123 45 67
  } else if (digits.length === 10 && digits.startsWith("8")) {
    digits = `998${digits.slice(1)}`; // eski format: 8 90 123 45 67
  }

  if (digits.length !== 12 || !digits.startsWith("998")) {
    return { ok: false, error: "format" };
  }

  if (!UZ_MOBILE_PREFIXES.includes(digits.slice(3, 5))) {
    return { ok: false, error: "prefix" };
  }

  return { ok: true, phone: digits };
}

export function normalizeOrThrow(input: string): string {
  const result = normalize(input);
  if (!result.ok) throw new Error(`Noto'g'ri telefon raqami (${result.error})`);
  return result.phone;
}

export const ERASED_ORDER_PHONE = "000000000000";
export const ERASED_PHONE_PREFIX = "erased:";
export const ERASED_PHONE_DISPLAY = "O'chirilgan";
export const ERASED_CUSTOMER_NAME = "O'chirilgan mijoz";

/** O'chirilgan xaridor telefonini aniqlaydi ("000000000000" yoki "erased:<uuid>"). */
export function isErasedPhone(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const trimmed = phone.trim();
  return (
    trimmed === ERASED_ORDER_PHONE || trimmed.startsWith(ERASED_PHONE_PREFIX)
  );
}

/** "998901234567" → "+998 90 123 45 67" */
export function display(phone: string): string {
  if (isErasedPhone(phone)) return ERASED_PHONE_DISPLAY;
  if (!/^998\d{9}$/.test(phone)) return phone;
  return `+998 ${phone.slice(3, 5)} ${phone.slice(5, 8)} ${phone.slice(8, 10)} ${phone.slice(10, 12)}`;
}

/** Ko'rish huquqi cheklangan foydalanuvchilar uchun: "+998 90 *** ** 67" */
export function masked(phone: string): string {
  if (isErasedPhone(phone)) return ERASED_PHONE_DISPLAY;
  if (!/^998\d{9}$/.test(phone)) return "***";
  return `+998 ${phone.slice(3, 5)} *** ** ${phone.slice(10, 12)}`;
}

const LOCAL_PHONE_LENGTH = 9;

function localDigits(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.startsWith("998") ? digits.slice(3) : digits;
}

/**
 * Foydalanuvchi kiritayotgan raqamni "+998 90 123 45 67" ko'rinishiga formatlaydi.
 *
 * `previous` — maydonning oldingi qiymati. Telefon klaviaturasi yarim yozilgan raqam ustiga
 * to'liq raqamni qo'shib yuborishi mumkin ("99" + "995042206"); oxirini kesish noto'g'ri,
 * lekin haqiqiyga o'xshagan raqam beradi va lid yo'qoladi. Bunda qo'shilgan raqam olinadi.
 */
export function formatInput(raw: string, previous = ""): string {
  let local = localDigits(raw);
  if (local.length > LOCAL_PHONE_LENGTH) {
    const inserted = local.length - localDigits(previous).length;
    if (inserted >= LOCAL_PHONE_LENGTH) {
      local = local.slice(-LOCAL_PHONE_LENGTH);
    } else if (local.startsWith("998")) {
      // Mamlakat kodi ikkinchi marta qo'lda yozilgan: "+998 998 99 504…"
      local = local.slice(3);
    }
    local = local.slice(0, LOCAL_PHONE_LENGTH);
  }
  if (local.length === 0) return "+998 ";
  const parts: string[] = [];
  if (local.length > 0) parts.push(local.slice(0, 2));
  if (local.length > 2) parts.push(local.slice(2, 5));
  if (local.length > 5) parts.push(local.slice(5, 7));
  if (local.length > 7) parts.push(local.slice(7, 9));
  return `+998 ${parts.join(" ")}`;
}
