/**
 * M18: kunlik xulosa xabarlari (sof funksiyalar, tugmasiz, HTML parse_mode).
 * Payload `enqueue_daily_digests` (0016) dan keladi. Shaxsiy ma'lumot yo'q — faqat sonlar va buyurtma raqamlari.
 */

const UZ_MONTHS = [
  "yanvar",
  "fevral",
  "mart",
  "aprel",
  "may",
  "iyun",
  "iyul",
  "avgust",
  "sentabr",
  "oktabr",
  "noyabr",
  "dekabr",
];

/** Meta USD kursi shu kundan eski bo'lsa ogohlantiriladi (tayyorlik kartasi bilan bir xil). */
export const USD_RATE_MAX_AGE_DAYS = 7;

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function numList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => Number(v)).filter((v) => Number.isFinite(v));
}

/** "2026-12-14" -> "14-dekabr" */
export function formatUzDay(isoDate: unknown): string {
  if (typeof isoDate !== "string") return "?";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return escapeHtml(isoDate);
  const month = UZ_MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])}-${month}` : escapeHtml(isoDate);
}

function orderList(numbers: number[], more: number): string {
  const head = numbers.map((n) => `#${n}`).join(", ");
  return more > 0 ? `${head} va yana ${more} ta` : head;
}

export function renderDailyDigest(payload: Record<string, unknown>): string {
  const lines: string[] = [];
  lines.push(
    `📊 Kecha (${formatUzDay(payload.date)}): lid ${num(payload.leads)} · COD ${num(payload.cod)} · onlayn/predoplata ${num(payload.online)}`,
  );
  lines.push(
    `🚚 Jo'natildi ${num(payload.shipped)} · ✅ Yetkazildi ${num(payload.delivered)} · ↩️ Qaytdi ${num(payload.returned)}`,
  );

  const vykup =
    payload.vykup && typeof payload.vykup === "object"
      ? (payload.vykup as Record<string, unknown>)
      : {};
  const vDel = num(vykup.delivered);
  const vRet = num(vykup.returned);
  if (vDel + vRet === 0) {
    lines.push("Vykup (30 kun): hali ma'lumot yo'q");
  } else {
    const pct = Math.round((vDel * 100) / (vDel + vRet));
    lines.push(`Vykup (30 kun): ${pct}% (yetkazildi ${vDel} / qaytdi ${vRet})`);
  }

  const staleConfirmed = numList(payload.stale_confirmed);
  const staleShipped = numList(payload.stale_shipped);
  const moreConfirmed = num(payload.stale_confirmed_more);
  const moreShipped = num(payload.stale_shipped_more);

  if (staleConfirmed.length > 0 || staleShipped.length > 0) {
    lines.push("");
    if (staleConfirmed.length > 0) {
      lines.push(
        `⏳ Tasdiqlangan, lekin 24 soatdan beri jo'natilmagan: ${orderList(staleConfirmed, moreConfirmed)}`,
      );
    }
    if (staleShipped.length > 0) {
      lines.push(
        `⏳ Jo'natilgan, 7 kundan beri yakunlanmagan: ${orderList(staleShipped, moreShipped)}`,
      );
    }
    lines.push("Har biri uchun buyurtma xabarida tugmani bosing.");
  }

  return lines.join("\n");
}

/** Kurs sanasidan beri o'tgan to'liq kunlar; sana yo'q/noto'g'ri bo'lsa null. */
export function usdRateAgeDays(setAt: unknown, nowMs: number): number | null {
  if (typeof setAt !== "string" || !setAt) return null;
  const t = Date.parse(setAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((nowMs - t) / 86_400_000));
}

export function renderOpsDigest(
  payload: Record<string, unknown>,
  nowMs: number = Date.now(),
): string {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const lines = [`🗓 Sellera — kecha (${formatUzDay(payload.date)})`];

  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const slug = escapeHtml(typeof r.slug === "string" ? r.slug : "?");
    const warnings: string[] = [];
    if (r.tg_connected !== true) warnings.push("Telegram ulanmagan");
    if (r.currency === "USD") {
      if (r.has_usd_rate !== true) {
        warnings.push("USD kursi yo'q");
      } else {
        const age = usdRateAgeDays(r.usd_rate_set_at, nowMs);
        if (age == null) warnings.push("USD kursi sanasi noma'lum");
        else if (age > USD_RATE_MAX_AGE_DAYS) warnings.push(`USD kursi ${age} kun eski`);
      }
    }
    const base = `${slug}: lid ${num(r.leads)} · yo'qolgan ${num(r.tg_lost)} · osilgan ${num(r.stale)}`;
    lines.push(warnings.length ? `${base} · ⚠️ ${warnings.join(", ")}` : base);
  }

  return lines.join("\n");
}
