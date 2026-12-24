export const SITE_CONFIG = {
  name: "Sellera",
  siteUrl: (process.env.NEXT_PUBLIC_SITE_URL || "https://sellera.uz").replace(
    /\/+$/,
    "",
  ),
  contactTelegram: "roziboy_marketolog",
  trialPrefillText: "Assalomu alaykum! Sellera sinov davriga yozilmoqchiman.",
  sampleFunnelPath: "/shop/namuna",
  githubRepoUrl: "https://github.com/RoziboyRoziboyev/Sellera",
} as const;

export const SIGNUP_PATH = "/royxatdan-otish";

export function getTelegramContactUrl(text: string): string {
  return `https://t.me/${SITE_CONFIG.contactTelegram}?text=${encodeURIComponent(text)}`;
}

export function getTelegramTrialUrl(): string {
  return getTelegramContactUrl(SITE_CONFIG.trialPrefillText);
}

export function getGithubActionRunUrl(runId: string): string {
  return `${SITE_CONFIG.githubRepoUrl}/actions/runs/${encodeURIComponent(runId)}`;
}
