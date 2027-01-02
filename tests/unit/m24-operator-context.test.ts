import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANCEL_ASK_TIMEOUT_SEC,
  CANCEL_REASON_CODES,
  CANCEL_REASONS,
  getCancelReasonLabel,
  isCancelReasonCode,
} from "@/lib/orders/cancel-reasons";
import {
  buildCancelReasonStats,
  getCancelReasonStats,
} from "@/lib/orders/cancel-reason-stats";
import { isVisibleOrderEvent } from "@/lib/orders/events";
import {
  getCustomerHistory,
  getCustomerHistorySafe,
  summarizeCustomerHistory,
} from "@/lib/orders/history";
import {
  buildOrderKeyboard,
  renderOrderMessage,
  type RenderOrderMessageInput,
} from "@/lib/telegram/render";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";

function baseOrder(
  overrides: Partial<RenderOrderMessageInput> = {},
): RenderOrderMessageInput {
  return {
    orderId: ORDER_ID,
    orderNumber: 1050,
    stage: "lead_captured",
    paymentStatus: "unpaid",
    fulfillmentStatus: "new",
    statusVersion: 0,
    paymentMethod: null,
    customerName: "Alisher",
    customerPhone: "998901234567",
    productTitle: "Ultra Watch",
    offerTitle: "1 dona",
    totalTiyin: "19900000",
    createdAt: "2026-12-19T09:00:00.000Z",
    ...overrides,
  };
}

describe("M24 — cancel reasons TS <-> SQL & callback size", () => {
  it("matches 0019_m24_operator_context.sql check constraint exactly", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase",
      "migrations",
      "0019_m24_operator_context.sql",
    );
    const sql = readFileSync(sqlPath, "utf8");
    const match = /check\s*\(\s*cancel_reason\s+in\s*\(([^)]+)\)\s*\)/i.exec(sql);
    expect(match).not.toBeNull();
    const sqlCodes = (match?.[1] ?? "")
      .split(",")
      .map((s) => s.trim().replace(/^'|'$/g, ""));

    expect(sqlCodes).toEqual([...CANCEL_REASON_CODES]);
    expect(CANCEL_REASONS).toHaveLength(5);
    expect(CANCEL_ASK_TIMEOUT_SEC).toBe(120);
    expect(isCancelReasonCode("no_answer")).toBe(true);
    expect(isCancelReasonCode("bogus")).toBe(false);
    expect(getCancelReasonLabel("no_answer")).toBe("Javob bermadi");
    expect(getCancelReasonLabel("unknown")).toBeNull();
  });

  it("keeps all cxr: and back: callback_data within Telegram 64-byte limit", () => {
    for (const r of CANCEL_REASONS) {
      const data = `cxr:${ORDER_ID}:${r.code}:v0`;
      expect(Buffer.byteLength(data, "utf8")).toBeLessThanOrEqual(64);
    }
    expect(Buffer.byteLength(`back:${ORDER_ID}:v0`, "utf8")).toBeLessThanOrEqual(64);
  });
});

describe("M24 — customer order history helper", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computes open orders according to confirmed/shipped OR placed+new", () => {
    const summary = summarizeCustomerHistory([
      { fulfillment_status: "confirmed", stage: "abandoned" },
      { fulfillment_status: "new", stage: "abandoned" },
      { fulfillment_status: "new", stage: "lead_captured" },
      { fulfillment_status: "new", stage: "placed" },
      { fulfillment_status: "shipped", stage: "placed" },
      { fulfillment_status: "delivered", stage: "placed" },
      { fulfillment_status: "returned", stage: "placed" },
      { fulfillment_status: "cancelled", stage: "lead_captured" },
    ]);

    expect(summary).toEqual({
      total: 8,
      delivered: 1,
      returned: 1,
      cancelled: 1,
      open: 3, // abandoned+confirmed, placed+new, placed+shipped
    });
  });

  it("scopes query strictly by workspace, customer, before, excludeOrderId and skips erased phone", async () => {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "lt", "neq", "order", "limit"]) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ method, args });
        if (method === "limit") {
          return Promise.resolve({
            data: [{ fulfillment_status: "delivered", stage: "placed" }],
            error: null,
          });
        }
        return chain;
      };
    }
    const db = {
      from: (table: string) => {
        calls.push({ method: "from", args: [table] });
        return chain;
      },
    } as unknown as SupabaseClient;

    const erased = await getCustomerHistory(db, {
      workspaceId: "ws-1",
      customerId: "cust-1",
      customerPhone: "000000000000",
      before: "2026-12-19T10:00:00Z",
      excludeOrderId: "ord-cur",
    });
    expect(erased).toBeNull();
    expect(calls).toHaveLength(0);

    const hist = await getCustomerHistory(db, {
      workspaceId: "ws-1",
      customerId: "cust-1",
      customerPhone: "998901234567",
      before: "2026-12-19T10:00:00Z",
      excludeOrderId: "ord-cur",
    });
    expect(hist).toEqual({
      total: 1,
      delivered: 1,
      returned: 0,
      cancelled: 0,
      open: 0,
    });
    expect(calls).toContainEqual({ method: "eq", args: ["workspace_id", "ws-1"] });
    expect(calls).toContainEqual({ method: "eq", args: ["customer_id", "cust-1"] });
    expect(calls).toContainEqual({
      method: "lt",
      args: ["created_at", "2026-12-19T10:00:00Z"],
    });
    expect(calls).toContainEqual({ method: "neq", args: ["id", "ord-cur"] });
    expect(calls).toContainEqual({ method: "limit", args: [200] });
  });

  it("getCustomerHistorySafe returns null on DB error without logging phone or name", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "lt", "neq", "order"]) {
      chain[method] = () => chain;
    }
    chain.limit = async () => ({
      data: null,
      error: { code: "42P01", message: "fail for 998901234567 Alisher" },
    });
    const db = { from: () => chain } as unknown as SupabaseClient;

    const res = await getCustomerHistorySafe(db, {
      workspaceId: "ws-1",
      customerId: "cust-1",
      customerPhone: "998901234567",
      before: "2026-12-19T10:00:00Z",
      excludeOrderId: "ord-cur",
    });
    expect(res).toBeNull();
    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = errSpy.mock.calls[0]?.join(" ") ?? "";
    expect(logged).toContain("42P01");
    expect(logged).not.toContain("998901234567");
    expect(logged).not.toContain("Alisher");
  });
});

describe("M24 — Telegram render: history, cancel reason keyboard, audit line", () => {
  it("renders history lines conditionally and suppresses for erased phone", () => {
    const zeroMsg = renderOrderMessage(
      baseOrder({
        customerHistory: {
          total: 0,
          delivered: 0,
          returned: 0,
          cancelled: 0,
          open: 0,
        },
      }),
    );
    expect(zeroMsg.text).not.toContain("Avval:");

    const fullMsg = renderOrderMessage(
      baseOrder({
        customerHistory: {
          total: 3,
          delivered: 1,
          returned: 1,
          cancelled: 0,
          open: 2,
        },
      }),
    );
    expect(fullMsg.text).toContain("⚠️ 🔁 Avval: 3 ta (📬 1 · ↩️ 1)");
    expect(fullMsg.text).not.toContain("❌ 0");
    expect(fullMsg.text).toContain("⏳ Ochiq buyurtmasi bor: 2 ta");

    const erasedMsg = renderOrderMessage(
      baseOrder({
        customerPhone: "000000000000",
        customerHistory: {
          total: 3,
          delivered: 1,
          returned: 1,
          cancelled: 1,
          open: 1,
        },
      }),
    );
    expect(erasedMsg.text).not.toContain("Avval:");
    expect(erasedMsg.text).not.toContain("Ochiq buyurtmasi bor");
  });

  it("shows cancel reason picker only when last telegram_action/fulfillment event is cancel_ask within 120s", () => {
    const askTime = "2026-12-19T10:00:00.000Z";
    const askMs = Date.parse(askTime);
    const askEvent = {
      type: "telegram_action",
      toValue: "new",
      actor: "telegram:Op",
      createdAt: askTime,
      data: { action: "cancel_ask" },
    };

    const activeKb = buildOrderKeyboard(ORDER_ID, "new", 0, {
      auditEvents: [askEvent],
      nowMs: askMs + 119_000,
    });
    expect(activeKb.inline_keyboard).toHaveLength(3);
    expect(activeKb.inline_keyboard[0]).toHaveLength(3);
    expect(activeKb.inline_keyboard[1]).toHaveLength(2);
    expect(activeKb.inline_keyboard[2]).toEqual([
      { text: "↩️ Orqaga", callback_data: `back:${ORDER_ID}:v0` },
    ]);

    const confirmedAskKb = buildOrderKeyboard(ORDER_ID, "confirmed", 0, {
      auditEvents: [askEvent],
      nowMs: askMs + 30_000,
    });
    expect(confirmedAskKb.inline_keyboard).toHaveLength(3);

    const expiredKb = buildOrderKeyboard(ORDER_ID, "new", 0, {
      auditEvents: [askEvent],
      nowMs: askMs + 121_000,
    });
    expect(expiredKb.inline_keyboard[0]?.[0]?.callback_data).toBe(`call:${ORDER_ID}:v0`);

    const afterConfirmKb = buildOrderKeyboard(ORDER_ID, "confirmed", 0, {
      auditEvents: [
        askEvent,
        {
          type: "fulfillment",
          toValue: "confirmed",
          actor: "telegram:Op",
          createdAt: "2026-12-19T10:00:10.000Z",
          data: { action: "confirm" },
        },
      ],
      nowMs: askMs + 20_000,
    });
    expect(afterConfirmKb.inline_keyboard[0]?.[0]?.callback_data).toBe(
      `ship:${ORDER_ID}:v0`,
    );

    const afterBackKb = buildOrderKeyboard(ORDER_ID, "new", 0, {
      auditEvents: [
        askEvent,
        {
          type: "telegram_action",
          toValue: "new",
          actor: "telegram:Op",
          createdAt: "2026-12-19T10:00:10.000Z",
          data: { action: "cancel_back" },
        },
      ],
      nowMs: askMs + 20_000,
    });
    expect(afterBackKb.inline_keyboard[0]?.[0]?.callback_data).toBe(`call:${ORDER_ID}:v0`);

    const shippedKb = buildOrderKeyboard(ORDER_ID, "shipped", 0, {
      auditEvents: [askEvent],
      nowMs: askMs + 10_000,
    });
    expect(shippedKb.inline_keyboard[0]?.[0]?.callback_data).toBe(
      `deliver:${ORDER_ID}:v0`,
    );
  });

  it("renders cancel audit line with reason and hides cancel_ask / cancel_back", () => {
    const msg = renderOrderMessage(
      baseOrder({
        fulfillmentStatus: "cancelled",
        auditEvents: [
          {
            type: "telegram_action",
            toValue: "new",
            actor: "telegram:Op",
            createdAt: "2026-12-19T09:30:00.000Z",
            data: { action: "cancel_ask" },
          },
          {
            type: "telegram_action",
            toValue: "new",
            actor: "telegram:Op",
            createdAt: "2026-12-19T09:30:10.000Z",
            data: { action: "cancel_back" },
          },
          {
            type: "fulfillment",
            toValue: "cancelled",
            actor: "telegram:Dilshod",
            createdAt: "2026-12-19T09:32:00.000Z",
            data: { action: "cancel", reason: "no_answer" },
          },
        ],
      }),
    );

    expect(msg.text).toContain("❌ Bekor qildi: Dilshod — Javob bermadi (14:32)");
    expect(msg.text).not.toContain("cancel_ask");
    expect(msg.text).not.toContain("cancel_back");
  });

  it("isVisibleOrderEvent hides cancel_ask, cancel_back, and _arm events", () => {
    expect(
      isVisibleOrderEvent({ type: "telegram_action", data: { action: "cancel_ask" } }),
    ).toBe(false);
    expect(
      isVisibleOrderEvent({ type: "telegram_action", data: { action: "cancel_back" } }),
    ).toBe(false);
    expect(
      isVisibleOrderEvent({ type: "telegram_action", data: { action: "deliver_arm" } }),
    ).toBe(false);
    expect(
      isVisibleOrderEvent({ type: "telegram_action", data: { action: "call" } }),
    ).toBe(true);
    expect(
      isVisibleOrderEvent({ type: "fulfillment", data: { action: "cancel" } }),
    ).toBe(true);
  });
});

describe("M24 — cancel reason stats helper", () => {
  it("uses count exact head queries and computes percentages cleanly", async () => {
    const selectArgs: unknown[] = [];
    const countsByReason: Record<string, number> = {
      no_answer: 3,
      refused: 1,
      expensive: 0,
      duplicate: 0,
      other: 0,
      unspecified: 1,
    };

    const db = {
      from: () => {
        let bucket = "unspecified";
        const builder: Record<string, unknown> = {
          select: (...args: unknown[]) => {
            selectArgs.push(args);
            return builder;
          },
          eq: (col: string, val: string) => {
            if (col === "cancel_reason") bucket = val;
            return builder;
          },
          gte: () => builder,
          lt: () => builder,
          is: () => {
            bucket = "unspecified";
            return Promise.resolve({
              count: countsByReason[bucket] ?? 0,
              error: null,
            });
          },
          then: (resolve: (val: unknown) => void) => {
            resolve({ count: countsByReason[bucket] ?? 0, error: null });
          },
        };
        return builder;
      },
    } as unknown as SupabaseClient;

    const stats = await getCancelReasonStats(db, {
      workspaceId: "ws-1",
      fromIso: "2026-12-01T00:00:00Z",
      toIso: "2026-12-19T00:00:00Z",
    });

    expect(selectArgs).toHaveLength(6);
    for (const args of selectArgs) {
      expect(args).toEqual(["id", { count: "exact", head: true }]);
    }
    expect(stats.totalCancelled).toBe(5);
    expect(stats.items.find((i) => i.code === "no_answer")).toEqual({
      code: "no_answer",
      count: 3,
      pct: 60,
    });
    expect(stats.items.find((i) => i.code === "unspecified")).toEqual({
      code: "unspecified",
      count: 1,
      pct: 20,
    });

    const empty = buildCancelReasonStats({
      no_answer: 0,
      refused: 0,
      expensive: 0,
      duplicate: 0,
      other: 0,
      unspecified: 0,
    });
    expect(empty.totalCancelled).toBe(0);
    expect(empty.items.every((i) => i.pct === null)).toBe(true);
  });
});
