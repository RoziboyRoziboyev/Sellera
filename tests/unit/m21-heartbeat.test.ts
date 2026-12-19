import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKUP_MAX_HOURS,
  DRILL_MAX_HOURS,
  evaluateHeartbeatStatus,
} from "@/lib/ops/heartbeat-limits";
import { renderOpsAlertMessage } from "@/lib/outbox/handlers/telegram";

const rpcMock = vi.fn<
  (
    fn: string,
    params: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>
>();

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    rpc: rpcMock,
  }),
}));

vi.mock("@/lib/health", () => ({
  getHealthStatus: vi.fn().mockResolvedValue({
    status: 200,
    body: {
      ok: true,
      db: "ok",
      schema: { expected: 17, db: 17, ok: true },
      version: "abc1234",
      time: "2026-12-19T08:00:00Z",
    },
  }),
}));

import { POST } from "@/app/api/ops/heartbeat/route";
import { getAdminHealth } from "@/lib/admin/queries";

function makeReq(
  body: unknown,
  opts: { auth?: string | null; rawBody?: string } = {},
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (opts.auth !== null) {
    headers.authorization = opts.auth ?? "Bearer test-hb-secret";
  }
  return new Request("https://sellera.uz/api/ops/heartbeat", {
    method: "POST",
    headers,
    body: opts.rawBody !== undefined ? opts.rawBody : JSON.stringify(body),
  });
}

describe("M21 — POST /api/ops/heartbeat", () => {
  const prevSecret = process.env.OPS_HEARTBEAT_SECRET;
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  beforeEach(() => {
    process.env.OPS_HEARTBEAT_SECRET = "test-hb-secret";
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ data: true, error: null });
    errSpy.mockClear();
  });

  afterEach(() => {
    if (prevSecret === undefined) {
      delete process.env.OPS_HEARTBEAT_SECRET;
    } else {
      process.env.OPS_HEARTBEAT_SECRET = prevSecret;
    }
  });

  it("returns 401 when OPS_HEARTBEAT_SECRET env is missing", async () => {
    delete process.env.OPS_HEARTBEAT_SECRET;
    const res = await POST(
      makeReq({ job: "db_backup", status: "success", runId: "12345" }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("returns 401 when bearer token is missing or wrong", async () => {
    const r1 = await POST(
      makeReq(
        { job: "db_backup", status: "success", runId: "12345" },
        { auth: null },
      ),
    );
    expect(r1.status).toBe(401);
    expect(r1.headers.get("cache-control")).toBe("no-store");

    const r2 = await POST(
      makeReq(
        { job: "db_backup", status: "success", runId: "12345" },
        { auth: "Bearer wrong-secret" },
      ),
    );
    expect(r2.status).toBe(401);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid JSON, extra field, and invalid runId values", async () => {
    const badJson = await POST(makeReq(null, { rawBody: "{bad" }));
    expect(badJson.status).toBe(400);
    expect(badJson.headers.get("cache-control")).toBe("no-store");

    const extraField = await POST(
      makeReq({
        job: "db_backup",
        status: "success",
        runId: "123",
        extra: "nope",
      }),
    );
    expect(extraField.status).toBe(400);

    for (const badRunId of [
      "abc",
      "0",
      "0123",
      "-5",
      "12345678901234567890", // 20 digits
      "9223372036854775808", // INT64_MAX + 1
    ]) {
      const res = await POST(
        makeReq({ job: "db_backup", status: "success", runId: badRunId }),
      );
      expect(res.status).toBe(400);
    }

    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("calls record_ops_heartbeat with exact parameters and returns { ok: true, changed }", async () => {
    rpcMock.mockResolvedValueOnce({ data: false, error: null });

    const res = await POST(
      makeReq({
        job: "db_restore_drill",
        status: "failure",
        runId: "50461971470",
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const json = await res.json();
    expect(json).toEqual({ ok: true, changed: false });
    expect(rpcMock).toHaveBeenCalledWith("record_ops_heartbeat", {
      p_job: "db_restore_drill",
      p_status: "failure",
      p_run_id: "50461971470",
    });
  });

  it("returns 500 without leaking internal DB error message when RPC fails", async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "secret internal postgres detail", code: "XX000" },
    });

    const res = await POST(
      makeReq({ job: "db_backup", status: "success", runId: "999" }),
    );
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).not.toContain("secret internal postgres detail");
    expect(text).not.toContain("postgres");
  });
});

describe("M21 — SQL <-> TS heartbeat limits consistency", () => {
  it("0017_m21_ops_heartbeats.sql m21_heartbeat_limits() matches TS constants", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase",
      "migrations",
      "0017_m21_ops_heartbeats.sql",
    );
    const sql = readFileSync(sqlPath, "utf8");
    const fnMatch =
      /create\s+or\s+replace\s+function\s+public\.m21_heartbeat_limits\(\)[\s\S]*?as\s+\$\$([\s\S]*?)\$\$/i.exec(
        sql,
      );
    expect(fnMatch).not.toBeNull();
    const selectMatch = /select\s+(\d+)\s*,\s*(\d+)/i.exec(fnMatch?.[1] ?? "");
    expect(selectMatch).not.toBeNull();
    expect(Number(selectMatch?.[1])).toBe(BACKUP_MAX_HOURS);
    expect(Number(selectMatch?.[2])).toBe(DRILL_MAX_HOURS);
  });
});

describe("M21 — evaluateHeartbeatStatus", () => {
  const baseMs = Date.parse("2026-12-19T12:00:00Z");

  it("handles ok, stale (boundary), failed, and missing states", () => {
    expect(evaluateHeartbeatStatus(null, 30, baseMs)).toBe("missing");
    expect(
      evaluateHeartbeatStatus(
        { lastStatus: "success", lastSuccessAt: null },
        30,
        baseMs,
      ),
    ).toBe("missing");
    expect(
      evaluateHeartbeatStatus(
        {
          lastStatus: "failure",
          lastSuccessAt: new Date(baseMs - 1000).toISOString(),
        },
        30,
        baseMs,
      ),
    ).toBe("failed");
    expect(
      evaluateHeartbeatStatus(
        {
          lastStatus: "success",
          lastSuccessAt: new Date(baseMs - 30 * 3600 * 1000).toISOString(),
        },
        30,
        baseMs,
      ),
    ).toBe("ok");
    expect(
      evaluateHeartbeatStatus(
        {
          lastStatus: "success",
          lastSuccessAt: new Date(baseMs - (30 * 3600 * 1000 + 1)).toISOString(),
        },
        30,
        baseMs,
      ),
    ).toBe("stale");
  });
});

describe("M21 — renderOpsAlertMessage (heartbeat alerts)", () => {
  it("renders job_failed, backup_stale, and drill_stale without personal data", () => {
    const failed = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "job_failed",
        job: "db_backup",
        run_id: 50461971470,
        last_success_at: "2026-12-18T00:00:00Z",
        hours_since: 36,
      },
      "https://sellera.uz",
    );
    expect(failed).toContain("Tungi zaxira (DB Backup)");
    expect(failed).toContain("#50461971470");
    expect(failed).toContain(
      "https://github.com/RoziboyRoziboyev/Sellera/actions/runs/50461971470",
    );
    expect(failed).toContain("https://sellera.uz/admin/health");

    const backupStale = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "backup_stale",
        job: "db_backup",
        last_success_at: "2026-12-18T00:00:00Z",
        hours_since: 31,
      },
      "https://sellera.uz",
    );
    expect(backupStale).toContain("31 soat oldin");
    expect(backupStale).toContain("30 soat");
    expect(backupStale).toContain("https://sellera.uz/admin/health");

    const backupStaleNever = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "backup_stale",
        job: "db_backup",
        last_success_at: null,
        hours_since: 32,
      },
      "https://sellera.uz",
    );
    expect(backupStaleNever).toContain("32 soatdan beri muvaffaqiyatli kelmadi");

    const drillStale = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "drill_stale",
        job: "db_restore_drill",
        last_success_at: "2026-12-10T00:00:00Z",
        hours_since: 193,
      },
      "https://sellera.uz",
    );
    expect(drillStale).toContain("DB Restore Drill");
    expect(drillStale).toContain("193 soat oldin");
    expect(drillStale).toContain("192 soat");

    const drillStaleNever = renderOpsAlertMessage(
      {
        kind: "ops_alert",
        alert: "drill_stale",
        job: "db_restore_drill",
        last_success_at: null,
        hours_since: 195,
      },
      "https://sellera.uz",
    );
    expect(drillStaleNever).toContain("195 soatdan beri muvaffaqiyatli kelmadi");
  });
});

describe("M21 — getAdminHealth resilience when ops_heartbeats fails", () => {
  function makeHealthMockDb(mode: "error" | "throw") {
    const db = {
      from(table: string) {
        const builder: Record<string, unknown> = {
          select() {
            return builder;
          },
          eq() {
            return builder;
          },
          gte() {
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            return builder;
          },
          maybeSingle() {
            return Promise.resolve({ data: { ops_chat_id: null }, error: null });
          },
          then(resolve: (val: unknown) => void, reject?: (err: unknown) => void) {
            if (table === "ops_heartbeats") {
              if (mode === "throw" && reject) {
                reject(new Error("boom"));
                return;
              }
              resolve({ data: null, error: { message: "relation missing" } });
              return;
            }
            resolve({ data: [], count: 0, error: null });
          },
        };
        return builder;
      },
      rpc() {
        return Promise.resolve({ data: [], error: null });
      },
    };
    return db as unknown as SupabaseClient;
  }

  it("returns opsHeartbeats.ok=false without breaking /admin/health on query error or rejection", async () => {
    const resErr = await getAdminHealth(makeHealthMockDb("error"));
    expect(resErr.opsHeartbeats.ok).toBe(false);
    expect(resErr.opsHeartbeats.items).toEqual([]);
    expect(resErr.apiHealth.status).toBe(200);

    const resThrow = await getAdminHealth(makeHealthMockDb("throw"));
    expect(resThrow.opsHeartbeats.ok).toBe(false);
    expect(resThrow.opsHeartbeats.items).toEqual([]);
    expect(resThrow.apiHealth.status).toBe(200);
  });
});
