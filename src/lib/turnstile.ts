import { AppError } from "@/lib/errors";
import { t } from "@/lib/i18n";

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TIMEOUT_MS = 5000;

export interface TurnstileVerifyOptions {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export interface TurnstileVerifyResult {
  ok: true;
  skipped: boolean;
}

/**
 * Cloudflare Turnstile server-side tekshiruvi (AGENTS.md 4-qoidadan ruxsat etilgan istisno).
 * TURNSTILE_SECRET_KEY bo'sh bo'lsa:
 * - development/test da o'tkazib yuboradi;
 * - production da so'rovni rad etadi (xavfsiz default).
 */
export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp: string | null,
  options: TurnstileVerifyOptions = {},
): Promise<TurnstileVerifyResult> {
  const env = options.env ?? process.env;
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  const isProd =
    env.NODE_ENV === "production" || env.VERCEL_ENV === "production";

  if (!secret) {
    if (isProd) {
      throw new AppError("TURNSTILE_FAILED", t("errors.turnstile"));
    }
    return { ok: true, skipped: true };
  }

  const trimmedToken = token?.trim();
  if (!trimmedToken) {
    throw new AppError("TURNSTILE_FAILED", t("errors.turnstile"));
  }

  const params = new URLSearchParams();
  params.set("secret", secret);
  params.set("response", trimmedToken);
  if (remoteIp) {
    params.set("remoteip", remoteIp);
  }

  const fetchFn = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
  } catch {
    throw new AppError("TURNSTILE_FAILED", t("errors.turnstile"));
  }

  if (!response.ok) {
    throw new AppError("TURNSTILE_FAILED", t("errors.turnstile"));
  }

  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
  } | null;

  if (!body?.success) {
    throw new AppError("TURNSTILE_FAILED", t("errors.turnstile"));
  }

  return { ok: true, skipped: false };
}
