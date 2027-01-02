import { getGithubActionRunUrl, SITE_CONFIG } from "@/config/site";
import { tAdmin } from "@/lib/admin/i18n";
import {
  createTelegramClient,
  isMessageGone,
  TELEGRAM_TIMEOUT_MS,
  TelegramApiError,
  type TelegramClient,
} from "@/lib/integrations/telegram";
import {
  BACKUP_MAX_HOURS,
  DRILL_MAX_HOURS,
} from "@/lib/ops/heartbeat-limits";
import { DB_WARN_MB } from "@/lib/ops/hygiene-limits";
import type { CustomerOrderHistory } from "@/lib/orders/history";
import type {
  FulfillmentStatus,
  OrderStage,
  PaymentStatus,
} from "@/lib/orders/transitions";
import {
  renderLateReplyMessage,
  renderOrderMessage,
  type TelegramOrderAgentCallContext,
  type TelegramOrderAuditEvent,
  type TelegramOrderPochtaContext,
} from "@/lib/telegram/render";
import { renderDailyDigest, renderOpsDigest } from "@/lib/telegram/digest";
import { tSeller } from "@/lib/seller/i18n";

export const SUPPORTED_OUTBOX_TOPICS = [
  "telegram.send",
  "telegram.edit",
  "telegram.reply",
  "capi.send",
] as const;

export type SupportedOutboxTopic = (typeof SUPPORTED_OUTBOX_TOPICS)[number];

export interface OutboxRow {
  id: number;
  workspace_id: string;
  topic: string;
  order_id: string | null;
  payload: Record<string, unknown>;
  dedupe_key: string | null;
  status: string;
  attempts: number;
  next_attempt_at: string;
  locked_until: string | null;
  last_error: string | null;
  created_at: string;
}

export interface TelegramOrderBundle {
  workspace: {
    id: string;
    telegramChatId: number | null;
  };
  order: {
    id: string;
    workspaceId: string;
    number: number;
    stage: OrderStage;
    paymentStatus: PaymentStatus;
    fulfillmentStatus: FulfillmentStatus;
    statusVersion: number;
    paymentMethod: string | null;
    totalTiyin: string | number | bigint;
    paidTiyin: string | number | bigint;
    manualRefundTiyin?: string | number | bigint;
    prepayTiyin: string | number | bigint;
    discountTiyin: string | number | bigint;
    customerName: string;
    customerPhone: string;
    region: string | null;
    district: string | null;
    address: string | null;
    customerComment: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    utmContent: string | null;
    utmTerm: string | null;
    telegramMessageId: number | null;
    createdAt: string;
  };
  productTitle: string;
  offerTitle: string | null;
  auditEvents: TelegramOrderAuditEvent[];
  customerHistory?: CustomerOrderHistory | null;
  pochta?: TelegramOrderPochtaContext | null;
  agentCall?: TelegramOrderAgentCallContext | null;
  sendOutboxStatus: string | null;
}

export interface AccessReminderTarget {
  shopName: string;
  isTrial: boolean;
  accessUntil: string | null;
  blocked: boolean;
  ownerTelegramId: number | null;
  groupChatId: number | null;
}

export interface TelegramHandlerStore {
  getWorkspaceChatId?(workspaceId: string): Promise<number | null>;
  getOpsChatId?(): Promise<number | null>;
  getAccessReminderTarget?(
    workspaceId: string,
  ): Promise<AccessReminderTarget | null>;
  getOrderBundle(
    workspaceId: string,
    orderId: string,
  ): Promise<TelegramOrderBundle | null>;
  setTelegramMessageId(
    workspaceId: string,
    orderId: string,
    messageId: number,
  ): Promise<void>;
  /** Yangi karta yuborish huquqi: bir vaqtda bitta ishchiga. `null` — boshqasi yuboryapti. */
  lockCardSend(orderId: string): Promise<(() => Promise<void>) | null>;
}

export interface TelegramHandlerDeps {
  store: TelegramHandlerStore;
  telegram?: TelegramClient;
  now?: () => number;
  /** Ishchi shu paytgacha tugashi kerak (ms). Undan keyin javob kutadigan so'rov boshlanmaydi. */
  deadlineMs?: number;
}

export type OutboxHandlerResult =
  | { outcome: "done"; note?: string }
  | {
      outcome: "retry";
      error: string;
      retryAfterSec?: number;
      countAttempt?: boolean;
      forceDead?: boolean;
      /** Bazaga yozilmaydi: qator qulfi o'zi tugaydi va keyingi ishchi uni o'sha urinish soni bilan oladi. */
      leaveLocked?: boolean;
    };

const MAX_DEFER_MS = 24 * 60 * 60 * 1000;
const DEFER_RETRY_AFTER_SEC = 5;
/** Karta yuborilayotganda buyurtma yana o'zgarsa shuncha marta qayta tahrirlanadi, qolgani navbatga. */
const CARD_SYNC_ROUNDS = 3;
/** Bitta xabar ishchini shundan ko'p band qilmaydi: navbatda boshqa do'konlar ham bor. */
const ROW_BUDGET_MS = 30_000;
const EDIT_MIN_BUDGET_MS = 5_000;
const BUDGET_RETRY_AFTER_SEC = 10;
const SAVE_ID_TRIES = 3;

/** Xato emas: ish keyinga qoldi, urinish sanalmaydi. */
class PutBackError extends Error {
  constructor(
    message: string,
    readonly retryAfterSec: number,
  ) {
    super(message);
  }
}

/**
 * So'rovni faqat javobini kutishga vaqt yetsa boshlaydi. Yangi xabar yarmida uzilsa, yetib borgan-bormaganini
 * bilib bo'lmaydi va qayta yuborish takror karta ochadi, shuning uchun unga to'liq kutish vaqti kerak.
 * Tahrirni takrorlash xavfsiz: uni qolgan vaqt bilan cheklasa bo'ladi.
 */
function withDeadline(client: TelegramClient, deadlineMs: number, now: () => number): TelegramClient {
  const outOfTime = () => new PutBackError("Ishchining vaqti tugadi, xabar keyingi navbatga qoldi", BUDGET_RETRY_AFTER_SEC);
  return {
    answerCallbackQuery: (params) => client.answerCallbackQuery(params),
    async sendMessage(params) {
      if (deadlineMs - now() < TELEGRAM_TIMEOUT_MS) throw outOfTime();
      return client.sendMessage(params);
    },
    async editMessageText(params) {
      const left = deadlineMs - now();
      if (left < EDIT_MIN_BUDGET_MS) throw outOfTime();
      if (left >= TELEGRAM_TIMEOUT_MS) return client.editMessageText(params);
      try {
        return await client.editMessageText({ ...params, timeoutMs: left });
      } catch (err) {
        // Qisqartirilgan kutish tugadi: Telegram aybdor emas, urinish sanalmaydi
        if (err instanceof TelegramApiError && err.kind === "transient" && now() >= deadlineMs - 100) throw outOfTime();
        throw err;
      }
    },
  };
}

function toRenderInput(bundle: TelegramOrderBundle, nowMs: number) {
  return {
    orderId: bundle.order.id,
    orderNumber: bundle.order.number,
    stage: bundle.order.stage,
    paymentStatus: bundle.order.paymentStatus,
    fulfillmentStatus: bundle.order.fulfillmentStatus,
    statusVersion: bundle.order.statusVersion,
    paymentMethod: bundle.order.paymentMethod,
    customerName: bundle.order.customerName,
    customerPhone: bundle.order.customerPhone,
    productTitle: bundle.productTitle,
    offerTitle: bundle.offerTitle,
    totalTiyin: bundle.order.totalTiyin,
    paidTiyin: bundle.order.paidTiyin,
    manualRefundTiyin: bundle.order.manualRefundTiyin,
    prepayTiyin: bundle.order.prepayTiyin,
    discountTiyin: bundle.order.discountTiyin,
    region: bundle.order.region,
    district: bundle.order.district,
    address: bundle.order.address,
    customerComment: bundle.order.customerComment,
    utmSource: bundle.order.utmSource,
    utmMedium: bundle.order.utmMedium,
    utmCampaign: bundle.order.utmCampaign,
    utmContent: bundle.order.utmContent,
    utmTerm: bundle.order.utmTerm,
    createdAt: bundle.order.createdAt,
    auditEvents: bundle.auditEvents,
    customerHistory: bundle.customerHistory ?? null,
    pochta: bundle.pochta ?? null,
    agentCall: bundle.agentCall ?? null,
    now: nowMs,
  };
}

function mapTelegramError(err: unknown): OutboxHandlerResult {
  if (err instanceof PutBackError) {
    return { outcome: "retry", error: err.message, retryAfterSec: err.retryAfterSec, countAttempt: false, leaveLocked: true };
  }
  if (err instanceof TelegramApiError) {
    if (err.kind === "not_modified") {
      return { outcome: "done", note: "not_modified" };
    }
    if (err.kind === "rate_limit") {
      return {
        outcome: "retry",
        error: err.description,
        retryAfterSec: err.retryAfterSec ?? 5,
        countAttempt: false,
      };
    }
    if (err.kind === "permanent") {
      return {
        outcome: "retry",
        error: err.description,
        countAttempt: true,
        forceDead: true,
      };
    }
    return {
      outcome: "retry",
      error: err.description,
      countAttempt: true,
    };
  }
  return {
    outcome: "retry",
    error: err instanceof Error ? err.message : "Noma'lum Telegram xatosi",
    countAttempt: true,
  };
}

function isOverDeferLimit(row: Pick<OutboxRow, "created_at">, nowMs: number): boolean {
  const createdMs = Date.parse(row.created_at);
  return Number.isFinite(createdMs) && nowMs - createdMs >= MAX_DEFER_MS;
}

function deferOrExpire(row: OutboxRow, nowMs: number): OutboxHandlerResult {
  if (isOverDeferLimit(row, nowMs)) {
    return {
      outcome: "retry",
      error: "message_id kutish muddati tugadi",
      countAttempt: false,
      forceDead: true,
    };
  }
  return {
    outcome: "retry",
    error: "telegram_message_id kutilmoqda",
    retryAfterSec: DEFER_RETRY_AFTER_SEC,
    countAttempt: false,
  };
}

function isSendTerminalOrMissing(sendStatus: string | null): boolean {
  return sendStatus === "done" || sendStatus === "dead" || sendStatus === null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatOpsDelay(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r === 0 ? `${m} daq` : `${m} daq ${r} s`;
}

export function renderOpsAlertMessage(
  payload: Record<string, unknown>,
  siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://sellera.uz",
): string {
  const base = siteUrl.replace(/\/+$/, "");
  const alert = typeof payload.alert === "string" ? payload.alert : "unknown";
  const shopSlug = escapeHtml(
    typeof payload.shop_slug === "string" ? payload.shop_slug : "noma'lum",
  );
  const orderNumber =
    typeof payload.order_number === "number" ||
    typeof payload.order_number === "string"
      ? Number(payload.order_number)
      : null;
  const orderLink =
    orderNumber && Number.isFinite(orderNumber)
      ? `${base}/admin/orders/${orderNumber}`
      : `${base}/admin/health`;

  if (alert === "lost_lead") {
    return `⚠️ Yo'qolgan lid #${orderNumber ?? "?"} (${shopSlug}) — Telegram guruhga yetmadi\n${orderLink}`;
  }
  if (alert === "outbox_dead") {
    const topic = escapeHtml(
      typeof payload.topic === "string" ? payload.topic : "unknown",
    );
    const attempts =
      typeof payload.attempts === "number" ? payload.attempts : 0;
    return `🔴 Outbox dead: ${topic}, ${attempts} urinish (${shopSlug})\n${orderLink}`;
  }
  if (alert === "abandon_slow") {
    const delaySec =
      typeof payload.delay_sec === "number" ? payload.delay_sec : 0;
    return `🐢 Tashlab ketilgan lid #${orderNumber ?? "?"} Telegram'ga ${formatOpsDelay(delaySec)} da keldi (me'yor 4 daq)\n${orderLink}`;
  }
  if (alert === "seller_page_live") {
    const slug = escapeHtml(
      typeof payload.funnel_slug === "string" ? payload.funnel_slug : "",
    );
    return `🆕 Sotuvchi yangi sahifa yoqdi (${shopSlug})\n${base}/shop/${slug}\nTekshirish: ${base}/admin/sellers/${shopSlug}`;
  }
  if (alert === "summary") {
    const remaining =
      typeof payload.remaining === "number" ? payload.remaining : 0;
    return `⚠️ Yana ${remaining} ta muammo — ${base}/admin/pilot`;
  }
  if (alert === "price_mismatch") {
    const actionLabel =
      payload.action === "confirm"
        ? "Tasdiqlash bosilganda"
        : "Yetkazildi bosilganda";
    return `⚠️ Summa mos kelmadi — #${orderNumber ?? "?"} (${shopSlug}). ${actionLabel} bazada summa invarianti buzildi, buyurtma o'zgarmadi. RUNBOOK: PRICE_MISMATCH.`;
  }
  if (alert === "pochta_price_mismatch") {
    return `⚠️ Oson Pochta summa/qisman topshirish farqi — #${orderNumber ?? "?"} (${shopSlug}). Buyurtma delivered qilinmadi, qo'lda tekshiring.\n${orderLink}`;
  }
  if (alert === "pochta_ref_mismatch") {
    return `⚠️ Oson Pochta external_ref tafovuti — #${orderNumber ?? "?"} (${shopSlug}). Mavjud jo'natma mos kelmadi, qo'lda tekshiring.\n${orderLink}`;
  }
  if (alert === "pochta_outcome_conflict") {
    return `⚠️ Oson Pochta yakuniy holat ziddiyati — #${orderNumber ?? "?"} (${shopSlug}). Buyurtma va pochta yakuni farq qildi.\n${orderLink}`;
  }
  if (alert === "pochta_remote_not_found") {
    return `⚠️ Oson Pochta jo'natmasi topilmadi (404) — #${orderNumber ?? "?"} (${shopSlug}).\n${orderLink}`;
  }
  if (alert === "pochta_test_mismatch") {
    return `⚠️ Oson Pochta sinov rejimi tafovuti (is_test) — #${orderNumber ?? "?"} (${shopSlug}). Buyurtma o'zgarmadi.\n${orderLink}`;
  }
  if (alert === "job_failed") {
    const jobKey =
      payload.job === "db_backup" || payload.job === "db_restore_drill"
        ? payload.job
        : null;
    const jobLabel = escapeHtml(
      jobKey
        ? tAdmin(`admin.opsAlerts.jobs.${jobKey}`)
        : typeof payload.job === "string"
          ? payload.job
          : "noma'lum",
    );
    const rawRunId =
      typeof payload.run_id === "number" || typeof payload.run_id === "string"
        ? String(payload.run_id)
        : "";
    const validRunId = /^[1-9][0-9]{0,18}$/.test(rawRunId) ? rawRunId : null;
    const headline = tAdmin("admin.opsAlerts.jobFailed", {
      job: jobLabel,
      runId: validRunId ?? "?",
    });
    const runLine = validRunId ? `\n${getGithubActionRunUrl(validRunId)}` : "";
    return `${headline}${runLine}\n${base}/admin/health`;
  }
  if (alert === "backup_stale" || alert === "drill_stale") {
    const isBackup = alert === "backup_stale";
    const hours =
      typeof payload.hours_since === "number" &&
      Number.isFinite(payload.hours_since)
        ? Math.max(0, Math.floor(payload.hours_since))
        : 0;
    const maxHours = isBackup ? BACKUP_MAX_HOURS : DRILL_MAX_HOURS;
    const hasLastSuccess =
      typeof payload.last_success_at === "string" &&
      payload.last_success_at.trim().length > 0;
    const msgKey = isBackup
      ? hasLastSuccess
        ? "admin.opsAlerts.backupStale"
        : "admin.opsAlerts.backupStaleNever"
      : hasLastSuccess
        ? "admin.opsAlerts.drillStale"
        : "admin.opsAlerts.drillStaleNever";
    return `${tAdmin(msgKey, { hours, maxHours })}\n${base}/admin/health`;
  }
  if (alert === "db_size_high") {
    const sizeMb =
      typeof payload.size_mb === "number" && Number.isFinite(payload.size_mb)
        ? Math.max(0, Math.round(payload.size_mb))
        : 0;
    const warnMb =
      typeof payload.warn_mb === "number" && Number.isFinite(payload.warn_mb)
        ? Math.max(0, Math.round(payload.warn_mb))
        : DB_WARN_MB;
    return `${tAdmin("admin.opsAlerts.dbSizeHigh", { sizeMb, warnMb })}\n${base}/admin/health`;
  }
  if (alert === "retention_stale") {
    const hours =
      typeof payload.hours_since === "number" &&
      Number.isFinite(payload.hours_since)
        ? Math.max(0, Math.floor(payload.hours_since))
        : 0;
    return `${tAdmin("admin.opsAlerts.retentionStale", { hours })}\n${base}/admin/health`;
  }
  return `⚠️ Pilot ogohlantirishi (${shopSlug})\n${base}/admin/pilot`;
}

/**
 * Muddat eslatmasi: egasining shaxsiy chatiga, u botni bloklagan bo'lsa do'kon guruhiga.
 * Navbatda turgan paytda muddat uzaytirilgan bo'lsa eslatma yuborilmaydi.
 */
async function handleAccessReminder(
  row: OutboxRow,
  deps: TelegramHandlerDeps,
): Promise<OutboxHandlerResult> {
  const target = await deps.store.getAccessReminderTarget?.(row.workspace_id);
  if (!target?.accessUntil || target.blocked) {
    return { outcome: "done", note: "skipped" };
  }
  if (Math.floor(Date.parse(target.accessUntil) / 1000) !== Number(row.payload.until)) {
    return { outcome: "done", note: "skipped" };
  }

  const days = Number(row.payload.days);
  const shop = escapeHtml(target.shopName);
  const url = `https://t.me/${SITE_CONFIG.contactTelegram}`;
  const text =
    days > 0
      ? tSeller(
          target.isTrial ? "seller.access.reminderTrial" : "seller.access.reminderPaid",
          { shop, days, url },
        )
      : tSeller("seller.access.reminderEnded", { shop, url });

  const telegram = deps.telegram ?? createTelegramClient();
  const chats = [target.ownerTelegramId, target.groupChatId].filter(
    (id): id is number => id !== null,
  );
  for (const [i, chatId] of chats.entries()) {
    try {
      await telegram.sendMessage({ chatId, text, parseMode: "HTML" });
      return { outcome: "done" };
    } catch (err) {
      const isLast = i === chats.length - 1;
      if (isLast || !(err instanceof TelegramApiError && err.kind === "permanent")) {
        return mapTelegramError(err);
      }
    }
  }
  return { outcome: "done", note: "skipped" };
}

/** 0027 dagi outbox_complete va qayta navbatga qo'yish triggeri shu belgiga qaraydi. */
export const TELEGRAM_NO_CHAT_NOTE = "no_chat";

/**
 * Kartani yuboradi yoki tahrirlaydi, keyin buyurtmani qayta o'qiydi. Bitta karta uchun ikki worker parallel
 * ishlashi mumkin va sekin tarmoqdagi eski tahrir yangisidan keyin yetib kelib, uni bosib qo'yadi. Har kim o'z
 * yozuvidan keyin solishtirsa, eng oxirgi yetib kelgan ham kartani joriy holatga keltiradi.
 * Karta o'chirilgan bo'lsa ikkalasi ham yangisini ochmoqchi bo'ladi: uni faqat qulfni olgani yuboradi.
 */
async function syncOrderCard(
  first: TelegramOrderBundle,
  chatId: number,
  telegram: TelegramClient,
  store: TelegramHandlerStore,
  nowMs: number,
): Promise<OutboxHandlerResult> {
  const render = (bundle: TelegramOrderBundle) => renderOrderMessage(toRenderInput(bundle, nowMs));
  let card = render(first);
  let messageId = first.order.telegramMessageId;

  for (let round = 0; round < CARD_SYNC_ROUNDS; round += 1) {
    let edited = false;
    if (messageId != null) {
      // Idempotentlik: karta allaqachon yuborilgan bo'lsa, qayta yubormay tahrirlaymiz.
      try {
        await telegram.editMessageText({ chatId, messageId, ...card });
        edited = true;
      } catch (err) {
        if (!isMessageGone(err)) throw err;
      }
    }
    if (!edited) {
      const unlock = await store.lockCardSend(first.order.id);
      if (!unlock) throw new PutBackError("Kartani boshqa ishchi yuboryapti", DEFER_RETRY_AFTER_SEC);
      try {
        // Qulfni kutguncha boshqa ishchi yangi karta ochgan bo'lishi mumkin: endi o'shani tahrirlaymiz
        const current = await store.getOrderBundle(first.workspace.id, first.order.id);
        if (!current || current.workspace.telegramChatId !== chatId) return { outcome: "done" };
        const currentId = current.order.telegramMessageId;
        if (currentId != null && currentId !== messageId) {
          messageId = currentId;
          card = render(current);
          continue;
        }
        card = render(current);
        messageId = (await telegram.sendMessage({ chatId, ...card })).messageId;
        await saveMessageId(store, first, messageId);
      } finally {
        // Ochilmay qolsa 60 soniyada o'zi bo'shaydi
        await unlock().catch(() => undefined);
      }
    }

    const fresh = await store.getOrderBundle(first.workspace.id, first.order.id);
    // Guruh almashgan yoki uzilgan: bu kartani yangilashning hojati yo'q
    if (!fresh || fresh.workspace.telegramChatId !== chatId) return { outcome: "done" };
    const next = render(fresh);
    if (JSON.stringify(next) === JSON.stringify(card)) return { outcome: "done" };
    card = next;
    messageId = fresh.order.telegramMessageId ?? messageId;
  }
  throw new PutBackError("Karta yuborilayotganda buyurtma yana o'zgardi", DEFER_RETRY_AFTER_SEC);
}

/** Xabar ketdi, raqami saqlanmasa keyingi urinish takror karta ochardi: bazadagi bir lahzalik uzilishni kutamiz. */
async function saveMessageId(store: TelegramHandlerStore, bundle: TelegramOrderBundle, messageId: number): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await store.setTelegramMessageId(bundle.workspace.id, bundle.order.id, messageId);
    } catch (err) {
      if (attempt >= SAVE_ID_TRIES) throw err;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}

export async function handleTelegramOutbox(
  row: OutboxRow,
  deps: TelegramHandlerDeps,
): Promise<OutboxHandlerResult> {
  const now = deps.now ?? Date.now;
  const deadlineMs = Math.min(deps.deadlineMs ?? Infinity, now() + ROW_BUDGET_MS);
  const telegram = withDeadline(deps.telegram ?? createTelegramClient(), deadlineMs, now);
  const res = await handleTelegramRow(row, { ...deps, telegram });
  return keepOldRowAlive(row, res, now());
}

/**
 * `outbox_fail` 24 soatdan eski qatorni sanalmagan urinishda "dead" qiladi (0005): cheksiz kutishning oldini oladi.
 * Lekin navbat yetmagani yoki bitta 429 xabarni o'ldirmasligi kerak. Hamma navbat (Telegram, Meta, pochta, GAPI) shu
 * qoidadan o'tadi. Baza soati biroz oldinda bo'lishi mumkin, shuning uchun bir daqiqa zaxira bilan.
 */
export function keepOldRowAlive(row: OutboxRow, res: OutboxHandlerResult, nowMs: number): OutboxHandlerResult {
  if (res.outcome !== "retry" || res.forceDead || res.countAttempt !== false) return res;
  if (!isOverDeferLimit(row, nowMs + 60_000)) return { ...res, leaveLocked: undefined };
  // So'rov ketmagan (vaqt yetmadi, boshqa ishchi band): qator qulf tugagach o'sha urinish soni bilan qaytadi.
  if (res.leaveLocked) return res;
  // 429: xizmat haqiqatan rad etdi, bu urinish. Chegarasiga yetsa baribir to'xtaydi.
  return { ...res, countAttempt: true };
}

async function handleTelegramRow(
  row: OutboxRow,
  deps: TelegramHandlerDeps,
): Promise<OutboxHandlerResult> {
  if (row.topic === "telegram.send" && row.payload?.kind === "test") {
    if (!deps.store.getWorkspaceChatId) {
      return {
        outcome: "retry",
        error: "getWorkspaceChatId store metodi mavjud emas",
        countAttempt: false,
        forceDead: true,
      };
    }

    const telegram = deps.telegram ?? createTelegramClient();
    try {
      const chatId = await deps.store.getWorkspaceChatId(row.workspace_id);
      if (chatId == null) {
        return { outcome: "done", note: "skipped" };
      }
      await telegram.sendMessage({
        chatId,
        text: "✅ Sellera Telegram guruh ulandi! Test xabar muvaffaqiyatli keldi.",
        parseMode: "HTML",
      });
      return { outcome: "done" };
    } catch (err) {
      return mapTelegramError(err);
    }
  }

  if (row.topic === "telegram.send" && row.payload?.kind === "access_reminder") {
    return handleAccessReminder(row, deps);
  }

  if (row.topic === "telegram.send" && row.payload?.kind === "daily_digest") {
    // Guruh ulanmagan bo'lsa darhol skipped: eskirgan xulosani kutishdan foyda yo'q.
    if (!deps.store.getWorkspaceChatId) {
      return { outcome: "done", note: "skipped" };
    }
    const telegram = deps.telegram ?? createTelegramClient();
    try {
      const chatId = await deps.store.getWorkspaceChatId(row.workspace_id);
      if (chatId == null) {
        return { outcome: "done", note: "skipped" };
      }
      await telegram.sendMessage({
        chatId,
        text: renderDailyDigest(row.payload),
        parseMode: "HTML",
      });
      return { outcome: "done" };
    } catch (err) {
      return mapTelegramError(err);
    }
  }

  if (row.topic === "telegram.send" && row.payload?.kind === "ops_digest") {
    if (!deps.store.getOpsChatId) {
      return { outcome: "done", note: "skipped" };
    }
    const telegram = deps.telegram ?? createTelegramClient();
    try {
      const opsChatId = await deps.store.getOpsChatId();
      if (opsChatId == null) {
        return { outcome: "done", note: "skipped" };
      }
      await telegram.sendMessage({
        chatId: opsChatId,
        text: renderOpsDigest(row.payload, (deps.now ?? Date.now)()),
        parseMode: "HTML",
      });
      return { outcome: "done" };
    } catch (err) {
      return mapTelegramError(err);
    }
  }

  if (row.topic === "telegram.send" && row.payload?.kind === "ops_alert") {
    if (!deps.store.getOpsChatId) {
      return { outcome: "done", note: "skipped" };
    }
    const telegram = deps.telegram ?? createTelegramClient();
    try {
      const opsChatId = await deps.store.getOpsChatId();
      if (opsChatId == null) {
        return { outcome: "done", note: "skipped" };
      }
      await telegram.sendMessage({
        chatId: opsChatId,
        text: renderOpsAlertMessage(row.payload),
        parseMode: "HTML",
      });
      return { outcome: "done" };
    } catch (err) {
      return mapTelegramError(err);
    }
  }

  const orderId =
    row.order_id ??
    (typeof row.payload?.order_id === "string" ? row.payload.order_id : null);

  if (!orderId) {
    return {
      outcome: "retry",
      error: "Outbox yozuvida order_id yo'q",
      countAttempt: false,
      forceDead: true,
    };
  }

  const bundle = await deps.store.getOrderBundle(row.workspace_id, orderId);
  if (!bundle) {
    return {
      outcome: "retry",
      error: "Buyurtma yoki workspace topilmadi",
      countAttempt: false,
      forceDead: true,
    };
  }

  const chatId = bundle.workspace.telegramChatId;
  const nowMs = (deps.now ?? Date.now)();
  // Guruh ixtiyoriy: ulanmagan bo'lsa buyurtma kabinetda boshqariladi. Keyin ulansa,
  // oxirgi 24 soatdagi ochiq lidlarni 0027 triggeri navbatga qaytaradi.
  if (chatId == null) return { outcome: "done", note: TELEGRAM_NO_CHAT_NOTE };

  const telegram = deps.telegram ?? createTelegramClient();

  try {
    if (row.topic === "telegram.send" || row.topic === "telegram.edit") {
      if (
        row.topic === "telegram.edit" &&
        bundle.order.telegramMessageId == null &&
        !isSendTerminalOrMissing(bundle.sendOutboxStatus)
      ) {
        return deferOrExpire(row, nowMs);
      }
      return await syncOrderCard(bundle, chatId, telegram, deps.store, nowMs);
    }

    if (row.topic === "telegram.reply") {
      const rawText =
        typeof row.payload?.text === "string" && row.payload.text.trim()
          ? row.payload.text
          : "Buyurtmada yangi o'zgarish";
      const replyText = renderLateReplyMessage({
        orderNumber: bundle.order.number,
        text: rawText,
      });

      if (bundle.order.telegramMessageId != null) {
        await telegram.sendMessage({
          chatId,
          text: replyText,
          parseMode: "HTML",
          replyToMessageId: bundle.order.telegramMessageId,
        });
        return { outcome: "done" };
      }

      if (isSendTerminalOrMissing(bundle.sendOutboxStatus)) {
        await telegram.sendMessage({
          chatId,
          text: replyText,
          parseMode: "HTML",
        });
        return { outcome: "done" };
      }

      return deferOrExpire(row, nowMs);
    }

    return {
      outcome: "retry",
      error: `Qo'llab-quvvatlanmaydigan mavzu: ${row.topic}`,
      countAttempt: false,
    };
  } catch (err) {
    return mapTelegramError(err);
  }
}
