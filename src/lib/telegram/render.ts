import { format as formatMoney, parseDbTiyin } from "@/lib/money";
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

export interface RenderOrderMessageInput {
  orderId: string;
  orderNumber: number;
  stage: OrderStage;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  paymentMethod: string | null;
  customerName: string;
  customerPhone: string;
  productTitle: string;
  offerTitle: string | null;
  totalTiyin: bigint | string | number;
  paidTiyin?: bigint | string | number;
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
): TelegramInlineKeyboardMarkup {
  if (
    fulfillmentStatus === "cancelled" ||
    fulfillmentStatus === "delivered" ||
    fulfillmentStatus === "returned"
  ) {
    return { inline_keyboard: [] };
  }
  if (fulfillmentStatus === "shipped") {
    return {
      inline_keyboard: [
        [
          { text: "📬 Yetkazildi", callback_data: `deliver:${orderId}` },
          { text: "↩️ Qaytdi", callback_data: `return:${orderId}` },
        ],
      ],
    };
  }
  if (fulfillmentStatus === "confirmed") {
    return {
      inline_keyboard: [
        [
          { text: "🚚 Jo'natildi", callback_data: `ship:${orderId}` },
          { text: "❌ Bekor", callback_data: `cancel:${orderId}` },
        ],
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: "📞 Qo'ng'iroq qildim", callback_data: `call:${orderId}` },
        { text: "✅ Tasdiqlash", callback_data: `confirm:${orderId}` },
      ],
      [{ text: "❌ Bekor", callback_data: `cancel:${orderId}` }],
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
    moneyNotes.push(`qoldiq ${formatMoney(totalTiyin - paidTiyin)}`);
  }
  if (moneyNotes.length > 0) {
    moneyLine += ` (${escapeHtml(moneyNotes.join(" · "))})`;
  }
  lines.push(moneyLine);

  const addressParts = [input.region, input.district, input.address].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
  if (addressParts.length > 0) {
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

  for (const evt of input.auditEvents ?? []) {
    const time = formatTashkentTime(evt.createdAt);
    const actorName = escapeHtml(evt.actor.replace(/^telegram:/, ""));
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
      lines.push(`❌ Bekor qildi: ${actorName} (${time})`);
    }
  }

  return {
    text: lines.join("\n"),
    parseMode: "HTML",
    replyMarkup: buildOrderKeyboard(input.orderId, input.fulfillmentStatus),
  };
}

export function renderLateReplyMessage(input: {
  orderNumber: number;
  text: string;
}): string {
  return `<b>#${input.orderNumber}</b> — ${escapeHtml(input.text)}`;
}
