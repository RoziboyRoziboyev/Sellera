import { z } from "zod";
import { fromSoum } from "@/lib/money";
import { parsePaymentSettings } from "@/lib/orders/pricing";
import { validateMetaPixelId } from "@/lib/funnel/meta-connect";
import type { FunnelContent, PaymentSettings } from "@/lib/funnel/schema";

export const FUNNEL_STATUSES = ["draft", "active", "paused", "archived"] as const;
export type FunnelStatus = (typeof FUNNEL_STATUSES)[number];

export const RESERVED_SLUGS = new Set<string>([
  "admin",
  "api",
  "shop",
  "www",
  "sellera",
  "namuna",
  "test",
  "app",
  "auth",
  "login",
  "logout",
  "maxfiylik",
  "oferta",
  "health",
  "cron",
  "webhooks",
  "webhook",
  "robots",
  "sitemap",
  "favicon",
  "new",
  "edit",
  "settings",
  "preview",
  "content",
  "orders",
  "sellers",
  "funnels",
  "static",
  "assets",
  "_next",
]);

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateSlug(
  raw: string,
  options?: { allowReserved?: boolean },
): { ok: true; slug: string } | { ok: false; error: string } {
  const slug = raw.trim();
  if (slug.length < 2 || slug.length > 50 || !SLUG_REGEX.test(slug)) {
    return {
      ok: false,
      error:
        "Slug faqat kichik lotin harflari, raqamlar va '-' dan iborat (2–50 belgi) bo'lishi kerak",
    };
  }
  if (!options?.allowReserved && RESERVED_SLUGS.has(slug)) {
    return {
      ok: false,
      error: `Bu slug zaxiralangan so'z: "${slug}"`,
    };
  }
  return { ok: true, slug };
}

export const sellerCreateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Do'kon nomi kamida 2 ta belgi bo'lishi kerak")
      .max(80, "Do'kon nomi 80 ta belgidan oshmasin"),
    slug: z.string().trim(),
  })
  .superRefine((val, ctx) => {
    const check = validateSlug(val.slug);
    if (!check.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slug"],
        message: check.error,
      });
    }
  });

export const sellerUpdateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Do'kon nomi kamida 2 ta belgi bo'lishi kerak")
    .max(80, "Do'kon nomi 80 ta belgidan oshmasin"),
  expectedUpdatedAt: z
    .string()
    .min(1, "Sahifa holati eskirgan — sahifani yangilang"),
});

export const funnelOfferInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Paket nomi bo'sh bo'lmasin")
    .max(60, "Paket nomi 60 ta belgidan oshmasin"),
  quantity: z.coerce
    .number()
    .int("Soni butun son bo'lishi kerak")
    .min(1, "Soni kamida 1 bo'lishi kerak")
    .max(100, "Soni 100 dan oshmasin"),
  priceSoum: z.coerce
    .number()
    .int("Paket narxi butun so'mda bo'lishi kerak")
    .positive("Paket narxi 0 dan katta bo'lishi kerak"),
  badge: z
    .string()
    .trim()
    .max(40, "Nishon 40 ta belgidan oshmasin")
    .optional()
    .default(""),
  isDefault: z.boolean().default(false),
});

export const funnelSettingsInputSchema = z
  .object({
    productName: z
      .string()
      .trim()
      .min(2, "Mahsulot nomi kamida 2 ta belgi bo'lishi kerak")
      .max(120, "Mahsulot nomi 120 ta belgidan oshmasin"),
    mxikCode: z
      .string()
      .trim()
      .max(25, "MXIK kodi 25 ta raqamdan oshmasin")
      .optional()
      .default(""),
    slug: z.string().trim(),
    priceSoum: z.coerce
      .number()
      .int("Narx butun so'mda bo'lishi kerak")
      .positive("Narx 0 dan katta bo'lishi kerak"),
    oldPriceSoum: z
      .number()
      .int("Eski narx butun so'mda bo'lishi kerak")
      .positive("Eski narx 0 dan katta bo'lishi kerak")
      .nullable()
      .optional()
      .default(null),
    deliveryFeeSoum: z.coerce
      .number()
      .int("Yetkazib berish narxi butun so'mda bo'lishi kerak")
      .min(0, "Yetkazib berish narxi manfiy bo'lmasin")
      .default(0),
    abandonAfterSec: z.coerce
      .number()
      .int("Tashlab ketish vaqti butun son bo'lishi kerak")
      .min(60, "Kamida 60 soniya")
      .max(3600, "Ko'pi bilan 3600 soniya")
      .default(180),
    codEnabled: z.boolean().default(true),
    atmosEnabled: z.boolean().default(false),
    prepayEnabled: z.boolean().default(false),
    prepayAmountSoum: z.coerce
      .number()
      .int("Predoplata butun so'mda bo'lishi kerak")
      .min(0, "Predoplata manfiy bo'lmasin")
      .default(0),
    onlineIncentivePercent: z.coerce
      .number()
      .int("Onlayn chegirma foizi butun son bo'lishi kerak")
      .min(0, "Chegirma foizi 0 dan kichik bo'lmasin")
      .max(50, "Chegirma foizi 50% dan oshmasin")
      .default(0),
    offers: z
      .array(funnelOfferInputSchema)
      .min(1, "Kamida 1 ta paket bo'lishi kerak")
      .max(10, "Ko'pi bilan 10 ta paket qo'shish mumkin"),
  })
  .superRefine((val, ctx) => {
    const slugCheck = validateSlug(val.slug, { allowReserved: true });
    if (!slugCheck.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slug"],
        message: slugCheck.error,
      });
    }

    if (val.mxikCode && !/^\d{5,25}$/.test(val.mxikCode)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["mxikCode"],
        message: "MXIK kodi 5–25 ta raqamdan iborat bo'lishi kerak",
      });
    }

    if (val.oldPriceSoum !== null && val.oldPriceSoum <= val.priceSoum) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["oldPriceSoum"],
        message: "Eski narx joriy narxdan katta bo'lishi kerak",
      });
    }

    if (!val.codEnabled && !val.atmosEnabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["codEnabled"],
        message: "Kamida bitta to'lov usuli (COD yoki Atmos) yoqilgan bo'lishi kerak",
      });
    }

    if (val.prepayEnabled && val.prepayAmountSoum <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["prepayAmountSoum"],
        message: "Predoplata yoqilgan bo'lsa, summa 0 dan katta bo'lishi kerak",
      });
    }

    const defaultCount = val.offers.filter((offer) => offer.isDefault).length;
    if (defaultCount !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["offers"],
        message: "Aynan bitta paket asosiy (default) qilib tanlanishi shart",
      });
    }

    const seenQuantities = new Set<number>();
    for (const offer of val.offers) {
      if (seenQuantities.has(offer.quantity)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["offers"],
          message: `Paketlar soni takrorlanmasin (quantity=${offer.quantity})`,
        });
        break;
      }
      seenQuantities.add(offer.quantity);
    }
  });

export type FunnelSettingsInput = z.infer<typeof funnelSettingsInputSchema>;

export function buildPaymentSettingsFromForm(input: {
  codEnabled: boolean;
  atmosEnabled: boolean;
  prepayEnabled: boolean;
  prepayAmountSoum: number;
  onlineIncentivePercent: number;
}): PaymentSettings {
  const methods: ("atmos" | "cod")[] = [];
  if (input.atmosEnabled) methods.push("atmos");
  if (input.codEnabled) methods.push("cod");

  const prepayTiyin =
    input.prepayEnabled && input.prepayAmountSoum > 0
      ? Number(fromSoum(input.prepayAmountSoum))
      : 0;

  return parsePaymentSettings({
    methods,
    prepay: {
      enabled: input.prepayEnabled && prepayTiyin > 0,
      type: "fixed",
      value: prepayTiyin,
    },
    online_incentive:
      input.onlineIncentivePercent > 0
        ? { type: "percent", value: input.onlineIncentivePercent }
        : { type: "none", value: 0 },
  });
}

const LOCAL_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Toshkent mahalliy vaqti (`YYYY-MM-DDTHH:mm`, UTC+05:00) → UTC ISO satrga.
 * Server yoki brauzer vaqt zonasiga bog'liq emas.
 */
export function tashkentLocalInputToUtcIso(raw: string): string {
  const trimmed = raw.trim();
  const match = LOCAL_DATETIME_REGEX.exec(trimmed);
  if (!match) {
    throw new Error("Tugash vaqti noto'g'ri formatda (YYYY-MM-DDTHH:mm)");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");

  // Kalendar oshib ketishini (masalan 2026-02-31) tekshirish uchun UTC ms solishtiramiz
  const checkUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const checkDate = new Date(checkUtc);
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() + 1 !== month ||
    checkDate.getUTCDate() !== day ||
    checkDate.getUTCHours() !== hour ||
    checkDate.getUTCMinutes() !== minute
  ) {
    throw new Error("Tugash vaqti haqiqiy sana emas");
  }

  // UTC+05:00 ni ayirib UTC vaqtini olamiz
  const utcMs = checkUtc - 5 * 60 * 60 * 1000;
  return new Date(utcMs).toISOString();
}

/**
 * UTC ISO satr → `<input type="datetime-local">` uchun Toshkent mahalliy vaqti (`YYYY-MM-DDTHH:mm`).
 */
export function utcIsoToTashkentLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const tashkentMs = parsed.getTime() + 5 * 60 * 60 * 1000;
  return new Date(tashkentMs).toISOString().slice(0, 16);
}

export interface FunnelActivationReadiness {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function checkFunnelActivationReadiness(input: {
  content: Pick<FunnelContent, "headline" | "images">;
  priceTiyin: string | number | bigint;
  offers: { is_default: boolean }[];
  paymentSettings: PaymentSettings;
  atmosConnected: boolean;
  telegramConnected: boolean;
  pixelConnected?: boolean;
}): FunnelActivationReadiness {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input.content.headline.trim()) {
    errors.push("Sarlavha (headline) to'ldirilmagan");
  }

  const priceVal = BigInt(input.priceTiyin);
  if (priceVal <= 0n) {
    errors.push("Mahsulot narxi 0 dan katta bo'lishi kerak");
  }

  if (input.offers.length === 0) {
    errors.push("Kamida 1 ta paket (offer) bo'lishi kerak");
  } else if (!input.offers.some((offer) => offer.is_default)) {
    errors.push("Asosiy (default) paket tanlanmagan");
  }

  if (input.paymentSettings.methods.includes("atmos") && !input.atmosConnected) {
    errors.push(
      "Atmos integratsiyasi ulanmagan holda Atmos to'lovi yoqilgan — avval sozlamalarda o'chiring yoki Atmos'ni ulang",
    );
  }

  if (input.content.images.length === 0) {
    errors.push("Kamida 1 ta rasm yuklanishi kerak");
  }

  if (!input.telegramConnected) {
    warnings.push("Telegram guruh ulanmagan — lidlar Telegram'ga bormaydi");
  }

  if (input.pixelConnected === false) {
    warnings.push(
      "Meta Pixel ulanmagan, reklama optimizatsiyasi ishlamaydi",
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

export const metaConnectFormSchema = z
  .object({
    pixelId: z.string().trim().optional().default(""),
    currency: z.enum(["UZS", "USD"]).optional(),
    usdRateUzs: z
      .union([z.number(), z.string(), z.null(), z.undefined()])
      .optional()
      .transform((val) => {
        if (val === null || val === undefined) return null;
        const s = String(val).trim();
        if (!s) return null;
        const n = Number(s);
        return Number.isFinite(n) ? n : NaN;
      }),
    capiToken: z.string().trim().optional().default(""),
  })
  .superRefine((val, ctx) => {
    if (val.pixelId) {
      try {
        validateMetaPixelId(val.pixelId);
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pixelId"],
          message:
            err instanceof Error
              ? err.message
              : "META_PIXEL_ID noto'g'ri formatda: faqat 14–17 xonali raqam bo'lishi kerak",
        });
      }
    }

    if (val.currency === "USD") {
      if (
        val.usdRateUzs === null ||
        !Number.isFinite(val.usdRateUzs) ||
        val.usdRateUzs <= 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["usdRateUzs"],
          message: "USD tanlanganda musbat kurs kiritish majburiy",
        });
      }
    } else if (
      val.usdRateUzs !== null &&
      (!Number.isFinite(val.usdRateUzs) || val.usdRateUzs <= 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["usdRateUzs"],
        message: "USD kursi musbat son bo'lishi kerak",
      });
    }

    if (
      !val.pixelId &&
      !val.capiToken &&
      !val.currency &&
      val.usdRateUzs === null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pixelId"],
        message:
          "Kamida bitta sozlama kiriting: Pixel ID, valyuta yoki CAPI token",
      });
    }
  });

export type MetaConnectFormInput = z.input<typeof metaConnectFormSchema>;
