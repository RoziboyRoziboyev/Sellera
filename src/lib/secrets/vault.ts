import "server-only";
import { adminDb } from "@/lib/db/admin";

/**
 * Supabase Vault orqali sirlar (Atmos kalitlari, Meta token, CRM kalit).
 * Jadvallarda faqat secret_id saqlanadi. Sir qiymatini loglarga yozmang.
 * SQL funksiyalari: supabase/migrations/0002_vault_helpers.sql (faqat service_role).
 */

export async function createSecret(value: string, name?: string): Promise<string> {
  const { data, error } = await adminDb().rpc("app_create_secret", {
    p_secret: value,
    p_name: name ?? null,
  });
  if (error || !data) throw new Error(`Vault: sir yaratilmadi (${error?.message ?? "bo'sh javob"})`);
  return data as string;
}

export async function readSecret(secretId: string): Promise<string> {
  const { data, error } = await adminDb().rpc("app_read_secret", { p_id: secretId });
  if (error || typeof data !== "string") {
    throw new Error(`Vault: sir o'qilmadi (${error?.message ?? "topilmadi"})`);
  }
  return data;
}

/** JSON ko'rinishidagi sir (masalan Atmos: consumer_key, consumer_secret, api_key). */
export async function readJsonSecret<T>(secretId: string): Promise<T> {
  return JSON.parse(await readSecret(secretId)) as T;
}
