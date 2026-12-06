/**
 * Pul bilan ishlash. Barcha summalar bigint, TIYINDA (1 so'm = 100 tiyin).
 * Float yoki number bilan pul hisoblash TAQIQLANGAN — faqat shu modul orqali.
 */

export type Tiyin = bigint;

export const TIYIN_PER_SOUM = 100n;

/** So'mdan tiyinga: 398000 → 39800000n. Kasr so'm qabul qilinmaydi. */
export function fromSoum(soum: number | bigint | string): Tiyin {
  if (typeof soum === "bigint") return soum * TIYIN_PER_SOUM;
  const cleaned = typeof soum === "string" ? soum.replace(/[\s ]/g, "") : String(soum);
  if (!/^-?\d+$/.test(cleaned)) {
    throw new RangeError(`So'm butun son bo'lishi kerak: "${soum}"`);
  }
  return BigInt(cleaned) * TIYIN_PER_SOUM;
}

/** Tiyindan butun so'mga (yaxlitlab). Faqat ko'rsatish va tashqi API uchun. */
export function toSoum(tiyin: Tiyin): bigint {
  return roundToSoum(tiyin) / TIYIN_PER_SOUM;
}

/** Meta CAPI kabi number talab qiladigan API'lar uchun so'm qiymati. */
export function toSoumNumber(tiyin: Tiyin): number {
  return Number(toSoum(tiyin));
}

/** Eng yaqin butun so'mga yaxlitlash (yarmi yuqoriga). */
export function roundToSoum(tiyin: Tiyin): Tiyin {
  const sign = tiyin < 0n ? -1n : 1n;
  const abs = tiyin * sign;
  const rounded = ((abs + TIYIN_PER_SOUM / 2n) / TIYIN_PER_SOUM) * TIYIN_PER_SOUM;
  return rounded * sign;
}

/** Summaning foizi, so'mga yaxlitlangan: percentOf(39800000n, 10) → 3980000n. */
export function percentOf(tiyin: Tiyin, percent: number): Tiyin {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new RangeError(`Foiz 0..100 oralig'ida bo'lishi kerak: ${percent}`);
  }
  // Foizni 1/100 aniqlikda bigint'ga o'tkazamiz (masalan 12.5% → 1250).
  const basisPoints = BigInt(Math.round(percent * 100));
  return roundToSoum((tiyin * basisPoints) / 10000n);
}

export function minTiyin(a: Tiyin, b: Tiyin): Tiyin {
  return a < b ? a : b;
}

export function maxTiyin(a: Tiyin, b: Tiyin): Tiyin {
  return a > b ? a : b;
}

const CURRENCY: Record<string, string> = { uz: "so'm", ru: "сум", en: "UZS" };

/** Ko'rsatish: 39800000n → "398 000 so'm". Mingliklar oddiy bo'sh joy bilan. */
export function format(tiyin: Tiyin, locale: "uz" | "ru" | "en" = "uz"): string {
  const soum = toSoum(tiyin);
  const negative = soum < 0n;
  const digits = (negative ? -soum : soum).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, locale === "en" ? "," : " ");
  return `${negative ? "-" : ""}${grouped} ${CURRENCY[locale]}`;
}

/** Bazadan kelgan qiymatni (string | number | bigint) bigint'ga o'tkazish. */
export function parseDbTiyin(value: string | number | bigint | null | undefined): Tiyin {
  if (value === null || value === undefined) return 0n;
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new RangeError(`Xavfsiz bo'lmagan tiyin qiymati: ${value}`);
    return BigInt(value);
  }
  if (!/^-?\d+$/.test(value)) throw new RangeError(`Tiyin butun son emas: "${value}"`);
  return BigInt(value);
}

/** Eski narxga nisbatan chegirma foizi (butun son). */
export function discountPercent(
  priceTiyin: Tiyin,
  oldPriceTiyin: Tiyin | null | undefined,
): number | null {
  if (oldPriceTiyin === null || oldPriceTiyin === undefined) return null;
  if (oldPriceTiyin <= 0n || priceTiyin <= 0n || oldPriceTiyin <= priceTiyin) return null;
  const diff = oldPriceTiyin - priceTiyin;
  const pct = Number((diff * 100n + oldPriceTiyin / 2n) / oldPriceTiyin);
  return pct > 0 ? pct : null;
}
