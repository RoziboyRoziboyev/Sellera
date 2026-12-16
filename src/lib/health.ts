import { EXPECTED_SCHEMA_VERSION } from "@/config/schema";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";

export interface HealthSchemaStatus {
  expected: number;
  db: number | null;
  ok: boolean;
}

export interface HealthPayload {
  ok: boolean;
  db: "ok" | "error";
  schema: HealthSchemaStatus;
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
export type SchemaVersionFn = () => Promise<number | null>;

function isE2EWithoutDbEnv(): boolean {
  return (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  );
}

export async function defaultDbPing(): Promise<boolean> {
  if (isE2EWithoutDbEnv()) {
    return true;
  }

  const db = adminDb();
  const { error } = await db.from("workspaces").select("id").limit(1);
  return !error;
}

export async function defaultGetSchemaVersion(): Promise<number | null> {
  if (isE2EWithoutDbEnv()) {
    return EXPECTED_SCHEMA_VERSION;
  }

  const db = adminDb();
  const { data, error } = await db.rpc("schema_version");
  if (error || typeof data !== "number" || !Number.isFinite(data)) {
    return null;
  }
  return Math.trunc(data);
}

export async function getHealthStatus(
  pingDb: DbPingFn = defaultDbPing,
  getSchemaVersion: SchemaVersionFn = defaultGetSchemaVersion,
): Promise<{ status: 200 | 503; body: HealthPayload }> {
  const version = resolveAppVersion();
  const time = new Date().toISOString();
  const expected = EXPECTED_SCHEMA_VERSION;

  let dbOk = false;
  try {
    dbOk = await pingDb();
  } catch {
    dbOk = false;
  }

  if (!dbOk) {
    return {
      status: 503,
      body: {
        ok: false,
        db: "error",
        schema: { expected, db: null, ok: false },
        version,
        time,
      },
    };
  }

  let dbVersion: number | null = null;
  try {
    dbVersion = await getSchemaVersion();
  } catch {
    dbVersion = null;
  }

  const schemaOk = dbVersion !== null && dbVersion >= expected;
  const allOk = dbOk && schemaOk;

  return {
    status: allOk ? 200 : 503,
    body: {
      ok: allOk,
      db: "ok",
      schema: {
        expected,
        db: dbVersion,
        ok: schemaOk,
      },
      version,
      time,
    },
  };
}
