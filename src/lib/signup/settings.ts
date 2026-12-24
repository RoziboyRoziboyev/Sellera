import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { adminDb } from "@/lib/db/admin";
import { isSignupFixtureMode } from "./store";

export const SIGNUP_SETTINGS_TAG = "signup-settings";
export const E2E_SIGNUP_COOKIE = "sellera_e2e_signup";

/** Bazadan to'g'ridan-to'g'ri (API uchun). Xato bo'lsa yopiq hisoblanadi. */
export async function readSignupEnabled(e2eCookie?: string): Promise<boolean> {
  if (isSignupFixtureMode()) return e2eCookie === "1";
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  ) {
    return false;
  }
  const { data, error } = await adminDb()
    .from("platform_settings")
    .select("signup_enabled")
    .eq("id", 1)
    .maybeSingle();
  return !error && data?.signup_enabled === true;
}

/** Bosh sahifa va kirish sahifasi uchun: statik kesh buzilmaydi, 60 soniyada yangilanadi. */
export async function isSignupEnabledCached(): Promise<boolean> {
  "use cache";
  cacheLife({ revalidate: 60 });
  cacheTag(SIGNUP_SETTINGS_TAG);
  try {
    return await readSignupEnabled();
  } catch {
    return false;
  }
}
