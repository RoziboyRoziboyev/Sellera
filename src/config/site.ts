export const SITE_CONFIG = {
  name: "Sellera",
  siteUrl: (process.env.NEXT_PUBLIC_SITE_URL || "https://sellera.uz").replace(
    /\/+$/,
    "",
  ),
  contactTelegram: "roziboy_marketolog",
  trialPrefillText: "Assalomu alaykum! Sellera sinov davriga yozilmoqchiman.",
  sampleFunnelPath: "/shop/test-mahsulot",
} as const;

export function getTelegramTrialUrl(): string {
  return `https://t.me/${SITE_CONFIG.contactTelegram}?text=${encodeURIComponent(SITE_CONFIG.trialPrefillText)}`;
}
