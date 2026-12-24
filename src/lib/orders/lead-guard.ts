import { adminDb } from "@/lib/db/admin";
import { hitPostgresRateLimit } from "@/lib/rate-limit";

/**
 * Lid himoyasi jurnali: robot tekshiruvidan o'tmay qabul qilingan yoki rad etilgan
 * lid urinishlari `webhook_logs` ga (`provider = 'lead_guard'`) yoziladi.
 * Avval bunday xaridorlar izsiz yo'qolardi. Ism, telefon va IP yozilmaydi.
 * Tozalash: run_data_retention() ("boshqa" provider, 90 kun).
 */
export const LEAD_GUARD_PROVIDER = "lead_guard";

export type LeadGuardCode =
  | "accepted:no_token"
  | "accepted:verify_failed"
  | "rejected:ip_limit"
  | "rejected:unverified_ip_limit"
  | "rejected:unverified_funnel_limit"
  | "rejected:phone_limit"
  | "rejected:funnel_inactive"
  | "rejected:offer_not_found"
  | "rejected:subscription_inactive"
  | "rejected:internal";

const LOG_WINDOW_SEC = 60;
const LOG_MAX_PER_WINDOW = 60;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Jurnal yozilmasa ham lid oqimi to'xtamaydi: hech qachon xato otmaydi. */
export async function recordLeadGuard(
  code: LeadGuardCode,
  ctx: {
    funnelId?: unknown;
    workspaceId?: string | null;
    orderId?: string | null;
  } = {},
): Promise<void> {
  try {
    // Bot hujumi bazani to'ldirmasin
    const allowed = await hitPostgresRateLimit(
      "leadguard:log",
      LOG_WINDOW_SEC,
      LOG_MAX_PER_WINDOW,
    );
    if (!allowed) return;

    const funnelId =
      typeof ctx.funnelId === "string" && UUID_REGEX.test(ctx.funnelId)
        ? ctx.funnelId
        : null;
    const { error } = await adminDb()
      .from("webhook_logs")
      .insert({
        provider: LEAD_GUARD_PROVIDER,
        workspace_id: ctx.workspaceId ?? null,
        body: { funnel_id: funnelId, order_id: ctx.orderId ?? null },
        error: code,
      });
    if (error) {
      console.error(`[lead-guard] ${code} yozilmadi: ${error.message}`);
    }
  } catch (err) {
    console.error(
      `[lead-guard] ${code} yozilmadi:`,
      err instanceof Error ? err.message : "Noma'lum xato",
    );
  }
}

export interface LeadGuardSummary {
  ok: boolean;
  accepted24h: number;
  rejected24h: number;
  accepted7d: number;
  rejected7d: number;
  reasons7d: { code: string; count: number }[];
}

export function summarizeLeadGuard(
  rows: readonly { error: unknown; received_at: unknown }[],
  nowMs: number,
): LeadGuardSummary {
  const summary: LeadGuardSummary = {
    ok: true,
    accepted24h: 0,
    rejected24h: 0,
    accepted7d: 0,
    rejected7d: 0,
    reasons7d: [],
  };
  const reasons = new Map<string, number>();
  for (const row of rows) {
    const code = String(row.error ?? "");
    const accepted = code.startsWith("accepted:");
    if (!accepted && !code.startsWith("rejected:")) continue;
    const isRecent =
      nowMs - Date.parse(String(row.received_at)) <= 24 * 3600 * 1000;
    if (accepted) {
      summary.accepted7d += 1;
      if (isRecent) summary.accepted24h += 1;
    } else {
      summary.rejected7d += 1;
      if (isRecent) summary.rejected24h += 1;
    }
    reasons.set(code, (reasons.get(code) ?? 0) + 1);
  }
  summary.reasons7d = [...reasons]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count);
  return summary;
}
