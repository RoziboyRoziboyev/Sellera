const botToken = process.env.TELEGRAM_BOT_TOKEN;
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;

async function main(): Promise<void> {
  if (!botToken) {
    throw new Error("TELEGRAM_BOT_TOKEN muhit o'zgaruvchisi topilmadi");
  }
  if (!webhookSecret || webhookSecret.length < 16) {
    throw new Error(
      "TELEGRAM_WEBHOOK_SECRET kamida 16 belgi bo'lishi kerak",
    );
  }
  if (!siteUrl || !siteUrl.startsWith("https://")) {
    throw new Error(
      `NEXT_PUBLIC_SITE_URL https:// bilan boshlanishi shart (hozirgi: ${siteUrl ?? "yo'q"})`,
    );
  }

  const webhookUrl = `${siteUrl.replace(/\/+$/, "")}/api/webhooks/telegram`;

  const setRes = await fetch(
    `https://api.telegram.org/bot${botToken}/setWebhook`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: webhookSecret,
        allowed_updates: ["message", "callback_query", "my_chat_member"],
      }),
    },
  );

  const setJson = (await setRes.json()) as {
    ok?: boolean;
    description?: string;
  };
  if (!setRes.ok || !setJson.ok) {
    throw new Error(
      `setWebhook xatosi: ${setJson.description ?? `HTTP ${setRes.status}`}`,
    );
  }

  const infoRes = await fetch(
    `https://api.telegram.org/bot${botToken}/getWebhookInfo`,
  );
  const infoJson = (await infoRes.json()) as {
    ok?: boolean;
    result?: {
      url?: string;
      pending_update_count?: number;
      last_error_message?: string;
    };
  };

  console.log("✅ Telegram webhook o'rnatildi");
  console.log(`   URL: ${infoJson.result?.url ?? webhookUrl}`);
  console.log(
    `   Navbatdagi update'lar: ${infoJson.result?.pending_update_count ?? 0}`,
  );
  if (infoJson.result?.last_error_message) {
    console.log(
      `   Oxirgi xato: ${infoJson.result.last_error_message}`,
    );
  }
}

main().catch((err) => {
  console.error("❌ Xato:", err instanceof Error ? err.message : err);
  process.exit(1);
});
