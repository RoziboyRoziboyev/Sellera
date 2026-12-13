import { z } from "zod";
import { normalize as normalizePhone } from "@/lib/phone";

export const ADMIN_PERIODS = ["today", "7d", "30d"] as const;
export type AdminPeriod = (typeof ADMIN_PERIODS)[number];

export const ORDER_STAGES = [
  "lead_captured",
  "checkout_opened",
  "payment_started",
  "placed",
  "abandoned",
] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];

export const PAYMENT_STATUSES = [
  "unpaid",
  "partially_paid",
  "paid",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const FULFILLMENT_STATUSES = [
  "new",
  "confirmed",
  "shipped",
  "delivered",
  "returned",
  "cancelled",
] as const;
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];

export const adminPeriodSchema = z.enum(ADMIN_PERIODS);

export function parseAdminPeriod(raw: unknown): AdminPeriod {
  const parsed = adminPeriodSchema.safeParse(raw);
  return parsed.success ? parsed.data : "7d";
}

export const adminOrderNumberSchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}$/)
  .transform((val) => Number(val))
  .refine((val) => Number.isSafeInteger(val) && val > 0, {
    message: "Buyurtma raqami musbat butun son bo'lishi kerak",
  });

const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidYmdDate(value: string): boolean {
  if (!YMD_REGEX.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

const optionalYmdSchema = z
  .string()
  .trim()
  .refine(isValidYmdDate, { message: "Sana YYYY-MM-DD formatida bo'lishi kerak" })
  .optional();

export const adminOrdersFilterSchema = z.object({
  workspace: z.string().trim().uuid().optional(),
  stage: z.enum(ORDER_STAGES).optional(),
  payment_status: z.enum(PAYMENT_STATUSES).optional(),
  fulfillment_status: z.enum(FULFILLMENT_STATUSES).optional(),
  from: optionalYmdSchema,
  to: optionalYmdSchema,
  q: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export type AdminOrdersFilters = z.infer<typeof adminOrdersFilterSchema>;

function singleParam(val: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(val) ? val[0] : val;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * URL query parametrlaridan buyurtma filtrlarini xavfsiz o'qiydi (noto'g'ri ixtiyoriy maydonlar e'tiborsiz qoladi).
 */
export function parseAdminOrdersSearchParams(
  raw: Record<string, string | string[] | undefined>,
): AdminOrdersFilters {
  const workspaceRaw = singleParam(raw.workspace);
  const stageRaw = singleParam(raw.stage);
  const paymentRaw = singleParam(raw.payment_status);
  const fulfillmentRaw = singleParam(raw.fulfillment_status);
  const fromRaw = singleParam(raw.from);
  const toRaw = singleParam(raw.to);
  const qRaw = singleParam(raw.q);
  const pageRaw = singleParam(raw.page);

  const candidate = {
    workspace: z.string().uuid().safeParse(workspaceRaw).success
      ? workspaceRaw
      : undefined,
    stage: z.enum(ORDER_STAGES).safeParse(stageRaw).success
      ? stageRaw
      : undefined,
    payment_status: z.enum(PAYMENT_STATUSES).safeParse(paymentRaw).success
      ? paymentRaw
      : undefined,
    fulfillment_status: z.enum(FULFILLMENT_STATUSES).safeParse(fulfillmentRaw)
      .success
      ? fulfillmentRaw
      : undefined,
    from: fromRaw && isValidYmdDate(fromRaw) ? fromRaw : undefined,
    to: toRaw && isValidYmdDate(toRaw) ? toRaw : undefined,
    q: qRaw ? qRaw.slice(0, 64) : undefined,
    page: pageRaw ?? "1",
  };

  const parsed = adminOrdersFilterSchema.safeParse(candidate);
  if (parsed.success) {
    return parsed.data;
  }
  return { page: 1 };
}

export type OrderSearchQuery =
  | { kind: "none" }
  | { kind: "phone"; phone: string }
  | { kind: "number"; number: number }
  | { kind: "unmatched" };

/**
 * Qidiruv satrini telefon (phone.ts) yoki buyurtma raqamiga ajratadi.
 */
export function parseOrderSearchQuery(
  raw: string | undefined,
): OrderSearchQuery {
  const trimmed = raw?.trim();
  if (!trimmed) return { kind: "none" };

  const phoneRes = normalizePhone(trimmed);
  if (phoneRes.ok) {
    return { kind: "phone", phone: phoneRes.phone };
  }

  const stripped = trimmed.replace(/^#/, "").trim();
  const numParsed = adminOrderNumberSchema.safeParse(stripped);
  if (numParsed.success) {
    return { kind: "number", number: numParsed.data };
  }

  return { kind: "unmatched" };
}
