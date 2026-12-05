import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * service_role bilan ishlaydigan server client.
 * FAQAT server kodida (route handler, server action, cron). Brauzerga hech qachon chiqmaydi.
 * RLS chetlab o'tiladi — shuning uchun har bir so'rovda workspace_id filtri majburiy (AGENTS.md, 5-qoida).
 */
let client: SupabaseClient | null = null;

export function adminDb(): SupabaseClient {
  if (client) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL yoki SUPABASE_SERVICE_ROLE_KEY o'rnatilmagan");
  }

  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "x-application": "sellera-server" } },
  });
  return client;
}
