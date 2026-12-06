import { ZodError } from "zod";
import { AppError } from "@/lib/errors";
import {
  paymentSettingsSchema,
  type PaymentSettings,
} from "@/lib/funnel/schema";
import { t } from "@/lib/i18n";
import {
  minTiyin,
  parseDbTiyin,
  percentOf,
  roundToSoum,
  type Tiyin,
} from "@/lib/money";

export type PaymentMethod = "atmos_full" | "atmos_prepay" | "cod";

export interface PricingOfferInput {
  priceTiyin: Tiyin;
  quantity: number;
}

export interface PricingInput {
  offer: PricingOfferInput;
  deliveryFeeTiyin: Tiyin;
  paymentSettings: unknown;
  method: PaymentMethod;
}

export interface PricingResult {
  subtotal: Tiyin;
  discount: Tiyin;
  delivery: Tiyin;
  total: Tiyin;
  prepay: Tiyin;
  dueNow: Tiyin;
}

export interface CheckoutOptionSummary {
  method: PaymentMethod;
  enabled: boolean;
  /** Hozir to'lanadigan summa (tiyin string) */
  dueNowTiyin: string;
  /** Jami buyurtma summasi (tiyin string) */
  totalTiyin: string;
  /** Chegirma summasi (tiyin string) */
  discountTiyin: string;
  /** Yetkazish narxi (tiyin string) */
  deliveryTiyin: string;
  /** Predoplata summasi (tiyin string) */
  prepayTiyin: string;
  /** To'liq onlayn rag'bat turi */
  incentiveType?: PaymentSettings["online_incentive"]["type"];
  /** To'liq onlayn rag'bat qiymati (foiz yoki tiyin) */
  incentiveValue?: number;
}

export interface CheckoutOptionsResult {
  atmosFull: CheckoutOptionSummary | null;
  atmosPrepay: CheckoutOptionSummary | null;
  cod: CheckoutOptionSummary | null;
}

export function parsePaymentSettings(raw: unknown): PaymentSettings {
  let parsed: PaymentSettings;
  try {
    parsed = paymentSettingsSchema.parse(raw ?? {});
  } catch (err) {
    if (err instanceof ZodError) {
      throw new AppError(
        "VALIDATION",
        err.issues[0]?.message ?? "To'lov sozlamalari noto'g'ri",
      );
    }
    throw err;
  }

  if (parsed.prepay.type === "percent" && parsed.prepay.value > 100) {
    throw new AppError("VALIDATION", "Predoplata foizi 0..100 oralig'ida bo'lishi kerak");
  }
  if (
    parsed.online_incentive.type === "percent" &&
    parsed.online_incentive.value > 100
  ) {
    throw new AppError("VALIDATION", "Chegirma foizi 0..100 oralig'ida bo'lishi kerak");
  }

  return parsed;
}

/**
 * docs/MVP.md 4-bo'lim: Narx hisobi.
 * Barcha hisob-kitob faqat bigint (tiyinda), yaxlitlash 100 tiyinga.
 */
export function calculateOrderPricing(input: PricingInput): PricingResult {
  const settings = parsePaymentSettings(input.paymentSettings);

  if (input.offer.quantity <= 0 || input.offer.priceTiyin < 0n) {
    throw new AppError("VALIDATION", "Paket narxi yoki soni noto'g'ri");
  }
  if (input.deliveryFeeTiyin < 0n) {
    throw new AppError("VALIDATION", "Yetkazish narxi manfiy bo'lishi mumkin emas");
  }

  const hasAtmos = settings.methods.includes("atmos");
  const hasCod = settings.methods.includes("cod");

  if (input.method === "cod" && !hasCod) {
    throw new AppError(
      "PAYMENT_METHOD_DISABLED",
      t("errors.paymentMethodDisabled"),
    );
  }
  if (input.method === "atmos_full" && !hasAtmos) {
    throw new AppError(
      "PAYMENT_METHOD_DISABLED",
      t("errors.paymentMethodDisabled"),
    );
  }
  if (input.method === "atmos_prepay" && (!hasAtmos || !settings.prepay.enabled)) {
    throw new AppError(
      "PAYMENT_METHOD_DISABLED",
      t("errors.paymentMethodDisabled"),
    );
  }

  const subtotal = input.offer.priceTiyin;
  const isFullOnline = input.method === "atmos_full";

  const delivery =
    isFullOnline && settings.online_incentive.type === "free_delivery"
      ? 0n
      : input.deliveryFeeTiyin;

  let discount = 0n;
  if (isFullOnline) {
    if (settings.online_incentive.type === "percent") {
      discount = percentOf(subtotal, settings.online_incentive.value);
    } else if (settings.online_incentive.type === "fixed") {
      const fixedTiyin = roundToSoum(
        parseDbTiyin(settings.online_incentive.value),
      );
      discount = minTiyin(fixedTiyin, subtotal);
    }
  }

  const total = subtotal + delivery - discount;

  let prepay = 0n;
  if (input.method === "atmos_prepay") {
    if (settings.prepay.type === "fixed") {
      const fixedPrepay = roundToSoum(parseDbTiyin(settings.prepay.value));
      prepay = minTiyin(fixedPrepay, total);
    } else {
      prepay = minTiyin(percentOf(total, settings.prepay.value), total);
    }
  }

  const dueNow =
    input.method === "atmos_full"
      ? total
      : input.method === "atmos_prepay"
        ? prepay
        : 0n;

  return {
    subtotal,
    discount,
    delivery,
    total,
    prepay,
    dueNow,
  };
}

function toOptionSummary(
  method: PaymentMethod,
  result: PricingResult,
  settings: PaymentSettings,
  enabled = true,
): CheckoutOptionSummary {
  return {
    method,
    enabled,
    dueNowTiyin: result.dueNow.toString(),
    totalTiyin: result.total.toString(),
    discountTiyin: result.discount.toString(),
    deliveryTiyin: result.delivery.toString(),
    prepayTiyin: result.prepay.toString(),
    ...(method === "atmos_full"
      ? {
          incentiveType: settings.online_incentive.type,
          incentiveValue: settings.online_incentive.value,
        }
      : {}),
  };
}

/**
 * Server tomonda checkout kartochkalari uchun barcha ruxsat etilgan to'lov variantlarini hisoblaydi.
 */
export function computeCheckoutOptions(input: {
  offer: PricingOfferInput;
  deliveryFeeTiyin: Tiyin;
  paymentSettings: unknown;
  atmosConnected?: boolean;
}): CheckoutOptionsResult {
  const settings = parsePaymentSettings(input.paymentSettings);
  const atmosEnabled = input.atmosConnected ?? true;
  const hasAtmos = settings.methods.includes("atmos");
  const hasCod = settings.methods.includes("cod");

  const atmosFull = hasAtmos
    ? toOptionSummary(
        "atmos_full",
        calculateOrderPricing({
          offer: input.offer,
          deliveryFeeTiyin: input.deliveryFeeTiyin,
          paymentSettings: settings,
          method: "atmos_full",
        }),
        settings,
        atmosEnabled,
      )
    : null;

  const atmosPrepay =
    hasAtmos && settings.prepay.enabled
      ? toOptionSummary(
          "atmos_prepay",
          calculateOrderPricing({
            offer: input.offer,
            deliveryFeeTiyin: input.deliveryFeeTiyin,
            paymentSettings: settings,
            method: "atmos_prepay",
          }),
          settings,
          atmosEnabled,
        )
      : null;

  const cod = hasCod
    ? toOptionSummary(
        "cod",
        calculateOrderPricing({
          offer: input.offer,
          deliveryFeeTiyin: input.deliveryFeeTiyin,
          paymentSettings: settings,
          method: "cod",
        }),
        settings,
      )
    : null;

  return { atmosFull, atmosPrepay, cod };
}
