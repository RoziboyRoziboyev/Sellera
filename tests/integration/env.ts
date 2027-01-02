import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

/** Faqat mahalliy sinov qiymatlari: haqiqiy Supabase loyihasiga aloqasi yo'q. */
export const APP_PORT = 3100;
export const STACK_PORT = 54330;
export const REST_PORT = 54331;
/** Hamma server faqat shu kompyuterdan ochiladi: bir xil Wi-Fi'dagi odam kira olmaydi. */
export const HOST = "127.0.0.1";
export const APP_URL = `http://${HOST}:${APP_PORT}`;
export const STACK_URL = `http://${HOST}:${STACK_PORT}`;
export const DB_NAME = "sellera_integration";
export const PG_URL = process.env.INTEGRATION_PG_URL ?? "postgresql://postgres:postgres@localhost:5432/postgres";
export const DB_URL = (() => {
  const url = new URL(PG_URL);
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Integratsiya sinovi faqat mahalliy Postgres'da ishlaydi: baza har safar o'chiriladi");
  }
  if (url.search) throw new Error("INTEGRATION_PG_URL da qo'shimcha parametr bo'lmasin: u boshqa serverga burishi mumkin");
  url.pathname = `/${DB_NAME}`;
  return url.toString();
})();
export const JWT_SECRET = "integration-only-secret-0123456789abcdef";
export const CRON_SECRET = "integration-cron-secret-0123456789";
export const ADMIN_EMAIL = "admin@integration.test";
export const PASSWORD = "integration-password";

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function signJwt(claims: Record<string, unknown>): string {
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ exp: 4102444800, ...claims })}`;
  return `${body}.${createHmac("sha256", JWT_SECRET).update(body).digest("base64url")}`;
}

export const SERVICE_KEY = signJwt({ role: "service_role" });
export const ANON_KEY = signJwt({ role: "anon" });

export const appEnv: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: STACK_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  NEXT_PUBLIC_SITE_URL: APP_URL,
  CRON_SECRET,
  ADMIN_EMAILS: ADMIN_EMAIL,
  TELEGRAM_BOT_TOKEN: "integration-bot-token",
  TELEGRAM_BOT_USERNAME: "integration_bot",
  TELEGRAM_WEBHOOK_SECRET: "integration-webhook-secret-0123456789",
  NEXT_TELEMETRY_DISABLED: "1",
};

/** Sinov serverlariga o'tadigan tizim o'zgaruvchilari. Qolgani (kalitlar, DSN'lar) o'tmaydi. */
const SYSTEM_KEYS = ["PATH", "HOME", "USER", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TMP", "TEMP", "CI", "SystemRoot", "APPDATA"];
/** `next start` o'zi o'qiydigan fayllar */
export const NEXT_ENV_FILES = [".env", ".env.local", ".env.production", ".env.production.local"];

/**
 * Toza muhit: terminalda yoki `.env.local` da turgan production kaliti sinovga tushmaydi.
 * Next `.env*` ni o'zi o'qiydi, lekin oldindan berilgan qiymatni (bo'shini ham) o'zgartirmaydi,
 * shuning uchun u yerdagi har bir begona kalit bo'sh qilib beriladi.
 */
export function isolatedEnv(
  own: Record<string, string>,
  source: Record<string, string | undefined> = process.env,
  files: string[] = NEXT_ENV_FILES,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of SYSTEM_KEYS) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const match of readFileSync(file, "utf8").matchAll(/^\s*(?:export\s+)?([\w.-]+)\s*[=:]/gm)) {
      env[match[1]] = "";
    }
  }
  return { ...env, ...own };
}
