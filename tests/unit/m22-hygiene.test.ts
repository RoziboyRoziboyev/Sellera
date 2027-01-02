import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashPhone } from "@/lib/integrations/meta-capi";
import {
  DB_WARN_MB,
  ERASE_CONFIRM_WORD,
  evaluateDbSizeStatus,
  HYGIENE_BATCH_SIZE,
  isRetentionStale,
  ORDER_TECH_DAYS,
  ORDER_TECH_MAX_DAYS,
  RETENTION_STALE_HOURS,
  VISITS_DAYS,
  WEBHOOK_ATMOS_DAYS,
  WEBHOOK_OTHER_DAYS,
  WEBHOOK_TELEGRAM_DAYS,
} from "@/lib/ops/hygiene-limits";
import { handleCapiOutbox } from "@/lib/outbox/handlers/capi";
import { renderOpsAlertMessage } from "@/lib/outbox/handlers/telegram";
import { display, isErasedPhone, masked } from "@/lib/phone";
import { renderOrderMessage } from "@/lib/telegram/render";

const requireAdminMock = vi.fn<() => Promise<{ id: string; email: string }>>();
const rpcMock = vi.fn<
  (
    fn: string,
    params: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>
>();

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  updateTag: vi.fn(),
}));

vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: () => requireAdminMock(),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({ rpc: rpcMock }),
}));

vi.mock("@/lib/health", () => ({
  getHealthStatus: vi.fn().mockResolvedValue({
    status: 200,
    body: {
      ok: true,
      db: "ok",
      schema: { expected: 18, db: 18, ok: true },
      version: "abc1234",
      time: "2026-12-19T10:00:00Z",
    },
  }),
}));

import {
  executeCustomerEraseAction,
  previewCustomerEraseAction,
} from "@/lib/admin/actions";
import { executeCustomerErase, previewCustomerErase } from "@/lib/admin/privacy";
import { getAdminHealth } from "@/lib/admin/queries";

describe("M22 — isErasedPhone, display, masked, hashPhone", () => {
  it("detects erased phones and formats safely", () => {
    expect(isErasedPhone("000000000000")).toBe(true);
    expect(isErasedPhone("erased:550e8400-e29b-41d4-a716-446655440000")).toBe(
      true,
    );
    expect(isErasedPhone("998901234567")).toBe(false);
    expect(isErasedPhone("")).toBe(false);
    expect(isErasedPhone(null)).toBe(false);

    expect(display("000000000000")).toBe("O'chirilgan");
    expect(display("erased:550e8400-e29b-41d4-a716-446655440000")).toBe(
      "O'chirilgan",
    );
    expect(masked("000000000000")).toBe("O'chirilgan");
    expect(masked("erased:550e8400-e29b-41d4-a716-446655440000")).toBe(
      "O'chirilgan",
    );

    expect(hashPhone("000000000000")).toBeUndefined();
    expect(hashPhone("erased:550e8400-e29b-41d4-a716-446655440000")).toBeUndefined();
    expect(hashPhone("998901234567")).toBeDefined();
  });
});

describe("M22 — SQL <-> TS hygiene limits consistency", () => {
  it("0018_m22_data_hygiene.sql m22_hygiene_limits() matches TS constants", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase",
      "migrations",
      "0018_m22_data_hygiene.sql",
    );
    const sql = readFileSync(sqlPath, "utf8");
    const fnMatch =
      /create\s+or\s+replace\s+function\s+public\.m22_hygiene_limits\(\)[\s\S]*?as\s+\$\$([\s\S]*?)\$\$/i.exec(
        sql,
      );
    expect(fnMatch).not.toBeNull();
    const nums = (fnMatch?.[1] ?? "")
      .match(/select\s+([\d,\s]+);/i)?.[1]
      ?.split(",")
      .map((s) => Number(s.trim()));

    expect(nums).toEqual([
      ORDER_TECH_DAYS,
      ORDER_TECH_MAX_DAYS,
      WEBHOOK_TELEGRAM_DAYS,
      WEBHOOK_ATMOS_DAYS,
      WEBHOOK_OTHER_DAYS,
      VISITS_DAYS,
      HYGIENE_BATCH_SIZE,
      DB_WARN_MB,
      RETENTION_STALE_HOURS,
    ]);
  });

  it("evaluateDbSizeStatus and isRetentionStale enforce thresholds", () => {
    expect(evaluateDbSizeStatus(0)).toBe("ok");
    expect(evaluateDbSizeStatus(299.9)).toBe("ok");
    expect(evaluateDbSizeStatus(300)).toBe("warn");
    expect(evaluateDbSizeStatus(399.9)).toBe("warn");
    expect(evaluateDbSizeStatus(400)).toBe("critical");

    const nowMs = Date.parse("2026-12-19T12:00:00Z");
    expect(isRetentionStale(null, nowMs)).toBe(true);
    expect(
      isRetentionStale(new Date(nowMs - 36 * 3600 * 1000).toISOString(), nowMs),
    ).toBe(false);
    expect(
      isRetentionStale(
        new Date(nowMs - (36 * 3600 * 1000 + 1)).toISOString(),
        nowMs,
      ),
    ).toBe(true);
  });
});

describe("M22 — Telegram & CAPI suppress erased customer data", () => {
  it("renderOrderMessage masks name and phone when order phone is erased", () => {
    const rendered = renderOrderMessage({
      orderId: "ord-erased",
      orderNumber: 1099,
      stage: "placed",
      paymentStatus: "paid",
      fulfillmentStatus: "delivered",
      statusVersion: 0,
      paymentMethod: "cod",
      customerName: "Real Secret Name",
      customerPhone: "000000000000",
      productTitle: "Soat",
      offerTitle: "1 dona",
      totalTiyin: 19900000n,
      createdAt: "2026-12-19T08:00:00Z",
    });

    expect(rendered.text).toContain("O'chirilgan mijoz");
    expect(rendered.text).toContain("O'chirilgan");
    expect(rendered.text).not.toContain("Real Secret Name");
    expect(rendered.text).not.toContain("000000000000");
  });

  it("handleCapiOutbox omits ph, fn, ln for erased order", async () => {
    let sentBody: Record<string, unknown> | null = null;
    const fetchMock: typeof fetch = async (_url, init) => {
      sentBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({ events_received: 1, fbtrace_id: "trace-1" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const res = await handleCapiOutbox(
      {
        id: 10,
        workspace_id: "ws-1",
        topic: "capi.send",
        order_id: "ord-erased",
        payload: { event_name: "Lead", event_id: "ord-erased:Lead" },
        dedupe_key: "capi:lead:ord-erased",
        status: "pending",
        attempts: 0,
        next_attempt_at: new Date().toISOString(),
        locked_until: null,
        last_error: null,
        created_at: new Date().toISOString(),
      },
      {
        fetchImpl: fetchMock,
        now: () => Date.now(),
        store: {
          getExistingCapiEvent: async () => null,
          upsertCapiEvent: async () => {},
          getCapiOrderBundle: async () => ({
            workspace: { id: "ws-1", metaPixelId: "123456789012345" },
            integration: {
              config: { currency: "UZS" },
              accessToken: "fake-token",
            },
            order: {
              id: "ord-erased",
              workspaceId: "ws-1",
              customerId: "cust-1",
              productId: "prod-1",
              paymentStatus: "unpaid",
              subtotalTiyin: 19900000n,
              prepayTiyin: 0n,
              paidTiyin: 0n,
              totalTiyin: 19900000n,
              customerName: "O'chirilgan mijoz",
              customerPhone: "000000000000",
              clientIp: null,
              clientUserAgent: null,
              landingUrl: null,
              fbclid: null,
              fbc: null,
              fbp: null,
              createdAt: new Date().toISOString(),
            },
          }),
        },
      },
    );

    expect(res).toEqual({ outcome: "done" });
    const event = (
      (sentBody as { data?: Array<{ user_data?: Record<string, unknown> }> } | null)
        ?.data?.[0]
    );
    expect(event?.user_data?.ph).toBeUndefined();
    expect(event?.user_data?.fn).toBeUndefined();
    expect(event?.user_data?.ln).toBeUndefined();
    expect(event?.user_data?.external_id).toBeDefined();
  });

  it("renderOpsAlertMessage renders db_size_high and retention_stale", () => {
    const sizeMsg = renderOpsAlertMessage(
      { kind: "ops_alert", alert: "db_size_high", size_mb: 412, warn_mb: 400 },
      "https://sellera.uz",
    );
    expect(sizeMsg).toContain("412 MB");
    expect(sizeMsg).toContain("400 MB");
    expect(sizeMsg).toContain("https://sellera.uz/admin/health");

    const retMsg = renderOpsAlertMessage(
      { kind: "ops_alert", alert: "retention_stale", hours_since: 40 },
      "https://sellera.uz",
    );
    expect(retMsg).toContain("40 soatdan beri ishlamadi");
    expect(retMsg).toContain("https://sellera.uz/admin/health");
  });
});

describe("M22 — /admin/privacy core & server actions", () => {
  beforeEach(() => {
    requireAdminMock.mockReset();
    rpcMock.mockReset();
    requireAdminMock.mockResolvedValue({
      id: "admin-1",
      email: "owner@sellera.uz",
    });
  });

  it("rejects server actions when requireAdmin throws", async () => {
    requireAdminMock.mockRejectedValueOnce(new Error("Unauthorized"));
    await expect(
      previewCustomerEraseAction({ phone: "+998901234567" }),
    ).rejects.toThrow("Unauthorized");

    requireAdminMock.mockRejectedValueOnce(new Error("Unauthorized"));
    await expect(
      executeCustomerEraseAction({
        phone: "+998901234567",
        confirmationText: ERASE_CONFIRM_WORD,
      }),
    ).rejects.toThrow("Unauthorized");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("rejects non-string phone or confirmationText immediately without calling RPC", async () => {
    for (const badPhone of [null, undefined, 998901234567, {}]) {
      const res = await previewCustomerEraseAction({
        phone: badPhone as unknown as string,
      });
      expect(res.ok).toBe(false);
    }

    for (const badInput of [
      null,
      { phone: 123, confirmationText: ERASE_CONFIRM_WORD },
      { phone: "+998901234567", confirmationText: null },
      { phone: "+998901234567", confirmationText: 42 },
    ]) {
      const res = await executeCustomerEraseAction(
        badInput as unknown as { phone: string; confirmationText: string },
      );
      expect(res.ok).toBe(false);
    }
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("rejects invalid phone without echoing phone or calling RPC", async () => {
    const raw = "+998 12 345 67 89";
    const db = { rpc: rpcMock } as unknown as SupabaseClient;
    const res = await previewCustomerErase(db, "owner@sellera.uz", raw);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).not.toContain("12 345");
      expect(res.error).not.toContain("12345");
    }
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("does not call p_dry_run=false when confirmation word is wrong", async () => {
    const db = { rpc: rpcMock } as unknown as SupabaseClient;
    const res = await executeCustomerErase(
      db,
      "owner@sellera.uz",
      "+998 90 123 45 67",
      "HA",
    );
    expect(res.ok).toBe(false);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("returns blocked=true on preview and calls p_dry_run=false only with exact confirmation", async () => {
    rpcMock.mockResolvedValueOnce({
      data: {
        blocked: true,
        open_orders: 2,
        orders: 3,
        customers: 1,
        workspaces: 1,
      },
      error: null,
    });

    const preview = await previewCustomerEraseAction({
      phone: "+998 90 123 45 67",
    });
    expect(preview).toEqual({
      ok: true,
      blocked: true,
      openOrders: 2,
      orders: 3,
      customers: 1,
      workspaces: 1,
      dryRun: true,
    });
    expect(rpcMock).toHaveBeenCalledWith("erase_customer_data", {
      p_phone: "998901234567",
      p_actor_email: "owner@sellera.uz",
      p_dry_run: true,
    });

    rpcMock.mockResolvedValueOnce({
      data: {
        blocked: false,
        open_orders: 0,
        orders: 2,
        customers: 1,
        workspaces: 1,
      },
      error: null,
    });
    const execRes = await executeCustomerEraseAction({
      phone: "+998 90 123 45 67",
      confirmationText: ERASE_CONFIRM_WORD,
    });
    expect(execRes).toEqual({
      ok: true,
      blocked: false,
      openOrders: 0,
      orders: 2,
      customers: 1,
      workspaces: 1,
      dryRun: false,
    });
    expect(rpcMock).toHaveBeenLastCalledWith("erase_customer_data", {
      p_phone: "998901234567",
      p_actor_email: "owner@sellera.uz",
      p_dry_run: false,
    });
  });
});

describe("M22 — getAdminHealth resilience when db_size_report fails", () => {
  function makeMockDb(mode: "error" | "throw") {
    const db = {
      from() {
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
            return Promise.resolve({ data: null, error: null });
          },
          then(resolve: (val: unknown) => void) {
            resolve({ data: [], count: 0, error: null });
          },
        };
        return builder;
      },
      rpc(fn: string) {
        if (fn === "db_size_report") {
          if (mode === "throw") {
            return Promise.reject(new Error("boom"));
          }
          return Promise.resolve({
            data: null,
            error: { message: "function missing" },
          });
        }
        return Promise.resolve({ data: [], error: null });
      },
    };
    return db as unknown as SupabaseClient;
  }

  it("returns dataHygiene.ok=false without breaking /admin/health", async () => {
    const r1 = await getAdminHealth(makeMockDb("error"));
    expect(r1.dataHygiene.ok).toBe(false);
    expect(r1.apiHealth.status).toBe(200);

    const r2 = await getAdminHealth(makeMockDb("throw"));
    expect(r2.dataHygiene.ok).toBe(false);
    expect(r2.apiHealth.status).toBe(200);
  });
});
