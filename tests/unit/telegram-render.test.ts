import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  escapeHtmlAttr,
  formatTashkentTime,
  renderLateReplyMessage,
  renderOrderMessage,
  type RenderOrderMessageInput,
} from "@/lib/telegram/render";

function baseOrder(
  overrides: Partial<RenderOrderMessageInput> = {},
): RenderOrderMessageInput {
  return {
    orderId: "11111111-1111-4111-8111-111111111111",
    orderNumber: 1042,
    stage: "lead_captured",
    paymentStatus: "unpaid",
    fulfillmentStatus: "new",
    statusVersion: 0,
    paymentMethod: null,
    customerName: "Alisher Karimov",
    customerPhone: "998901234567",
    productTitle: "Ultra Watch 9",
    offerTitle: "2 + 1 sovg'a",
    totalTiyin: "39800000",
    utmSource: "fb",
    utmCampaign: "Watch_Dekabr",
    utmContent: "video_3",
    createdAt: "2026-12-06T09:35:00.000Z",
    ...overrides,
  };
}

describe("telegram render & HTML escaping", () => {
  it("escapes only &, <, > and keeps apostrophes intact", () => {
    expect(escapeHtml("O'zbekiston <test> & \"qo'shtirnoq\"")).toBe(
      "O'zbekiston &lt;test&gt; &amp; \"qo'shtirnoq\"",
    );
    expect(escapeHtmlAttr('a="b" & <c>')).toBe("a=&quot;b&quot; &amp; &lt;c&gt;");
  });

  it("formats time in Asia/Tashkent (+05:00)", () => {
    expect(formatTashkentTime("2026-12-06T09:35:00.000Z")).toBe("14:35");
  });

  it("escapes customer XSS input and renders money/phone/UTM", () => {
    const msg = renderOrderMessage(
      baseOrder({
        customerName: "Bobur <script>alert('xss')</script> & Co",
        address: "<b>Ko'cha</b> 12",
      }),
    );

    expect(msg.parseMode).toBe("HTML");
    expect(msg.text).toContain("<b>🟡 Yangi lid #1042</b>");
    expect(msg.text).toContain(
      "👤 Bobur &lt;script&gt;alert('xss')&lt;/script&gt; &amp; Co",
    );
    expect(msg.text).not.toContain("<script>");
    expect(msg.text).toContain("📞 +998 90 123 45 67");
    expect(msg.text).toContain("📦 Ultra Watch 9 · 2 + 1 sovg'a");
    expect(msg.text).toContain("💰 398 000 so'm");
    expect(msg.text).toContain("📍 &lt;b&gt;Ko'cha&lt;/b&gt; 12");
    expect(msg.text).toContain("📊 fb / Watch_Dekabr / video_3");
    expect(msg.text).toContain("⏰ 14:35");
  });

  it("picks correct emojis for every stage and payment status", () => {
    expect(
      renderOrderMessage(baseOrder({ stage: "checkout_opened" })).text,
    ).toContain("🧾 To'lov sahifasida #1042");
    const abandonedMsg = renderOrderMessage(
      baseOrder({ stage: "abandoned", fulfillmentStatus: "new" }),
    );
    expect(abandonedMsg.text).toContain("🔴 Tashlab ketilgan #1042");
    expect(abandonedMsg.replyMarkup.inline_keyboard).toHaveLength(2);
    expect(abandonedMsg.replyMarkup.inline_keyboard[0]).toHaveLength(2);
    expect(abandonedMsg.replyMarkup.inline_keyboard[1]).toHaveLength(1);
    expect(
      renderOrderMessage(
        baseOrder({ stage: "placed", paymentStatus: "paid" }),
      ).text,
    ).toContain("✅ To'langan buyurtma #1042");
    expect(
      renderOrderMessage(
        baseOrder({
          stage: "placed",
          paymentStatus: "partially_paid",
          paidTiyin: "5000000",
        }),
      ).text,
    ).toContain("💳 Predoplata buyurtma #1042");
    expect(
      renderOrderMessage(
        baseOrder({ stage: "placed", paymentMethod: "cod" }),
      ).text,
    ).toContain("📦 COD buyurtma #1042");
  });

  it("renders inline keyboard buttons by fulfillment_status", () => {
    const newMsg = renderOrderMessage(baseOrder({ fulfillmentStatus: "new" }));
    expect(newMsg.replyMarkup.inline_keyboard).toEqual([
      [
        {
          text: "📞 Qo'ng'iroq qildim",
          callback_data: "call:11111111-1111-4111-8111-111111111111:v0",
        },
        {
          text: "✅ Tasdiqlash",
          callback_data: "confirm:11111111-1111-4111-8111-111111111111:v0",
        },
      ],
      [
        {
          text: "❌ Bekor",
          callback_data: "cancel:11111111-1111-4111-8111-111111111111:v0",
        },
      ],
    ]);

    const confirmedMsg = renderOrderMessage(
      baseOrder({
        fulfillmentStatus: "confirmed",
        auditEvents: [
          {
            type: "telegram_action",
            toValue: "new",
            actor: "telegram:Alisher",
            createdAt: "2026-12-06T09:37:00.000Z",
          },
          {
            type: "fulfillment",
            toValue: "confirmed",
            actor: "telegram:Dilshod <boss>",
            createdAt: "2026-12-06T09:38:00.000Z",
          },
        ],
      }),
    );
    expect(confirmedMsg.replyMarkup.inline_keyboard).toEqual([
      [
        {
          text: "🚚 Jo'natildi",
          callback_data: "ship:11111111-1111-4111-8111-111111111111:v0",
        },
        {
          text: "❌ Bekor",
          callback_data: "cancel:11111111-1111-4111-8111-111111111111:v0",
        },
      ],
    ]);
    expect(confirmedMsg.text).toContain("📞 Qo'ng'iroq qildi: Alisher (14:37)");
    expect(confirmedMsg.text).toContain(
      "✅ Tasdiqladi: Dilshod &lt;boss&gt; (14:38)",
    );

    const cancelledMsg = renderOrderMessage(
      baseOrder({ fulfillmentStatus: "cancelled" }),
    );
    expect(cancelledMsg.replyMarkup.inline_keyboard).toEqual([]);
  });

  it("renders late reply message cleanly", () => {
    expect(
      renderLateReplyMessage({
        orderNumber: 1042,
        text: "🚨 Xaridor o'zi <COD> rasmiylashtirdi",
      }),
    ).toBe("<b>#1042</b> — 🚨 Xaridor o'zi &lt;COD&gt; rasmiylashtirdi");
  });
});
