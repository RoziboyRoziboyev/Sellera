/**
 * Brauzer va server uchun yagona Meta Pixel / CAPI valyuta va summa hisobi.
 * DIQQAT: bu faylda tashqi importlar (zod, node:crypto va h.k.) YO'Q — client bundle kichik qoladi.
 */

export type MetaPixelCurrency =
  | { currency: "UZS" }
  | { currency: "USD"; usdRateUzs: number | null };

export type MetaValueResult =
  | { ok: true; currency: "UZS" | "USD"; value: number }
  | { ok: false; reason: string };

export type PixelMonetaryParams =
  | { value: number; currency: "UZS" | "USD" }
  | Record<string, never>;

/** Tiyindan butun so'mga yaxlitlash (yarmi yuqoriga, money.ts bilan bir xil). */
function tiyinToSoumNumber(amountTiyin: bigint): number {
  const sign = amountTiyin < 0n ? -1n : 1n;
  const abs = amountTiyin * sign;
  const soum = ((abs + 50n) / 100n) * sign;
  return Number(soum);
}

/**
 * Meta uchun summa va valyuta hisobi (CAPI va Pixel uchun yagona formula).
 * USD bo'lib kurs yo'q/noto'g'ri bo'lsa — UZS'ga qaytmasdan ok: false beradi.
 */
export function computeMetaValue(
  amountTiyin: bigint,
  currencyConfig: MetaPixelCurrency,
): MetaValueResult {
  const soum = tiyinToSoumNumber(amountTiyin);
  if (currencyConfig.currency === "UZS") {
    return { ok: true, currency: "UZS", value: soum };
  }
  const rate = currencyConfig.usdRateUzs;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    return { ok: false, reason: "USD kursi (usd_rate_uzs) sozlanmagan" };
  }
  const usd = Math.round((soum / rate) * 100) / 100;
  return { ok: true, currency: "USD", value: usd };
}

/**
 * Brauzer Pixel eventlari uchun { value, currency } parametrlarini tayyorlaydi.
 * Kurs yo'q bo'lsa bo'sh obyekt {} qaytaradi (value/currency yuborilmaydi).
 */
export function buildPixelMonetaryParams(
  amountTiyin: bigint,
  currencyConfig: MetaPixelCurrency,
): PixelMonetaryParams {
  const res = computeMetaValue(amountTiyin, currencyConfig);
  if (!res.ok) {
    return {};
  }
  return { value: res.value, currency: res.currency };
}

/**
 * Landing sahifasidagi ViewContent Pixel event payload'ini tuzadi.
 */
export function buildViewContentPayload(input: {
  productId: string;
  productName: string;
  priceTiyin: bigint;
  metaCurrency: MetaPixelCurrency;
}): Record<string, unknown> {
  return {
    content_name: input.productName,
    content_ids: [input.productId],
    content_type: "product",
    ...buildPixelMonetaryParams(input.priceTiyin, input.metaCurrency),
  };
}
