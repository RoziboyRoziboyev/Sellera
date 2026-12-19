import { z } from "zod";
import { tAdmin } from "@/lib/admin/i18n";
import { adminDb } from "@/lib/db/admin";
import { AppError, jsonError } from "@/lib/errors";
import { verifyBearerSecret } from "@/lib/ops/bearer";
import { OPS_HEARTBEAT_JOBS } from "@/lib/ops/heartbeat-limits";

const INT64_MAX = 9223372036854775807n;
const RUN_ID_RE = /^[1-9][0-9]{0,18}$/;

const heartbeatBodySchema = z
  .object({
    job: z.enum(OPS_HEARTBEAT_JOBS),
    status: z.enum(["success", "failure"]),
    runId: z
      .string()
      .regex(RUN_ID_RE)
      .refine((v) => RUN_ID_RE.test(v) && BigInt(v) <= INT64_MAX),
  })
  .strict();

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;

/**
 * POST /api/ops/heartbeat
 * Authorization: Bearer <OPS_HEARTBEAT_SECRET>
 * GitHub Actions (DB Backup, DB Restore Drill) ish natijasini bazaga yozadi.
 */
export async function POST(request: Request): Promise<Response> {
  if (!verifyBearerSecret(request, process.env.OPS_HEARTBEAT_SECRET)) {
    return jsonError(
      new AppError("UNAUTHORIZED", tAdmin("admin.opsHeartbeatApi.unauthorized")),
      { headers: NO_STORE_HEADERS },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonError(
      new AppError("VALIDATION", tAdmin("admin.opsHeartbeatApi.invalidBody")),
      { headers: NO_STORE_HEADERS },
    );
  }

  const parsed = heartbeatBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonError(
      new AppError("VALIDATION", tAdmin("admin.opsHeartbeatApi.invalidBody")),
      { headers: NO_STORE_HEADERS },
    );
  }

  try {
    const db = adminDb();
    const { data, error } = await db.rpc("record_ops_heartbeat", {
      p_job: parsed.data.job,
      p_status: parsed.data.status,
      p_run_id: BigInt(parsed.data.runId).toString(),
    });

    if (error) {
      console.error("[ops/heartbeat]", error.code ?? "rpc_error");
      return jsonError(
        new AppError(
          "INTERNAL",
          tAdmin("admin.opsHeartbeatApi.internalError"),
        ),
        { headers: NO_STORE_HEADERS },
      );
    }

    return new Response(
      JSON.stringify({ ok: true, changed: Boolean(data) }),
      {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          ...NO_STORE_HEADERS,
        },
      },
    );
  } catch {
    console.error("[ops/heartbeat]", "unhandled_error");
    return jsonError(
      new AppError("INTERNAL", tAdmin("admin.opsHeartbeatApi.internalError")),
      { headers: NO_STORE_HEADERS },
    );
  }
}
