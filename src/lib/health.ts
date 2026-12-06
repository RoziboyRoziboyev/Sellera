import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";

export interface HealthPayload {
  ok: boolean;
  db: "ok" | "error";
  version: string;
  time: string;
}

export function resolveAppVersion(): string {
  const sha =
    process.env.VERCEL_GIT_COMMIT_SHA?.trim() ||
    process.env.GIT_COMMIT_SHA?.trim();
  return sha ? sha.slice(0, 7) : "dev";
}

export type DbPingFn = () => Promise<boolean>;

export async function defaultDbPing(): Promise<boolean> {
  if (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return true;
  }

  const db = adminDb();
  const { error } = await db.from("workspaces").select("id").limit(1);
  return !error;
}

export async function getHealthStatus(
  pingDb: DbPingFn = defaultDbPing,
): Promise<{ status: 200 | 503; body: HealthPayload }> {
  const version = resolveAppVersion();
  const time = new Date().toISOString();

  try {
    const dbOk = await pingDb();
    if (dbOk) {
      return {
        status: 200,
        body: { ok: true, db: "ok", version, time },
      };
    }
  } catch {
    // Ichki xato matni yoki sirlar hech qachon tashqariga chiqarilmaydi
  }

  return {
    status: 503,
    body: { ok: false, db: "error", version, time },
  };
}
