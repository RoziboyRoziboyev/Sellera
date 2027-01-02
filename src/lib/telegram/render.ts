import { tSeller } from "@/lib/seller/i18n";
import { describeAgentCall, type AgentCallView } from "@/lib/agent/call-view";
import {
  formatPochtaShipmentError,
  formatPochtaStatusLabel,
} from "@/lib/integrations/oson-pochta-shipments";
import {
  CANCEL_ASK_TIMEOUT_SEC,
  CANCEL_REASONS,
  getCancelReasonLabel,
} from "@/lib/orders/cancel-reasons";
import type { CustomerOrderHistory } from "@/lib/orders/history";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { getCashDueTiyin, getRefundDueTiyin } from "@/lib/orders/refund-due";
import {
  display as displayPhone,
  ERASED_CUSTOMER_NAME,
  ERASED_PHONE_DISPLAY,
  isErasedPhone,
} from "@/lib/phone";
import type { FulfillmentStatus, OrderStage, PaymentStatus } from "@/lib/orders/transitions";

export interface TelegramInlineButton {
  text: string;
  callback_data: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

export interface TelegramOrderAuditEvent {
  type: string;
  toValue: string | null;
  actor: string;
  createdAt: string;
  data?: Record<string, unknown> | null;
}

export interface TelegramOrderPochtaContext {
  connected: boolean;
  testMode: boolean;
  autoDeliver: boolean;
  cancelPending: boolean;
  shipment: {
    id: string;
    externalRef?: string | null;
    state: string;
    tracking: string | null;
    pochtaStatus: string | null;
    isTest: boolean;
    errorCode: string | null;
  } | null;
}

export type TelegramOrderAgentCallContext = AgentCallView;

export interface RenderOrderMessageInput {
  orderId: string;
  orderNumber: number;
  stage: OrderStage;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  /** `orders.status_version`: tugmalarga yoziladi */
  statusVersion: number;
  paymentMethod: string | null;
  customerName: string;
  customerPhone: string;
  productTitle: string;
  offerTitle: string | null;
  totalTiyin: bigint | string | number;
  paidTiyin?: bigint | string | number;
  manualRefundTiyin?: bigint | string | number;
  prepayTiyin?: bigint | string | number;
  discountTiyin?: bigint | string | number;
  region?: string | null;
  district?: string | null;
  address?: string | null;
  customerComment?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  createdAt: string;
  auditEvents?: TelegramOrderAuditEvent[];
  customerHistory?: CustomerOrderHistory | null;
  pochta?: TelegramOrderPochtaContext | null;
  agentCall?: TelegramOrderAgentCallContext | null;
  now?: Date | number;
}

export interface RenderedTelegramMessage {
  text: string;
  parseMode: "HTML";
  replyMarkup: TelegramInlineKeyboardMarkup;
}

const TASHKENT_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tashkent",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/**
 * Telegram HTML parse_mode uchun majburiy escape.
 * Faqat &, <, > belgilarini almashtiradi (apostrofga tegmaydi).
 */
export function escapeHtml(value: string | null | undefined): string {
  if (!value) return "";
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * HTML atribut qiymatlari (masalan href="...") uchun escape.
 */
export function escapeHtmlAttr(value: string | null | undefined): string {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

export function formatTashkentTime(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) {
    return "--:--";
  }
  return TASHKENT_TIME_FMT.format(d);
}

function getHeaderLine(input: RenderOrderMessageInput): string {
  const num = input.orderNumber;
  if (input.fulfillmentStatus === "delivered") {
    return `📬 Yetkazildi, pul olindi #${num}`;
  }
  if (input.fulfillmentStatus === "returned") {
    return `↩️ Qaytdi #${num}`;
  }
  if (input.fulfillmentStatus === "shipped") {
    return `🚚 Jo'natildi #${num}`;
  }
  if (input.stage === "placed") {
    if (input.paymentStatus === "paid") {
      return `✅ To'langan buyurtma #${num}`;
    }
    if (input.paymentStatus === "partially_paid") {
      return `💳 Predoplata buyurtma #${num}`;
    }
    if (input.paymentMethod === "cod") {
      return `📦 COD buyurtma #${num}`;
    }
    return `✅ Buyurtma #${num}`;
  }
  if (input.stage === "abandoned") {
    return `🔴 Tashlab ketilgan #${num}`;
  }
  if (input.stage === "payment_started") {
    return `💳 To'lov kutilmoqda #${num}`;
  }
  if (input.stage === "checkout_opened") {
    return `🧾 To'lov sahifasida #${num}`;
  }
  return `🟡 Yangi lid #${num}`;
}

export function buildOrderKeyboard(
  orderId: string,
  fulfillmentStatus: FulfillmentStatus,
  statusVersion: number,
  options?: {
    auditEvents?: TelegramOrderAuditEvent[];
    nowMs?: number;
    pochta?: TelegramOrderPochtaContext | null;
  },
): TelegramInlineKeyboardMarkup {
  // Tugma karta qaysi buyurtma versiyasida chizilganini olib yuradi: eskirgan kartadagi amal bajarilmaydi
  const v = `v${statusVersion}`;
  const pochta = options?.pochta ?? null;
  const hasPochtaActiveOrConnected = Boolean(
    pochta && (pochta.connected || pochta.shipment),
  );
  const ship = pochta?.shipment ?? null;

  // Item 4: sinov jo'natmasi active bo'lsa pochta_status'dan qat'i nazar "Pochtadan bekor qilish (SINOV)" chiqadi;
  // buyurtma shipped bo'lsa "Yetkazildi / Qaytdi" ham qoladi (auto_deliver yoniq bo'lsa ham).
  if (hasPochtaActiveOrConnected && ship && ship.state === "active" && ship.isTest) {
    const rows: TelegramInlineButton[][] = [];
    if (!pochta?.cancelPending) {
      rows.push([
        {
          text: "↩️ Pochtadan bekor qilish (SINOV)",
          callback_data: `pcancel:${orderId}`,
        },
      ]);
    }
    if (fulfillmentStatus === "shipped") {
      rows.push([
        { text: "📬 Yetkazildi", callback_data: `deliver:${orderId}:${v}` },
        { text: "↩️ Qaytdi", callback_data: `return:${orderId}:${v}` },
      ]);
    }
    return { inline_keyboard: rows };
  }

  if (
    fulfillmentStatus === "cancelled" ||
    fulfillmentStatus === "delivered" ||
    fulfillmentStatus === "returned"
  ) {
    return { inline_keyboard: [] };
  }

  if (hasPochtaActiveOrConnected && ship && ship.state === "creating") {
    return { inline_keyboard: [] };
  }

  if (hasPochtaActiveOrConnected && ship && ship.state === "active") {
    const pochtaStatus = ship.pochtaStatus ?? "created";
    if (pochtaStatus === "created" && fulfillmentStatus === "confirmed") {
      if (pochta?.cancelPending) {
        return { inline_keyboard: [] };
      }
      return {
        inline_keyboard: [
          [
            {
              text: ship.isTest
                ? "↩️ Pochtadan bekor qilish (SINOV)"
                : "↩️ Pochtadan bekor qilish",
              callback_data: `pcancel:${orderId}`,
            },
          ],
        ],
      };
    }
    if (fulfillmentStatus === "shipped") {
      if (pochta?.autoDeliver) {
        return { inline_keyboard: [] };
      }
      return {
        inline_keyboard: [
          [
            { text: "📬 Yetkazildi", callback_data: `deliver:${orderId}:${v}` },
            { text: "↩️ Qaytdi", callback_data: `return:${orderId}:${v}` },
          ],
        ],
      };
    }
  }

  if (fulfillmentStatus === "shipped") {
    return {
      inline_keyboard: [
        [
          { text: "📬 Yetkazildi", callback_data: `deliver:${orderId}:${v}` },
          { text: "↩️ Qaytdi", callback_data: `return:${orderId}:${v}` },
        ],
      ],
    };
  }

  // Sabab klaviaturasi faqat telegram_action va fulfillment hodisalarining ENG OXIRGISI
  // cancel_ask bo'lsa, 120 soniya ichida va holat new | confirmed bo'lsa ko'rsatiladi.
  const relevantEvents = (options?.auditEvents ?? []).filter(
    (evt) => evt.type === "telegram_action" || evt.type === "fulfillment",
  );
  const lastEvent =
    relevantEvents.length > 0
      ? relevantEvents[relevantEvents.length - 1]
      : null;
  const nowMs = options?.nowMs ?? Date.now();
  const isCancelAskActive = (() => {
    if (
      !lastEvent ||
      lastEvent.type !== "telegram_action" ||
      lastEvent.data?.action !== "cancel_ask"
    ) {
      return false;
    }
    const evtMs = Date.parse(lastEvent.createdAt);
    if (!Number.isFinite(evtMs)) return false;
    return nowMs - evtMs <= CANCEL_ASK_TIMEOUT_SEC * 1000;
  })();

  if (isCancelAskActive) {
    const firstRow = CANCEL_REASONS.slice(0, 3).map((r) => ({
      text: r.buttonText,
      callback_data: `cxr:${orderId}:${r.code}:${v}`,
    }));
    const secondRow = CANCEL_REASONS.slice(3, 5).map((r) => ({
      text: r.buttonText,
      callback_data: `cxr:${orderId}:${r.code}:${v}`,
    }));
    return {
      inline_keyboard: [
        firstRow,
        secondRow,
        [{ text: "↩️ Orqaga", callback_data: `back:${orderId}:${v}` }],
      ],
    };
  }

  if (fulfillmentStatus === "confirmed") {
    if (hasPochtaActiveOrConnected && pochta?.connected) {
      const testSuffix = pochta.testMode ? " (SINOV)" : "";
      const primaryText =
        ship?.state === "failed"
          ? `📮 Qayta urinish${testSuffix}`
          : `📮 Pochtaga berish${testSuffix}`;
      return {
        inline_keyboard: [
          [{ text: primaryText, callback_data: `pochta:${orderId}` }],
          [
            { text: "🚚 Jo'natildi", callback_data: `ship:${orderId}:${v}` },
            { text: "❌ Bekor", callback_data: `cancel:${orderId}:${v}` },
          ],
        ],
      };
    }
    return {
      inline_keyboard: [
        [
          { text: "🚚 Jo'natildi", callback_data: `ship:${orderId}:${v}` },
          { text: "❌ Bekor", callback_data: `cancel:${orderId}:${v}` },
        ],
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: "📞 Qo'ng'iroq qildim", callback_data: `call:${orderId}:${v}` },
        { text: "✅ Tasdiqlash", callback_data: `confirm:${orderId}:${v}` },
      ],
      [{ text: "❌ Bekor", callback_data: `cancel:${orderId}:${v}` }],
    ],
  };
}

export function renderOrderMessage(input: RenderOrderMessageInput): RenderedTelegramMessage {
  const lines: string[] = [];
  lines.push(`<b>${escapeHtml(getHeaderLine(input))}</b>`);
  const erased = isErasedPhone(input.customerPhone);
  lines.push(
    `👤 ${escapeHtml(erased ? ERASED_CUSTOMER_NAME : input.customerName)}`,
  );
  lines.push(
    `📞 ${escapeHtml(erased ? ERASED_PHONE_DISPLAY : displayPhone(input.customerPhone))}`,
  );

  if (!erased && input.customerHistory && input.customerHistory.total > 0) {
    const hist = input.customerHistory;
    const parts: string[] = [];
    if (hist.delivered > 0) parts.push(`📬 ${hist.delivered}`);
    if (hist.returned > 0) parts.push(`↩️ ${hist.returned}`);
    if (hist.cancelled > 0) parts.push(`❌ ${hist.cancelled}`);
    const prefix = hist.returned >= 1 ? "⚠️ " : "";
    const breakdown = parts.length > 0 ? ` (${parts.join(" · ")})` : "";
    lines.push(`${prefix}🔁 Avval: ${hist.total} ta${breakdown}`);
    if (hist.open >= 1) {
      lines.push(`⏳ Ochiq buyurtmasi bor: ${hist.open} ta`);
    }
  }

  const productDesc = input.offerTitle
    ? `${input.productTitle} · ${input.offerTitle}`
    : input.productTitle;
  lines.push(`📦 ${escapeHtml(productDesc)}`);

  const totalTiyin = parseDbTiyin(input.totalTiyin);
  const paidTiyin = parseDbTiyin(input.paidTiyin ?? 0);
  const discountTiyin = parseDbTiyin(input.discountTiyin ?? 0);
  let moneyLine = `💰 ${escapeHtml(formatMoney(totalTiyin))}`;
  const moneyNotes: string[] = [];
  if (discountTiyin > 0n) {
    moneyNotes.push(`chegirma -${formatMoney(discountTiyin)}`);
  }
  if (paidTiyin > 0n && paidTiyin < totalTiyin) {
    moneyNotes.push(`to'landi ${formatMoney(paidTiyin)}`);
    const cashDue = getCashDueTiyin({ ...input, paidTiyin });
    if (cashDue > 0n) moneyNotes.push(`qoldiq ${formatMoney(cashDue)}`);
  }
  if (moneyNotes.length > 0) {
    moneyLine += ` (${escapeHtml(moneyNotes.join(" · "))})`;
  }
  lines.push(moneyLine);

  const hasRegionAndDistrict = Boolean(
    input.region &&
      input.region.trim() &&
      input.district &&
      input.district.trim(),
  );
  const addressParts = [input.region, input.district, input.address].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
  const isOpenPlaced =
    input.stage === "placed" &&
    (input.fulfillmentStatus === "new" ||
      input.fulfillmentStatus === "confirmed");

  if (hasRegionAndDistrict) {
    lines.push(`📍 ${escapeHtml(addressParts.join(", "))}`);
  } else if (isOpenPlaced && !erased) {
    lines.push("📍 Manzil kiritilmagan");
  } else if (addressParts.length > 0) {
    lines.push(`📍 ${escapeHtml(addressParts.join(", "))}`);
  }

  if (input.customerComment && input.customerComment.trim()) {
    lines.push(`💬 ${escapeHtml(input.customerComment.trim())}`);
  }

  const primaryUtm = [input.utmSource, input.utmCampaign, input.utmContent].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
  const fallbackUtm =
    primaryUtm.length > 0
      ? primaryUtm
      : [input.utmMedium, input.utmTerm].filter((v): v is string => Boolean(v && v.trim()));
  if (fallbackUtm.length > 0) {
    lines.push(`📊 ${escapeHtml(fallbackUtm.join(" / "))}`);
  }

  lines.push(`⏰ ${formatTashkentTime(input.createdAt)}`);

  if (input.fulfillmentStatus === "confirmed") {
    lines.push("✅ Holat: Tasdiqlangan");
  } else if (input.fulfillmentStatus === "shipped") {
    lines.push("🚚 Holat: Jo'natildi");
  } else if (input.fulfillmentStatus === "delivered") {
    lines.push("📬 Holat: Yetkazildi, pul olindi");
  } else if (input.fulfillmentStatus === "returned") {
    lines.push("↩️ Holat: Qaytdi");
  } else if (input.fulfillmentStatus === "cancelled") {
    lines.push("❌ Holat: Bekor qilingan");
  }

  const refundDue = getRefundDueTiyin({
    manualRefundTiyin: input.manualRefundTiyin,
    fulfillmentStatus: input.fulfillmentStatus,
    paymentStatus: input.paymentStatus,
    paidTiyin,
  });
  const recorded = parseDbTiyin(input.manualRefundTiyin);
  if (recorded > 0n) {
    lines.push("↩️ " + escapeHtml(tSeller("seller.orderDetail.recorded", { amount: formatMoney(recorded) })));
    if (refundDue > 0n) {
      lines.push("⚠️ " + escapeHtml(tSeller("seller.orderDetail.remaining", { amount: formatMoney(refundDue) })));
    }
  } else if (refundDue > 0n) {
    lines.push(
      `⚠️ Mijoz ${escapeHtml(formatMoney(refundDue))} to'lagan. ${
        input.fulfillmentStatus === "returned"
          ? "Qaytarish shartlaringizni tekshiring"
          : "Pulni qaytaring"
      }`,
    );
  }

  for (const evt of input.auditEvents ?? []) {
    const time = formatTashkentTime(evt.createdAt);
    const actorName = escapeHtml(evt.actor.replace(/^agent:.*/, "AI agent").replace(/^(telegram|pochta):/, ""));
    if (evt.type === "telegram_action") {
      const action = evt.data?.action;
      if (action === undefined || action === "call") {
        lines.push(`📞 Qo'ng'iroq qildi: ${actorName} (${time})`);
      }
    } else if (evt.type === "fulfillment" && evt.toValue === "confirmed") {
      lines.push(`✅ Tasdiqladi: ${actorName} (${time})`);
    } else if (evt.type === "fulfillment" && evt.toValue === "shipped") {
      lines.push(`🚚 Jo'natdi: ${actorName} (${time})`);
    } else if (evt.type === "fulfillment" && evt.toValue === "delivered") {
      lines.push(`📬 Yetkazildi: ${actorName} (${time})`);
    } else if (evt.type === "fulfillment" && evt.toValue === "returned") {
      lines.push(`↩️ Qaytarildi: ${actorName} (${time})`);
    } else if (evt.type === "fulfillment" && evt.toValue === "cancelled") {
      const reasonCode =
        typeof evt.data?.reason === "string" ? evt.data.reason : null;
      const reasonLabel = getCancelReasonLabel(reasonCode);
      if (reasonLabel) {
        lines.push(
          `❌ Bekor qildi: ${actorName} — ${escapeHtml(reasonLabel)} (${time})`,
        );
      } else {
        lines.push(`❌ Bekor qildi: ${actorName} (${time})`);
      }
    }
  }

  const pochta = input.pochta ?? null;
  if (pochta && (pochta.connected || pochta.shipment) && pochta.shipment) {
    const s = pochta.shipment;
    const testLabel = s.isTest ? " (SINOV)" : "";
    if (s.state === "creating") {
      lines.push(`📮 Pochtaga yuborilmoqda…${testLabel}`);
    } else {
      if (s.tracking) {
        const statusText = formatPochtaStatusLabel(s.pochtaStatus ?? s.state);
        lines.push(
          `📮 Oson Pochta${testLabel}: <code>${escapeHtml(s.tracking)}</code> · ${escapeHtml(statusText)}`,
        );
      }
      if (pochta.cancelPending && s.state === "active") {
        lines.push("📮 Pochtadan bekor qilinmoqda…");
      }
      if (
        !s.isTest &&
        s.pochtaStatus === "delivered" &&
        input.fulfillmentStatus === "shipped"
      ) {
        if (
          s.errorCode === "partial_delivery" ||
          s.errorCode === "cod_mismatch" ||
          s.errorCode === "price_mismatch"
        ) {
          lines.push(
            "⚠️ Pochta: yetkazildi, lekin summa yoki qisman topshirish farq qildi. Pulni qo'lda tekshiring.",
          );
        } else {
          lines.push("💡 Pochta: yetkazildi. Pulni tekshirib tasdiqlang");
        }
      }
      if (s.state === "failed" && s.errorCode) {
        const errLabel = formatPochtaShipmentError(s.errorCode, s.externalRef);
        if (errLabel) {
          lines.push(`⚠️ Pochta xatosi: ${escapeHtml(errLabel)}`);
        }
      }
    }
  }

  const nowMs =
    input.now instanceof Date
      ? input.now.getTime()
      : typeof input.now === "number"
        ? input.now
        : Date.now();

  // M36: GAPI ovozli agent qatori — yakuniy buyurtmalarda ko'rsatilmaydi;
  // Tuzatish #5: decision state dan ustun.
  const isFinalFulfillment =
    input.fulfillmentStatus === "delivered" ||
    input.fulfillmentStatus === "returned" ||
    input.fulfillmentStatus === "cancelled";
  const agentCall = input.agentCall ?? null;
  if (agentCall && !erased && !isFinalFulfillment) {
    const cleanAgentText = (val: string | null | undefined): string => {
      if (!val) return "";
      const single = val.replace(/\s+/g, " ").trim();
      if (!single) return "";
      return single.length > 200 ? `${single.slice(0, 199)}…` : single;
    };

    let line = describeAgentCall(agentCall, nowMs);
    const extra = cleanAgentText(
      agentCall.decision === "refused"
        ? agentCall.heardNote
        : agentCall.decision === "callback"
          ? agentCall.callbackText
          : null,
    );
    if (extra) line += ` — ${escapeHtml(extra)}`;
    lines.push(line);
    const addr = cleanAgentText(agentCall.heardAddress);
    if (agentCall.decision === "confirmed" && addr) {
      lines.push(`📍 Agent eshitgan manzil: ${escapeHtml(addr)}`);
    }
  }


  return {
    text: lines.join("\n"),
    parseMode: "HTML",
    replyMarkup: buildOrderKeyboard(input.orderId, input.fulfillmentStatus, input.statusVersion, {
      auditEvents: input.auditEvents,
      nowMs,
      pochta,
    }),
  };
}

export function renderLateReplyMessage(input: {
  orderNumber: number;
  text: string;
}): string {
  return `<b>#${input.orderNumber}</b> — ${escapeHtml(input.text)}`;
}
