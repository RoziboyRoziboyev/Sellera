import { afterEach, describe, expect, it, vi } from "vitest";
import { runAbandon, type AbandonRow, type AbandonStore } from "@/lib/orders/abandon";
import {
  assertTransition,
  InvalidTransitionError,
  type OrderStage,
  type PaymentStatus,
} from "@/lib/orders/transitions";

const { rpcMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    rpc: rpcMock,
    from: () => ({
      select: () => ({
        eq: () => ({
          in: () => ({
            eq: () => ({
              lte: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  }),
}));

import { POST as cronPost } from "@/app/api/cron/[job]/route";

interface SimOrder {
  id: string;
  workspace_id: string;
  stage: OrderStage;
  payment_status: PaymentStatus;
  created_at_ms: number;
  payment_started_at_ms: number | null;
  abandoned_at_ms: number | null;
  abandon_after_sec: number;
  payment_wait_sec: number;
}

function makeSimStore(orders: SimOrder[]) {
  const outbox: Array<{ dedupe_key: string; topic: string; order_id: string }> = [];
  const seenKeys = new Set<string>();

  const store: AbandonStore = {
    async abandonStale(limit, nowIso) {
      const nowMs = Date.parse(nowIso);
      const epoch = Math.floor(nowMs / 1000);
      const changed: AbandonRow[] = [];

      for (const o of orders) {
        if (changed.length >= limit) break;
        if (o.payment_status !== "unpaid") continue;

        const isLeadStale =
          (o.stage === "lead_captured" || o.stage === "checkout_opened") &&
          nowMs - o.created_at_ms > o.abandon_after_sec * 1000;
        const isPayStale =
          o.stage === "payment_started" &&
          o.payment_started_at_ms !== null &&
          nowMs - o.payment_started_at_ms > o.payment_wait_sec * 1000;

        if (!isLeadStale && !isPayStale) continue;

        const fromStage = o.stage;
        o.stage = "abandoned";
        o.abandoned_at_ms = nowMs;

        for (const item of [
          {
            topic: "telegram.edit",
            dedupe_key: `tg:edit:abandoned:${o.id}:${epoch}`,
          },
          {
            topic: "crm.update",
            dedupe_key: `crm:upd:abandoned:${o.id}:${epoch}`,
          },
        ]) {
          if (!seenKeys.has(item.dedupe_key)) {
            seenKeys.add(item.dedupe_key);
            outbox.push({ ...item, order_id: o.id });
          }
        }

        changed.push({
          order_id: o.id,
          workspace_id: o.workspace_id,
          from_stage: fromStage,
        });
      }

      return changed;
    },
  };

  return { store, outbox };
}

describe("M6 — runAbandon & /api/cron/abandon", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    rpcMock.mockReset();
  });

  it("handles lead_captured, checkout_opened, payment_started, custom abandon_after_sec, and skips placed/paid", async () => {
    const t0 = Date.parse("2026-12-06T10:00:00.000Z");
    const orders: SimOrder[] = [
      {
        id: "lead-fresh",
        workspace_id: "ws-1",
        stage: "lead_captured",
        payment_status: "unpaid",
        created_at_ms: t0 - 120_000, // 2 daq
        payment_started_at_ms: null,
        abandoned_at_ms: null,
        abandon_after_sec: 180,
        payment_wait_sec: 900,
      },
      {
        id: "lead-stale",
        workspace_id: "ws-1",
        stage: "lead_captured",
        payment_status: "unpaid",
        created_at_ms: t0 - 181_000, // 3 daq 1s
        payment_started_at_ms: null,
        abandoned_at_ms: null,
        abandon_after_sec: 180,
        payment_wait_sec: 900,
      },
      {
        id: "checkout-stale",
        workspace_id: "ws-1",
        stage: "checkout_opened",
        payment_status: "unpaid",
        created_at_ms: t0 - 200_000,
        payment_started_at_ms: null,
        abandoned_at_ms: null,
        abandon_after_sec: 180,
        payment_wait_sec: 900,
      },
      {
        id: "pay-14m",
        workspace_id: "ws-1",
        stage: "payment_started",
        payment_status: "unpaid",
        created_at_ms: t0 - 1_200_000,
        payment_started_at_ms: t0 - 14 * 60_000,
        abandoned_at_ms: null,
        abandon_after_sec: 180,
        payment_wait_sec: 900,
      },
      {
        id: "pay-16m",
        workspace_id: "ws-1",
        stage: "payment_started",
        payment_status: "unpaid",
        created_at_ms: t0 - 1_200_000,
        payment_started_at_ms: t0 - 16 * 60_000,
        abandoned_at_ms: null,
        abandon_after_sec: 180,
        payment_wait_sec: 900,
      },
      {
        id: "custom-funnel-60s",
        workspace_id: "ws-1",
        stage: "lead_captured",
        payment_status: "unpaid",
        created_at_ms: t0 - 90_000,
        payment_started_at_ms: null,
        abandoned_at_ms: null,
        abandon_after_sec: 60,
        payment_wait_sec: 900,
      },
      {
        id: "already-placed",
        workspace_id: "ws-1",
        stage: "placed",
        payment_status: "unpaid",
        created_at_ms: t0 - 600_000,
        payment_started_at_ms: null,
        abandoned_at_ms: null,
        abandon_after_sec: 180,
        payment_wait_sec: 900,
      },
      {
        id: "paid-order",
        workspace_id: "ws-1",
        stage: "checkout_opened",
        payment_status: "paid",
        created_at_ms: t0 - 600_000,
        payment_started_at_ms: null,
        abandoned_at_ms: null,
        abandon_after_sec: 180,
        payment_wait_sec: 900,
      },
    ];

    const { store, outbox } = makeSimStore(orders);

    const run1 = await runAbandon({ now: () => new Date(t0), store });
    expect(run1).toEqual({
      abandoned: 4,
      orderIds: ["lead-stale", "checkout-stale", "pay-16m", "custom-funnel-60s"],
    });
    expect(orders.find((o) => o.id === "lead-fresh")?.stage).toBe("lead_captured");
    expect(orders.find((o) => o.id === "pay-14m")?.stage).toBe("payment_started");
    expect(orders.find((o) => o.id === "already-placed")?.stage).toBe("placed");
    expect(orders.find((o) => o.id === "paid-order")?.stage).toBe("checkout_opened");
    expect(outbox).toHaveLength(8); // 4 ta buyurtma x 2 outbox yozuv

    // Ketma-ket 2-marta chaqiruv -> 0 ta, dublikat outbox yo'q
    const run2 = await runAbandon({ now: () => new Date(t0 + 1000), store });
    expect(run2).toEqual({ abandoned: 0, orderIds: [] });
    expect(outbox).toHaveLength(8);

    // Qayta abandoned bo'lgan buyurtma: abandoned -> checkout_opened -> payment_started -> abandoned
    const reOrder = orders.find((o) => o.id === "lead-stale")!;
    assertTransition("stage", reOrder.stage, "checkout_opened");
    reOrder.stage = "checkout_opened";
    assertTransition("stage", reOrder.stage, "payment_started");
    reOrder.stage = "payment_started";
    const t2 = t0 + 2_000_000;
    reOrder.payment_started_at_ms = t2 - 950_000;

    const run3 = await runAbandon({ now: () => new Date(t2), store });
    expect(run3.orderIds).toContain("lead-stale");
    const newEpoch = Math.floor(t2 / 1000);
    expect(
      outbox.some(
        (x) => x.dedupe_key === `tg:edit:abandoned:lead-stale:${newEpoch}`,
      ),
    ).toBe(true);
  });

  it("ignores any time parameter in production /api/cron/abandon and uses current time", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-123456");
    vi.useFakeTimers();
    const fixedNow = new Date("2026-12-06T12:00:00.000Z");
    vi.setSystemTime(fixedNow);

    rpcMock.mockResolvedValue({ data: [], error: null });

    const res = await cronPost(
      new Request("http://localhost/api/cron/abandon?now=2099-01-01T00:00:00Z", {
        method: "POST",
        headers: {
          authorization: "Bearer cron-secret-123456",
          "content-type": "application/json",
        },
        body: JSON.stringify({ now: "2099-01-01T00:00:00Z" }),
      }),
      { params: Promise.resolve({ job: "abandon" }) },
    );

    vi.useRealTimers();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: { abandoned: 0 } });
    expect(rpcMock).toHaveBeenCalledWith("abandon_stale_orders", {
      p_limit: 100,
      p_now: fixedNow.toISOString(),
    });
  });

  it("validates transition rules for late payment (abandoned -> placed) and fulfillment cancel", () => {
    expect(() => assertTransition("stage", "abandoned", "placed")).not.toThrow();
    expect(() =>
      assertTransition("payment_status", "unpaid", "paid"),
    ).not.toThrow();
    expect(() =>
      assertTransition("fulfillment_status", "new", "cancelled"),
    ).not.toThrow();
    expect(() =>
      assertTransition("fulfillment_status", "shipped", "cancelled"),
    ).toThrow(InvalidTransitionError);
  });
});
