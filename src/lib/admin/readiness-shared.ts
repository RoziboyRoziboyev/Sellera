/**
 * M18: "Pilotga tayyorlik" — sof hisoblash (bazasiz, test qilinadi).
 * Chegaralar `0016` dagi `m18_stale_limits()` bilan bir xil bo'lishi shart.
 */
import { USD_RATE_MAX_AGE_DAYS, usdRateAgeDays } from "@/lib/telegram/digest";

export const STALE_CONFIRMED_HOURS = 24;
export const STALE_SHIPPED_DAYS = 7;

export type ReadinessStatus = "ok" | "warn" | "fail";

export type ReadinessCheckId =
  | "funnelActive"
  | "sellerInfo"
  | "telegramConnected"
  | "telegramDelivered"
  | "lostLeads"
  | "pixel"
  | "capi"
  | "usdRate"
  | "cabinet"
  | "testLead"
  | "staleOrders";

export interface ReadinessInput {
  activeFunnels: number;
  /** Rekvizitlari yoki qaytarish tartibi to'liq bo'lmagan faol voronkalar */
  sellerInfoMissing: number;
  telegramConnected: boolean;
  telegramDelivered7d: number;
  lostLeads7d: number;
  hasPixel: boolean;
  hasCapi: boolean;
  currency: "UZS" | "USD" | null;
  usdRateUzs: number | null;
  usdRateSetAt: string | null;
  members: number;
  deliveredLeads: number;
  staleOrders: number;
}

export interface ReadinessCheck {
  id: ReadinessCheckId;
  status: ReadinessStatus;
  /** `uz.admin.json` dagi `admin.readiness.notes.*` kaliti */
  note: string;
  params?: Record<string, string | number>;
}

export interface SellerReadiness {
  checks: ReadinessCheck[];
  problems: number;
  ready: boolean;
}

export function computeSellerReadiness(
  input: ReadinessInput,
  nowMs: number,
): SellerReadiness {
  const checks: ReadinessCheck[] = [];

  checks.push(
    input.activeFunnels > 0
      ? { id: "funnelActive", status: "ok", note: "funnelActiveOk", params: { n: input.activeFunnels } }
      : { id: "funnelActive", status: "fail", note: "funnelActiveNo" },
  );
  if (input.activeFunnels > 0) {
    checks.push(
      input.sellerInfoMissing === 0
        ? { id: "sellerInfo", status: "ok", note: "ok" }
        : { id: "sellerInfo", status: "fail", note: "sellerInfoNo", params: { n: input.sellerInfoMissing } },
    );
  }
  checks.push(
    input.telegramConnected
      ? { id: "telegramConnected", status: "ok", note: "ok" }
      : { id: "telegramConnected", status: "warn", note: "telegramConnectedNo" },
  );
  checks.push(
    input.telegramDelivered7d > 0
      ? { id: "telegramDelivered", status: "ok", note: "telegramDeliveredOk", params: { n: input.telegramDelivered7d } }
      : { id: "telegramDelivered", status: "warn", note: "telegramDeliveredNo" },
  );
  checks.push(
    input.lostLeads7d === 0
      ? { id: "lostLeads", status: "ok", note: "lostLeadsOk" }
      : { id: "lostLeads", status: "fail", note: "lostLeadsNo", params: { n: input.lostLeads7d } },
  );
  checks.push(
    input.hasPixel
      ? { id: "pixel", status: "ok", note: "ok" }
      : { id: "pixel", status: "warn", note: "pixelNo" },
  );
  checks.push(
    input.hasCapi
      ? { id: "capi", status: "ok", note: "ok" }
      : { id: "capi", status: "warn", note: "capiNo" },
  );

  if (input.currency === "USD") {
    if (input.usdRateUzs == null) {
      checks.push({ id: "usdRate", status: "fail", note: "usdRateMissing" });
    } else {
      const age = usdRateAgeDays(input.usdRateSetAt, nowMs);
      if (age == null) {
        checks.push({ id: "usdRate", status: "warn", note: "usdRateUnknownDate", params: { rate: input.usdRateUzs } });
      } else if (age > USD_RATE_MAX_AGE_DAYS) {
        checks.push({ id: "usdRate", status: "warn", note: "usdRateOld", params: { rate: input.usdRateUzs, days: age } });
      } else {
        checks.push({ id: "usdRate", status: "ok", note: "usdRateOk", params: { rate: input.usdRateUzs, days: age } });
      }
    }
  }

  checks.push(
    input.members > 0
      ? { id: "cabinet", status: "ok", note: "cabinetOk", params: { n: input.members } }
      : { id: "cabinet", status: "warn", note: "cabinetNo" },
  );
  checks.push(
    input.deliveredLeads > 0
      ? { id: "testLead", status: "ok", note: "ok" }
      : { id: "testLead", status: "warn", note: "testLeadNo" },
  );
  checks.push(
    input.staleOrders === 0
      ? { id: "staleOrders", status: "ok", note: "staleOrdersOk" }
      : { id: "staleOrders", status: "warn", note: "staleOrdersNo", params: { n: input.staleOrders } },
  );

  const problems = checks.filter((c) => c.status !== "ok").length;
  return { checks, problems, ready: problems === 0 };
}
