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

/** "998901234567" → "+998 90 123 45 67" */
export function display(phone: string): string {
  if (!/^998\d{9}$/.test(phone)) return phone;
  return `+998 ${phone.slice(3, 5)} ${phone.slice(5, 8)} ${phone.slice(8, 10)} ${phone.slice(10, 12)}`;
}

/** Ko'rish huquqi cheklangan foydalanuvchilar uchun: "+998 90 *** ** 67" */
export function masked(phone: string): string {
  if (!/^998\d{9}$/.test(phone)) return "***";
  return `+998 ${phone.slice(3, 5)} *** ** ${phone.slice(10, 12)}`;
}
