import { z } from "zod";

const safeUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) =>
      value.startsWith("https://") ||
      value.startsWith("http://") ||
      value.startsWith("/"),
    { message: "URL https://, http:// yoki / bilan boshlanishi kerak" },
  );

export const countdownSchema = z.object({
  enabled: z.boolean().default(false),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional().default(null),
});

export const stockBadgeSchema = z.object({
  enabled: z.boolean().default(false),
});

export const benefitItemSchema = z.object({
  title: z.string().trim().min(1),
  text: z.string().trim().min(1),
});

export const reviewItemSchema = z.object({
  name: z.string().trim().min(1),
  text: z.string().trim().min(1),
  image: safeUrlSchema.nullable().optional().default(null),
  verified: z.boolean().optional().default(false),
  rating: z.number().int().min(1).max(5).nullable().optional().default(null),
});

export const faqItemSchema = z.object({
  q: z.string().trim().min(1),
  a: z.string().trim().min(1),
});

/**
 * docs/MVP.md 3.1-bo'lim: funnels.content JSON sxemasi
 */
export const funnelContentSchema = z.object({
  shopName: z.string().trim().min(1).default("Sellera"),
  headline: z.string().trim().min(1),
  subheadline: z.string().trim().optional().default(""),
  images: z.array(safeUrlSchema).default([]),
  videoUrl: safeUrlSchema.nullable().optional().default(null),
  countdown: countdownSchema.default({ enabled: false, endsAt: null }),
  stockBadge: stockBadgeSchema.default({ enabled: false }),
  benefits: z.array(benefitItemSchema).default([]),
  reviews: z.array(reviewItemSchema).default([]),
  faq: z.array(faqItemSchema).default([]),
  ctaText: z.string().trim().min(1).default("Buyurtma berish"),
  deliveryInfo: z.string().trim().optional().default(""),
  privacyUrl: safeUrlSchema.optional().default("/maxfiylik"),
});

export type FunnelContent = z.infer<typeof funnelContentSchema>;

/**
 * docs/MVP.md 3.2-bo'lim: funnels.payment_settings JSON sxemasi
 */
export const paymentSettingsSchema = z.object({
  methods: z.array(z.enum(["atmos", "cod"])).default(["atmos", "cod"]),
  prepay: z
    .object({
      enabled: z.boolean().default(true),
      type: z.enum(["fixed", "percent"]).default("fixed"),
      value: z.number().int().nonnegative().default(5000000),
    })
    .default({ enabled: true, type: "fixed", value: 5000000 }),
  online_incentive: z
    .object({
      type: z.enum(["percent", "fixed", "free_delivery", "none"]).default("percent"),
      value: z.number().int().nonnegative().default(10),
    })
    .default({ type: "percent", value: 10 }),
});

export type PaymentSettings = z.infer<typeof paymentSettingsSchema>;

export function parseFunnelContent(
  raw: unknown,
  fallbackHeadline: string,
  fallbackShopName: string,
): FunnelContent {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  return funnelContentSchema.parse({
    shopName: fallbackShopName,
    headline: fallbackHeadline,
    ...input,
  });
}
