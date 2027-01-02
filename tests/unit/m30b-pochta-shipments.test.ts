import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildOrderKeyboard,
  renderOrderMessage,
  type RenderOrderMessageInput,
} from "@/lib/telegram/render";
import {
  handlePochtaOutbox,
  markPochtaRowDead,
  POCHTA_CANCEL_REASON,
  type PochtaHandlerStore,
  type PochtaShipmentForHandler,
} from "@/lib/outbox/handlers/pochta";
import {
  formatPochtaShipmentError,
  sanitizeTrackingUrl,
} from "@/lib/integrations/oson-pochta-shipments";
import {
  disconnectOsonPochta,
  detachPochtaShipmentAdmin,
  setOsonPochtaAutoDeliver,
} from "@/lib/integrations/oson-pochta-service";
import { applyAdminFulfillmentAction } from "@/lib/admin/mutations";
import { runOutboxWorker } from "@/lib/outbox/worker";
import type { OutboxRow } from "@/lib/outbox/handlers/telegram";
import {
  POCHTA_VERIFY_MAX_POLLS,
  POCHTA_VERIFY_POLL_INTERVAL_MS,
} from "@/components/seller/ConnectionsClient";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const INT_A = "33333333-3333-4333-8333-333333333333";
const ORDER_1 = "44444444-4444-4444-8444-444444444444";
const SHIP_1 = "55555555-5555-4555-8555-555555555555";
const WH_SECRET = "oson-wh-secret-m30b";

const mockReadJsonSecret = vi.fn();
const mockAdminDb = vi.fn();
const mockRequireAdmin = vi.fn();

vi.mock("@/lib/secrets/vault", () => ({
  readJsonSecret: (...args: unknown[]) => mockReadJsonSecret(...args),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => mockAdminDb(),
}));

vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
}));

function signOson(secret: string, ts: number, rawBody: string): string {
  const sig = createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`)
    .digest("hex");
  return `t=${ts},v1=${sig}`;
}

function makeShip(
  overrides: Partial<PochtaShipmentForHandler> = {},
): PochtaShipmentForHandler {
  return {
    id: SHIP_1,
    workspaceId: WS_A,
    orderId: ORDER_1,
    seq: 1,
    attemptNo: 1,
    externalRef: "SEL1001",
    tracking: null,
    state: "creating",
    pochtaStatus: null,
    districtId: 12,
    weightG: 1200,
    codTiyin: "15000000",
    isTest: false,
    orderStage: "placed",
    orderFulfillmentStatus: "confirmed",
    orderCustomerName: "Ali Valiyev",
    orderCustomerPhone: "998901234567",
    orderAddress: "Chilonzor 5-kvartal 12-uy",
    orderComment: "Qo'ng'iroq qiling",
    productName: "Aqlli soat",
    offerTitle: "1 dona",
    ...overrides,
  };
}

function makeOutboxRow(
  topic: string,
  payload: Record<string, unknown>,
  overrides: Partial<OutboxRow> = {},
): OutboxRow {
  return {
    id: 1,
    workspace_id: WS_A,
    topic,
    order_id: ORDER_1,
    payload,
    dedupe_key: `${topic}:${SHIP_1}`,
    status: "processing",
    attempts: 1,
    next_attempt_at: "2026-12-22T10:00:00Z",
    locked_until: null,
    last_error: null,
    created_at: "2026-12-22T10:00:00Z",
    ...overrides,
  };
}

function makeStore(overrides: Partial<PochtaHandlerStore> = {}) {
  const calls = {
    completeCreate: [] as unknown[],
    failShipment: [] as Array<{ ws: string; id: string; code: string }>,
    completeCancel: [] as Array<{ ws: string; id: string; outcome: string }>,
    applyStatus: [] as unknown[],
    opsAlerts: [] as Array<{ alert: string; detail?: string | null }>,
    keyResults: [] as Array<{ status: string; keyVersion: string }>,
    remoteNotFound: [] as string[],
  };
  const store: PochtaHandlerStore = {
    getPochtaIntegration: async () => ({
      status: "connected",
      keyVersion: "kv-1",
      apiKey: "op_live_test_key_12345",
    }),
    syncDistricts: async () => {},
    applyKeyVerificationResult: async (_ws, keyVersion, res) => {
      calls.keyResults.push({ status: res.status, keyVersion });
      return true;
    },
    getShipmentForHandler: async () => makeShip(),
    completeCreate: async (params) => {
      calls.completeCreate.push(params);
      return true;
    },
    failShipment: async (ws, id, code) => {
      calls.failShipment.push({ ws, id, code });
      return true;
    },
    completeCancel: async (ws, id, outcome) => {
      calls.completeCancel.push({ ws, id, outcome });
      return true;
    },
    applyStatus: async (params) => {
      calls.applyStatus.push(params);
      return { changed: true };
    },
    markRemoteNotFound: async (_ws, _orderId, shipmentId) => {
      calls.remoteNotFound.push(shipmentId);
    },
    enqueueOpsAlert: async (_ws, _orderId, alert, detail) => {
      calls.opsAlerts.push({ alert, detail });
    },
    ...overrides,
  };
  return { store, calls };
}

function baseRender(overrides: Partial<RenderOrderMessageInput> = {}): RenderOrderMessageInput {
  return {
    orderId: ORDER_1,
    orderNumber: 1001,
    stage: "placed",
    paymentStatus: "unpaid",
    fulfillmentStatus: "confirmed",
    statusVersion: 0,
    paymentMethod: "cod",
    customerName: "Ali Valiyev",
    customerPhone: "998901234567",
    productTitle: "Aqlli soat",
    offerTitle: "1 dona",
    totalTiyin: "15000000",
    region: "Toshkent shahri",
    district: "Chilonzor tumani",
    address: "Qatortol 12",
    createdAt: "2026-12-22T05:00:00.000Z",
    now: Date.parse("2026-12-22T05:05:00.000Z"),
    ...overrides,
  };
}

describe("M30 (PR-B): Oson Pochta shipments, cancellation & status sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  // Criterion 1: exact snapshot when disconnected + 9.2 keyboard matrix
  it("matches exact snapshot of rendered Telegram card and keyboard across all statuses when Oson Pochta is disconnected", () => {
    const confirmed = renderOrderMessage(baseRender({ fulfillmentStatus: "confirmed" }));
    expect(confirmed.replyMarkup).toEqual({
      inline_keyboard: [
        [
          { text: "🚚 Jo'natildi", callback_data: `ship:${ORDER_1}:v0` },
          { text: "❌ Bekor", callback_data: `cancel:${ORDER_1}:v0` },
        ],
      ],
    });
    expect(confirmed.text).not.toContain("Oson Pochta");
    expect(confirmed.text).not.toContain("Pochta");

    const shipped = renderOrderMessage(baseRender({ fulfillmentStatus: "shipped" }));
    expect(shipped.replyMarkup).toEqual({
      inline_keyboard: [
        [
          { text: "📬 Yetkazildi", callback_data: `deliver:${ORDER_1}:v0` },
          { text: "↩️ Qaytdi", callback_data: `return:${ORDER_1}:v0` },
        ],
      ],
    });

    for (const status of ["new", "confirmed", "shipped", "delivered", "returned", "cancelled"] as const) {
      const a = renderOrderMessage(baseRender({ fulfillmentStatus: status }));
      const b = renderOrderMessage(baseRender({ fulfillmentStatus: status, pochta: null }));
      const c = renderOrderMessage(
        baseRender({
          fulfillmentStatus: status,
          pochta: {
            connected: false,
            testMode: true,
            autoDeliver: false,
            cancelPending: false,
            shipment: null,
          },
        }),
      );
      expect(b).toEqual(a);
      expect(c).toEqual(a);
    }

    // 9.2 keyboard states when connected
    expect(
      buildOrderKeyboard(ORDER_1, "confirmed", 0, {
        pochta: {
          connected: true,
          testMode: true,
          autoDeliver: false,
          cancelPending: false,
          shipment: null,
        },
      }).inline_keyboard[0],
    ).toEqual([{ text: "📮 Pochtaga berish (SINOV)", callback_data: `pochta:${ORDER_1}` }]);

    const creating = renderOrderMessage(
      baseRender({
        pochta: {
          connected: true,
          testMode: false,
          autoDeliver: false,
          cancelPending: false,
          shipment: {
            id: SHIP_1,
            state: "creating",
            tracking: null,
            pochtaStatus: null,
            isTest: false,
            errorCode: null,
          },
        },
      }),
    );
    expect(creating.replyMarkup.inline_keyboard).toEqual([]);
    expect(creating.text).toContain("📮 Pochtaga yuborilmoqda…");

    const cancelling = renderOrderMessage(
      baseRender({
        pochta: {
          connected: true,
          testMode: false,
          autoDeliver: false,
          cancelPending: true,
          shipment: {
            id: SHIP_1,
            state: "active",
            tracking: "12#144",
            pochtaStatus: "created",
            isTest: false,
            errorCode: null,
          },
        },
      }),
    );
    expect(cancelling.replyMarkup.inline_keyboard).toEqual([]);
    expect(cancelling.text).toContain("📮 Pochtadan bekor qilinmoqda…");

    const manualDeliver = renderOrderMessage(
      baseRender({
        fulfillmentStatus: "shipped",
        pochta: {
          connected: true,
          testMode: false,
          autoDeliver: false,
          cancelPending: false,
          shipment: {
            id: SHIP_1,
            state: "delivered",
            tracking: "12#144",
            pochtaStatus: "delivered",
            isTest: false,
            errorCode: null,
          },
        },
      }),
    );
    expect(manualDeliver.text).toContain("Pochta: yetkazildi. Pulni tekshirib tasdiqlang");
    expect(manualDeliver.replyMarkup.inline_keyboard[0]?.[0]?.callback_data).toBe(
      `deliver:${ORDER_1}:v0`,
    );

    const autoDeliverActive = buildOrderKeyboard(ORDER_1, "shipped", 0, {
      pochta: {
        connected: true,
        testMode: false,
        autoDeliver: true,
        cancelPending: false,
        shipment: {
          id: SHIP_1,
          state: "active",
          tracking: "12#144",
          pochtaStatus: "in_transit",
          isTest: false,
          errorCode: null,
        },
      },
    });
    expect(autoDeliverActive.inline_keyboard).toEqual([]);
  });

  // Criterion 3 + Fix #3
  it("recovers existing shipment via GET ?external_ref after POST timeout without sending a second POST", async () => {
    const { store, calls } = makeStore();
    const seenUrls: string[] = [];
    const seenHeaders: Array<Record<string, string>> = [];

    // 1st attempt: GET empty -> POST throws timeout
    const res1 = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1, attempt_no: 1 }),
      {
        store,
        fetchImpl: async (url, init) => {
          seenUrls.push(`${init?.method} ${String(url)}`);
          if (init?.method === "POST") {
            seenHeaders.push((init.headers as Record<string, string>) ?? {});
            throw new Error("AbortError: timeout");
          }
          return new Response(JSON.stringify({ shipments: [], total: 0 }), {
            status: 200,
          });
        },
      },
    );
    expect(res1.outcome).toBe("retry");
    expect(seenHeaders[0]?.["Idempotency-Key"]).toBe(`${SHIP_1}:1`);

    // 2nd attempt (auto retry): GET finds created shipment -> adopts, NO 2nd POST
    let postCountAfterTimeout = 0;
    const res2 = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1, attempt_no: 1 }),
      {
        store,
        fetchImpl: async (_url, init) => {
          if (init?.method === "POST") postCountAfterTimeout += 1;
          return new Response(
            JSON.stringify({
              shipments: [
                {
                  tracking: "12#144",
                  external_ref: "SEL1001",
                  status: "created",
                  is_test: false,
                  cod_amount: 150000,
                  updated_at: "2026-12-22T10:05:00Z",
                  tracking_url: "https://osonpochta.uz/track/12%23144",
                },
              ],
            }),
            { status: 200 },
          );
        },
      },
    );
    expect(res2.outcome).toBe("done");
    expect(postCountAfterTimeout).toBe(0);
    expect(calls.completeCreate).toHaveLength(1);
  });

  // Fix #4
  it("rejects adopting old shipment on retry (attempt_no > 1) when customer address or phone changed after timeout", async () => {
    const { store, calls } = makeStore({
      getShipmentForHandler: async () =>
        makeShip({
          attemptNo: 2,
          orderAddress: "Yangi manzil 99",
          orderCustomerPhone: "998901234567",
        }),
    });

    const res = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1, attempt_no: 2 }),
      {
        store,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              shipments: [
                {
                  tracking: "12#144",
                  external_ref: "SEL1001",
                  status: "created",
                  is_test: false,
                  cod_amount: 150000,
                  receiver_address: "Eski manzil 12",
                  receiver_phone: "+998 90 123 45 67",
                },
              ],
            }),
            { status: 200 },
          ),
      },
    );

    expect(res.outcome).toBe("done");
    expect(calls.completeCreate).toHaveLength(0);
    expect(calls.failShipment).toEqual([
      { ws: WS_A, id: SHIP_1, code: "ref_mismatch" },
    ]);
    expect(calls.opsAlerts[0]?.alert).toBe("pochta_ref_mismatch");
  });

  // Fix #5
  it("searches once on 409 duplicate_external_ref and fails with ref_taken when only cancelled or no shipment exists", async () => {
    const { store, calls } = makeStore();
    let getCalls = 0;

    const res = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
      {
        store,
        fetchImpl: async (_url, init) => {
          if (init?.method === "GET") {
            getCalls += 1;
            return new Response(
              JSON.stringify({
                shipments: [
                  {
                    tracking: "12#140",
                    external_ref: "SEL1001",
                    status: "cancelled",
                    is_test: false,
                    cod_amount: 150000,
                  },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({ error: "dup", code: "duplicate_external_ref" }),
            { status: 409 },
          );
        },
      },
    );

    expect(res.outcome).toBe("done");
    expect(getCalls).toBe(2); // 1 initial + 1 after 409
    expect(calls.failShipment).toEqual([
      { ws: WS_A, id: SHIP_1, code: "ref_taken" },
    ]);
  });

  // Fix #7
  it("skips HTTP when shipment is no longer creating or order not confirmed, and fails with not_connected when integration disabled", async () => {
    const fetchSpy = vi.fn();
    const { store: s1 } = makeStore({
      getShipmentForHandler: async () => makeShip({ state: "failed" }),
    });
    const r1 = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
      { store: s1, fetchImpl: fetchSpy },
    );
    expect(r1.outcome).toBe("done");
    expect(fetchSpy).not.toHaveBeenCalled();

    const { store: s2, calls: c2 } = makeStore({
      getPochtaIntegration: async () => ({
        status: "disabled",
        keyVersion: null,
        apiKey: null,
      }),
    });
    const r2 = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
      { store: s2, fetchImpl: fetchSpy },
    );
    expect(r2.outcome).toBe("done");
    expect(c2.failShipment).toEqual([
      { ws: WS_A, id: SHIP_1, code: "not_connected" },
    ]);
  });

  // Fix #8
  it("enforces 6s row budget and skips POST returning retry when GET ?external_ref leaves less than 3s", async () => {
    let nowMs = 1_000_000;
    const methods: string[] = [];
    const { store } = makeStore();

    const res = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
      {
        store,
        now: () => nowMs,
        fetchImpl: async (_url, init) => {
          methods.push(String(init?.method));
          nowMs += 3_500; // < 3s remaining out of 6s
          return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
        },
      },
    );

    expect(methods).toEqual(["GET"]);
    expect(res.outcome).toBe("retry");
  });

  // Fix #10
  it("fails shipment and alerts ops when POST response is_test differs from frozen shipment is_test", async () => {
    const { store, calls } = makeStore({
      getShipmentForHandler: async () => makeShip({ isTest: true }),
    });

    const res = await handlePochtaOutbox(
      makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
      {
        store,
        fetchImpl: async (_url, init) => {
          if (init?.method === "GET") {
            return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
          }
          return new Response(
            JSON.stringify({
              shipment: {
                tracking: "12#144",
                external_ref: "SEL1001",
                status: "created",
                is_test: false,
                cod_amount: 150000,
              },
              partial_at: null,
            }),
            { status: 201 },
          );
        },
      },
    );

    expect(res.outcome).toBe("done");
    expect(calls.failShipment).toEqual([
      { ws: WS_A, id: SHIP_1, code: "test_mode_mismatch" },
    ]);
    expect(calls.opsAlerts[0]?.alert).toBe("pochta_test_mismatch");
  });

  // Criterion 12 & API #4/#5: every response in 9.4 + cancel + sync
  it("handles all 9.4 create responses, logs only field names on invalid_fields, handles cancel and sync 404/partial_at/PAYMENT_IN_PROGRESS", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // 422 / 400 / unknown 4xx
    for (const [status, code, expectedCode] of [
      [422, "no_branch_for_district", "no_branch_for_district"],
      [422, "no_rate", "no_rate"],
      [422, "too_large", "too_large"],
      [422, "idempotency_key_reused", "idempotency_key_reused"],
      [400, "invalid_fields", "invalid_fields"],
      [400, "brand_new_unknown_code", "bad_request"],
    ] as const) {
      const { store, calls } = makeStore();
      const res = await handlePochtaOutbox(
        makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async (_url, init) => {
            if (init?.method === "GET") {
              return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
            }
            return new Response(
              JSON.stringify({
                error: "RAW_SECRET_TEXT",
                code,
                fields: [{ field: "receiver_phone", code: "bad", text: "RAW_FIELD_TEXT" }],
              }),
              { status },
            );
          },
        },
      );
      expect(res.outcome).toBe("done");
      expect(calls.failShipment).toEqual([{ ws: WS_A, id: SHIP_1, code: expectedCode }]);
      expect(formatPochtaShipmentError(expectedCode)).not.toContain("RAW_");
    }

    const warnJson = JSON.stringify(warnSpy.mock.calls);
    expect(warnJson).toContain("receiver_phone");
    expect(warnJson).not.toContain("RAW_SECRET_TEXT");
    expect(warnJson).not.toContain("RAW_FIELD_TEXT");
    warnSpy.mockRestore();

    // 401 -> key_version error
    {
      const { store, calls } = makeStore();
      const res = await handlePochtaOutbox(
        makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async (_url, init) => {
            if (init?.method === "GET") {
              return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
            }
            return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
          },
        },
      );
      expect(res.outcome).toBe("done");
      expect(calls.failShipment[0]?.code).toBe("auth_failed");
      expect(calls.keyResults).toEqual([{ status: "error", keyVersion: "kv-1" }]);
    }

    // 429 -> countAttempt: false
    {
      const { store } = makeStore();
      const res = await handlePochtaOutbox(
        makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async (_url, init) => {
            if (init?.method === "GET") {
              return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
            }
            return new Response("rate limit", {
              status: 429,
              headers: { "retry-after": "30" },
            });
          },
        },
      );
      expect(res).toEqual({
        outcome: "retry",
        error: "HTTP 429",
        retryAfterSec: 30,
        countAttempt: false,
      });
    }

    // markPochtaRowDead (create + cancel)
    {
      const { store, calls } = makeStore();
      await markPochtaRowDead(
        makeOutboxRow("pochta.create", { shipment_id: SHIP_1 }),
        store,
      );
      await markPochtaRowDead(
        makeOutboxRow("pochta.cancel", { shipment_id: SHIP_1 }),
        store,
      );
      expect(calls.failShipment).toEqual([
        { ws: WS_A, id: SHIP_1, code: "pochta_unavailable" },
      ]);
      expect(calls.completeCancel).toEqual([
        { ws: WS_A, id: SHIP_1, outcome: "dead" },
      ]);
    }

    // Cancel 200 (encoded %23 + reason "Sotuvchi bekor qildi"), already_cancelled, not_cancellable
    for (const [status, body, expectedOutcome] of [
      [200, { shipment: { tracking: "12#144", status: "cancelled", is_test: false, cod_amount: 150000 } }, "cancelled"],
      [409, { code: "already_cancelled" }, "cancelled"],
      [409, { code: "not_cancellable" }, "not_cancellable"],
    ] as const) {
      const { store, calls } = makeStore({
        getShipmentForHandler: async () => makeShip({ state: "active", tracking: "12#144" }),
      });
      let seenUrl = "";
      let seenBody = "";
      await handlePochtaOutbox(
        makeOutboxRow("pochta.cancel", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async (url, init) => {
            seenUrl = String(url);
            seenBody = String(init?.body ?? "");
            return new Response(JSON.stringify(body), { status });
          },
        },
      );
      expect(seenUrl).toContain("12%23144/cancel");
      expect(JSON.parse(seenBody)).toEqual({ reason: POCHTA_CANCEL_REASON });
      expect(calls.completeCancel).toEqual([
        { ws: WS_A, id: SHIP_1, outcome: expectedOutcome },
      ]);
    }

    // Sync: top-level partial_at, 404 remote_not_found, PAYMENT_IN_PROGRESS retry
    {
      const { store, calls } = makeStore({
        getShipmentForHandler: async () => makeShip({ state: "active", tracking: "12#144" }),
      });
      await handlePochtaOutbox(
        makeOutboxRow("pochta.sync", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                shipment: {
                  tracking: "12#144",
                  status: "delivered",
                  is_test: false,
                  cod_amount: 150000,
                  attempt_count: 1,
                  updated_at: "2026-12-22T12:00:00Z",
                  tracking_url: "javascript:alert(1)",
                },
                partial_at: "2026-12-22T11:55:00Z",
              }),
              { status: 200 },
            ),
        },
      );
      expect(calls.applyStatus).toEqual([
        {
          workspaceId: WS_A,
          shipmentId: SHIP_1,
          pochtaStatus: "delivered",
          remoteIsTest: false,
          remoteUpdatedAt: "2026-12-22T12:00:00Z",
          codAmountUzs: 150000,
          partialAt: "2026-12-22T11:55:00Z",
          attemptCount: 1,
          trackingUrl: null,
        },
      ]);
      expect(sanitizeTrackingUrl("http://bad.test")).toBeNull();
      expect(sanitizeTrackingUrl("https://osonpochta.uz/t/1")).toBe(
        "https://osonpochta.uz/t/1",
      );
    }

    {
      const { store, calls } = makeStore({
        getShipmentForHandler: async () => makeShip({ state: "active", tracking: "12#144" }),
      });
      const r404 = await handlePochtaOutbox(
        makeOutboxRow("pochta.sync", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async () => new Response("{}", { status: 404 }),
        },
      );
      expect(r404.outcome).toBe("done");
      expect(calls.remoteNotFound).toEqual([SHIP_1]);
      expect(calls.applyStatus).toHaveLength(0);
    }

    {
      const { store } = makeStore({
        getShipmentForHandler: async () => makeShip({ state: "active", tracking: "12#144" }),
        applyStatus: async () => {
          throw new Error("PAYMENT_IN_PROGRESS");
        },
      });
      const rPip = await handlePochtaOutbox(
        makeOutboxRow("pochta.sync", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                shipment: {
                  tracking: "12#144",
                  status: "delivered",
                  is_test: false,
                  cod_amount: 150000,
                },
                partial_at: null,
              }),
              { status: 200 },
            ),
        },
      );
      expect(rPip.outcome).toBe("retry");
    }
  });

  // Fix #9a & #9b
  it("blocks disconnectOsonPochta when open real shipments exist and detaches via admin helper with audit", async () => {
    const auditLogs: unknown[] = [];
    const fakeDb = {
      from: (table: string) => {
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: INT_A, status: "connected", secret_id: "sec-1" },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "pochta_shipments") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  in: async () => ({ count: 2, error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "admin_audit_log") {
          return {
            insert: async (payload: unknown) => {
              auditLogs.push(payload);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async () => ({ data: SHIP_1, error: null }),
    };

    const disc = await disconnectOsonPochta(fakeDb as never, "s@test.uz", WS_A);
    expect(disc).toEqual({
      ok: false,
      code: "VALIDATION",
      error: "Avval ochiq jo'natmalarni yakunlang",
    });

    const det = await detachPochtaShipmentAdmin(fakeDb as never, "boss@sellera.uz", {
      workspaceId: WS_A,
      orderId: ORDER_1,
    });
    expect(det).toEqual({ ok: true, shipmentId: SHIP_1 });
    expect(auditLogs).toHaveLength(1);
  });

  // Criterion 9: SHIPMENT_ACTIVE in updateOrderAddress
  it("maps SHIPMENT_ACTIVE in updateOrderAddress to 'Avval pochtadagi jo'natmani bekor qiling'", async () => {
    const { updateOrderAddress } = await import("@/lib/orders/address");
    const db = {
      rpc: async () => ({
        data: null,
        error: { message: "SHIPMENT_ACTIVE" },
      }),
    };
    const res = await updateOrderAddress(db as never, {
      workspaceId: WS_A,
      orderId: ORDER_1,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      address: "Yangi 5",
      expectedUpdatedAt: "2026-12-22T10:00:00Z",
      actor: "seller:s@test.uz",
    });
    expect(res).toEqual({
      ok: false,
      code: "CONFLICT",
      error: "Avval pochtadagi jo'natmani bekor qiling",
    });
  });

  // Criterion 10: Oson Pochta webhook isolation by workspace_id
  it("ignores Oson Pochta webhook for unknown or other-workspace tracking without enqueueing pochta.sync", async () => {
    const upserts: unknown[] = [];
    const lookupEq: Array<[string, unknown]> = [];
    mockReadJsonSecret.mockResolvedValue({
      api_key: "op_live_abc",
      webhook_secret: WH_SECRET,
    });
    mockAdminDb.mockReturnValue({
      from: (table: string) => {
        if (table === "webhook_logs") {
          return {
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 1 }, error: null }),
              }),
            }),
            update: () => ({
              eq: async () => ({ error: null }),
            }),
          };
        }
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: INT_A,
                      workspace_id: WS_A,
                      status: "connected",
                      secret_id: "sec-1",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "pochta_shipments") {
          return {
            select: () => ({
              eq: (c1: string, v1: unknown) => {
                lookupEq.push([c1, v1]);
                return {
                  eq: (c2: string, v2: unknown) => {
                    lookupEq.push([c2, v2]);
                    return {
                      order: () => ({
                        limit: () => ({
                          maybeSingle: async () => ({
                            data: v1 === WS_B ? { id: SHIP_1, order_id: ORDER_1 } : null,
                            error: null,
                          }),
                        }),
                      }),
                    };
                  },
                };
              },
            }),
          };
        }
        if (table === "outbox") {
          return {
            upsert: async (payload: unknown) => {
              upserts.push(payload);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async () => ({ data: true, error: null }),
    });

    const { POST } = await import(
      "@/app/api/webhooks/osonpochta/[integrationId]/route"
    );
    const nowSec = Math.floor(Date.now() / 1000);
    const rawBody = JSON.stringify({
      id: "evt_9001",
      type: "shipment.status",
      data: { tracking: "12#OTHER", status: "delivered" },
    });
    const res = await POST(
      new Request(`https://sellera.uz/api/webhooks/osonpochta/${INT_A}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-oson-signature": signOson(WH_SECRET, nowSec, rawBody),
        },
        body: rawBody,
      }),
      { params: Promise.resolve({ integrationId: INT_A }) },
    );

    expect(res.status).toBe(200);
    expect(lookupEq).toContainEqual(["workspace_id", WS_A]);
    expect(upserts).toHaveLength(0);
  });

  // Fix #12: Telegram webhook rejects stale ship, cancel, cxr while shipment is open
  it("rejects stale Telegram ship, cancel, and cxr callbacks with 'Avval pochtadagi jo'natmani bekor qiling' while shipment is open", async () => {
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "tg-secret-m30b");
    mockAdminDb.mockReturnValue({
      from: (table: string) => {
        if (table === "webhook_logs") {
          return {
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 1 }, error: null }),
              }),
            }),
            update: () => ({ eq: async () => ({ error: null }) }),
          };
        }
        if (table === "workspaces") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: WS_A, telegram_chat_id: -1001 },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "orders") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: ORDER_1,
                      stage: "placed",
                      fulfillment_status: "confirmed",
                      status_version: 0,
                      region: "Toshkent shahri",
                      district: "Chilonzor tumani",
                      address: "Qatortol 12",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "pochta_shipments") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  in: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: { id: SHIP_1 },
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async () => {
        throw new Error("RPC must not be called");
      },
    });

    const { POST } = await import("@/app/api/webhooks/telegram/route");
    for (const cb of [
      `ship:${ORDER_1}:v0`,
      `cancel:${ORDER_1}:v0`,
      `cxr:${ORDER_1}:no_answer:v0`,
    ]) {
      const res = await POST(
        new Request("https://sellera.uz/api/webhooks/telegram", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": "tg-secret-m30b",
          },
          body: JSON.stringify({
            update_id: 9901,
            callback_query: {
              id: "cq-stale",
              from: { id: 10, first_name: "Op" },
              message: { message_id: 5, chat: { id: -1001 } },
              data: cb,
            },
          }),
        }),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).text).toBe(
        "Avval pochtadagi jo'natmani bekor qiling",
      );
    }
  });

  // Fix #13: enqueueStalePochtaSyncs throws -> worker continues
  it("continues processing Telegram and CAPI outbox when enqueueStalePochtaSyncs throws", async () => {
    const doneIds: number[] = [];
    let claimedOnce = false;
    const stats = await runOutboxWorker({
      runCrm: false,
      runPochta: true,
      store: {
        enqueueStalePochtaSyncs: async () => {
          throw new Error("stale_sync_boom");
        },
        claim: async (topics) => {
          if (topics.includes("telegram.send") && !claimedOnce) {
            claimedOnce = true;
            return [
              makeOutboxRow("telegram.send", { kind: "test" }, { id: 77 }),
            ];
          }
          return [];
        },
        complete: async (id) => {
          doneIds.push(id);
        },
        fail: async () => ({ status: "pending" }),
        findPendingIdsForOrder: async () => [],
        getWorkspaceChatId: async () => -1001,
        getOrderBundle: async () => null,
        lockCardSend: async () => async () => undefined,
        setTelegramMessageId: async () => {},
      },
      telegram: {
        sendMessage: async () => ({ messageId: 1 }),
        editMessageText: async () => ({ edited: true, notModified: false }),
        answerCallbackQuery: async () => {},
      },
    });
    expect(stats.done).toBe(1);
    expect(doneIds).toEqual([77]);
  });

  // Fix #13: getOrderBundle continues rendering without pochta context when pochta_shipments query fails
  it("continues rendering Telegram order message without pochta block when pochta_shipments query fails in getOrderBundle", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockAdminDb.mockReturnValue({
      from: (table: string) => {
        if (table === "workspaces") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: WS_A, telegram_chat_id: -1001 },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "orders") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: ORDER_1,
                      workspace_id: WS_A,
                      product_id: "p1",
                      offer_id: null,
                      customer_id: "c1",
                      number: 1001,
                      stage: "placed",
                      payment_status: "unpaid",
                      fulfillment_status: "confirmed",
                      status_version: 0,
                      payment_method: "cod",
                      total_tiyin: "15000000",
                      paid_tiyin: "0",
                      prepay_tiyin: "0",
                      discount_tiyin: "0",
                      customer_name: "Ali Valiyev",
                      customer_phone: "998901234567",
                      region: "Toshkent shahri",
                      district: "Chilonzor tumani",
                      address: "Qatortol 12",
                      customer_comment: null,
                      utm_source: null,
                      utm_medium: null,
                      utm_campaign: null,
                      utm_content: null,
                      utm_term: null,
                      telegram_message_id: null,
                      created_at: "2026-12-22T05:00:00Z",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "products") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { name: "Soat" }, error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "order_events") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  in: () => ({
                    order: async () => ({ data: [], error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "outbox") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { status: "pending" }, error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "pochta_shipments") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: null,
                        error: { message: "pochta_shipments_down" },
                      }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const { createSupabaseOutboxStore } = await import("@/lib/outbox/worker");
    const store = createSupabaseOutboxStore();
    const bundle = await store.getOrderBundle(WS_A, ORDER_1);
    expect(bundle).not.toBeNull();
    expect(bundle?.order.number).toBe(1001);
    expect(bundle?.pochta).toBeNull();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("handles Items 1, 4, 6, 7, 8, 9, 10, and 11 requirements thoroughly", async () => {
    // Item 1: handlePochtaCreate fails with order_not_confirmed when state='creating' but order not confirmed;
    // applyAdminFulfillmentAction maps SHIPMENT_ACTIVE
    {
      const { store, calls } = makeStore({
        getShipmentForHandler: async () =>
          makeShip({ state: "creating", orderFulfillmentStatus: "shipped" }),
      });
      const r = await handlePochtaOutbox(
        makeOutboxRow("pochta.create", { shipment_id: SHIP_1, attempt_no: 1 }),
        { store, fetchImpl: vi.fn() },
      );
      expect(r.outcome).toBe("done");
      expect(calls.failShipment).toEqual([
        { ws: WS_A, id: SHIP_1, code: "order_not_confirmed" },
      ]);

      const afa = await applyAdminFulfillmentAction(
        { rpc: async () => ({ data: null, error: { message: "SHIPMENT_ACTIVE" } }) } as never,
        {
          workspaceId: WS_A,
          orderId: ORDER_1,
          action: "ship",
          adminEmail: "boss@sellera.uz",
        },
      );
      expect(afa).toEqual({
        ok: false,
        code: "CONFLICT",
        error: "Avval pochtadagi jo'natmani bekor qiling",
      });
    }

    // Item 4: active + is_test + in_transit keyboard shows pcancel (SINOV) AND keeps deliver/return when shipped even with autoDeliver=true;
    // 409 not_cancellable on is_test=true -> cancelled
    {
      const kb = buildOrderKeyboard(ORDER_1, "shipped", 0, {
        pochta: {
          connected: true,
          testMode: true,
          autoDeliver: true,
          cancelPending: false,
          shipment: {
            id: SHIP_1,
            state: "active",
            tracking: "12#T1",
            pochtaStatus: "in_transit",
            isTest: true,
            errorCode: null,
          },
        },
      });
      expect(kb.inline_keyboard).toEqual([
        [{ text: "↩️ Pochtadan bekor qilish (SINOV)", callback_data: `pcancel:${ORDER_1}` }],
        [
          { text: "📬 Yetkazildi", callback_data: `deliver:${ORDER_1}:v0` },
          { text: "↩️ Qaytdi", callback_data: `return:${ORDER_1}:v0` },
        ],
      ]);

      const { store, calls } = makeStore({
        getShipmentForHandler: async () =>
          makeShip({ state: "active", tracking: "12#T1", isTest: true }),
      });
      await handlePochtaOutbox(
        makeOutboxRow("pochta.cancel", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async () =>
            new Response(JSON.stringify({ code: "not_cancellable" }), { status: 409 }),
        },
      );
      expect(calls.completeCancel).toEqual([
        { ws: WS_A, id: SHIP_1, outcome: "cancelled" },
      ]);
    }

    // Item 6: fetchAndReadPochta aborts hanging response body within timeout
    {
      vi.useFakeTimers();
      const { store } = makeStore({
        getShipmentForHandler: async () =>
          makeShip({ state: "active", tracking: "12#HANG" }),
      });
      const promise = handlePochtaOutbox(
        makeOutboxRow("pochta.sync", { shipment_id: SHIP_1 }),
        {
          store,
          fetchImpl: async (_url, init) => {
            const signal = init?.signal as AbortSignal;
            return {
              status: 200,
              headers: new Headers(),
              body: new ReadableStream({
                start(controller) {
                  signal.addEventListener("abort", () => {
                    controller.error(new Error("aborted"));
                  });
                },
              }),
            } as unknown as Response;
          },
        },
      );
      await vi.advanceTimersByTimeAsync(6_100);
      const res = await promise;
      expect(res.outcome).toBe("retry");
      vi.useRealTimers();
    }

    // Item 7: ref_mismatch message includes external_ref + cabinet cancel -> 409 -> ref_taken
    {
      expect(formatPochtaShipmentError("ref_mismatch", "SEL1001")).toBe(
        "Oson Pochtada eski ma'lumotli jo'natma bor (SEL1001). Uni pochta kabinetida bekor qiling, keyin qayta urining",
      );
      const rendered = renderOrderMessage(
        baseRender({
          pochta: {
            connected: true,
            testMode: false,
            autoDeliver: false,
            cancelPending: false,
            shipment: {
              id: SHIP_1,
              externalRef: "SEL1001",
              state: "failed",
              tracking: null,
              pochtaStatus: null,
              isTest: false,
              errorCode: "ref_mismatch",
            },
          },
        }),
      );
      expect(rendered.text).toContain("SEL1001");
      expect(rendered.text).toContain("pochta kabinetida bekor qiling");
    }

    // Item 8: pochta.create and pochta.cancel forceDead on 5th attempt + updated pochta_unavailable text
    {
      expect(formatPochtaShipmentError("pochta_unavailable")).toBe(
        "Oson Pochta javob bermadi. Jo'natma ochilgan bo'lishi mumkin: pochta kabinetini tekshiring",
      );
      const failOpts: Array<{ forceDead?: boolean }> = [];
      let claimed = false;
      await runOutboxWorker({
        runCrm: false,
        runPochta: true,
        store: {
          claim: async (topics) => {
            if (!claimed && topics.includes("pochta.create")) {
              claimed = true;
              return [
                makeOutboxRow(
                  "pochta.create",
                  { shipment_id: SHIP_1, attempt_no: 1 },
                  { id: 88, attempts: 4 },
                ),
              ];
            }
            return [];
          },
          complete: async () => {},
          fail: async (_id, _err, opts) => {
            failOpts.push(opts ?? {});
            return { status: opts?.forceDead ? "dead" : "pending" };
          },
          findPendingIdsForOrder: async () => [],
          getOrderBundle: async () => null,
          lockCardSend: async () => async () => undefined,
          setTelegramMessageId: async () => {},
        },
        pochtaDeps: {
          store: makeStore().store,
          fetchImpl: async () => new Response("err", { status: 503 }),
        },
      });
      expect(failOpts[0]?.forceDead).toBe(true);
    }

    // Item 9: webhook fallback by external_ref, SINOV only for is_test=true, evtId 1..100 check
    {
      mockReadJsonSecret.mockResolvedValue({
        api_key: "op_live_abc",
        webhook_secret: WH_SECRET,
      });
      const upserts: unknown[] = [];
      let refQueryUsed = false;
      mockAdminDb.mockReturnValue({
        from: (table: string) => {
          if (table === "webhook_logs") {
            return {
              insert: () => ({
                select: () => ({
                  single: async () => ({ data: { id: 1 }, error: null }),
                }),
              }),
              update: () => ({ eq: async () => ({ error: null }) }),
            };
          }
          if (table === "integrations") {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: INT_A,
                        workspace_id: WS_A,
                        status: "connected",
                        secret_id: "sec-1",
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            };
          }
          if (table === "pochta_shipments") {
            return {
              select: () => ({
                eq: () => ({
                  eq: (col: string) => {
                    if (col === "external_ref") {
                      refQueryUsed = true;
                      return {
                        order: () => ({
                          limit: () => ({
                            maybeSingle: async () => ({
                              data: { id: SHIP_1, order_id: ORDER_1, is_test: true },
                              error: null,
                            }),
                          }),
                        }),
                      };
                    }
                    return {
                      order: () => ({
                        limit: () => ({
                          maybeSingle: async () => ({ data: null, error: null }),
                        }),
                      }),
                    };
                  },
                }),
              }),
            };
          }
          if (table === "outbox") {
            return {
              upsert: async (payload: unknown) => {
                upserts.push(payload);
                return { error: null };
              },
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
        rpc: async () => ({ data: true, error: null }),
      });

      const { POST } = await import(
        "@/app/api/webhooks/osonpochta/[integrationId]/route"
      );
      const nowSec = Math.floor(Date.now() / 1000);

      // (c) evtId > 100 -> 200 without enqueue
      const tooLongIdBody = JSON.stringify({
        id: "e".repeat(101),
        type: "shipment.status",
        data: { external_ref: "SEL1001", status: "delivered" },
      });
      const rLong = await POST(
        new Request(`https://sellera.uz/api/webhooks/osonpochta/${INT_A}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-oson-signature": signOson(WH_SECRET, nowSec, tooLongIdBody),
          },
          body: tooLongIdBody,
        }),
        { params: Promise.resolve({ integrationId: INT_A }) },
      );
      expect(rLong.status).toBe(200);
      expect(upserts).toHaveLength(0);

      // (a) + (b) test webhook matches is_test=true by external_ref -> enqueues pochta.sync
      const testBody = JSON.stringify({
        id: "evt_test_1",
        type: "shipment.status",
        data: { tracking: "12#MISS", external_ref: "SEL1001", status: "delivered" },
      });
      const rTest = await POST(
        new Request(`https://sellera.uz/api/webhooks/osonpochta/${INT_A}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-oson-signature": signOson(WH_SECRET, nowSec, testBody),
          },
          body: testBody,
        }),
        { params: Promise.resolve({ integrationId: INT_A }) },
      );
      expect(rTest.status).toBe(200);
      expect(refQueryUsed).toBe(true);
      expect(upserts).toHaveLength(1);
    }

    // Item 10: Telegram route continues on pochta_shipments query error without blocking ship
    {
      vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "tg-secret-item10");
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const rpcCalls: string[] = [];
      mockAdminDb.mockReturnValue({
        from: (table: string) => {
          if (table === "webhook_logs") {
            return {
              insert: () => ({
                select: () => ({
                  single: async () => ({ data: { id: 1 }, error: null }),
                }),
              }),
              update: () => ({ eq: async () => ({ error: null }) }),
            };
          }
          if (table === "workspaces") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: WS_A, telegram_chat_id: -1001 },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "orders") {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: ORDER_1,
                        stage: "placed",
                        fulfillment_status: "confirmed",
                        status_version: 0,
                        region: "Toshkent shahri",
                        district: "Chilonzor tumani",
                        address: "Qatortol 12",
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            };
          }
          if (table === "pochta_shipments") {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    in: () => ({
                      limit: () => ({
                        maybeSingle: async () => ({
                          data: null,
                          error: { message: "pochta_down" },
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
        rpc: async (fn: string) => {
          rpcCalls.push(fn);
          return {
            data: [{ changed: true, duplicate: false, armed: false }],
            error: null,
          };
        },
      });
      const { POST } = await import("@/app/api/webhooks/telegram/route");
      const rShip = await POST(
        new Request("https://sellera.uz/api/webhooks/telegram", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": "tg-secret-item10",
          },
          body: JSON.stringify({
            update_id: 9955,
            callback_query: {
              id: "cq-i10",
              from: { id: 10, first_name: "Op" },
              message: { message_id: 5, chat: { id: -1001 } },
              data: `ship:${ORDER_1}:v0`,
            },
          }),
        }),
      );
      expect(rShip.status).toBe(200);
      expect(rpcCalls).toEqual(["apply_operator_action"]);
      expect(errSpy).toHaveBeenCalled();
      errSpy.mockRestore();
    }

    // Item 11: stale attempt_no -> done; auto_deliver enable requires connected; render strips pochta:; X-Lang: uz
    {
      const fetchSpy = vi.fn();
      const rStale = await handlePochtaOutbox(
        makeOutboxRow("pochta.create", { shipment_id: SHIP_1, attempt_no: 1 }),
        {
          store: makeStore({
            getShipmentForHandler: async () => makeShip({ attemptNo: 2 }),
          }).store,
          fetchImpl: fetchSpy,
        },
      );
      expect(rStale).toEqual({ outcome: "done", note: "stale_attempt" });
      expect(fetchSpy).not.toHaveBeenCalled();

      const fakeDbNotConn = {
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: INT_A,
                    status: "connected",
                    secret_id: "sec-1",
                    config: { has_api_key: true, has_webhook_secret: false },
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        rpc: async () => ({ data: true, error: null }),
      };
      const enableErr = await setOsonPochtaAutoDeliver(
        fakeDbNotConn as never,
        "boss@sellera.uz",
        { workspaceId: WS_A, autoDeliver: true },
      );
      expect(enableErr.ok).toBe(false);

      const rendered = renderOrderMessage(
        baseRender({
          fulfillmentStatus: "shipped",
          auditEvents: [
            {
              type: "fulfillment",
              toValue: "shipped",
              actor: "pochta:Oson Pochta",
              createdAt: "2026-12-22T06:00:00.000Z",
            },
          ],
        }),
      );
      expect(rendered.text).toContain("🚚 Jo'natdi: Oson Pochta");
      expect(rendered.text).not.toContain("pochta:Oson Pochta");

      const seenXLang: string[] = [];
      await handlePochtaOutbox(
        makeOutboxRow("pochta.create", { shipment_id: SHIP_1, attempt_no: 1 }),
        {
          store: makeStore().store,
          fetchImpl: async (_url, init) => {
            const h = (init?.headers as Record<string, string>) ?? {};
            seenXLang.push(h["X-Lang"] ?? "");
            if (init?.method === "GET") {
              return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
            }
            return new Response(
              JSON.stringify({
                shipment: {
                  tracking: "12#XL",
                  status: "created",
                  is_test: false,
                  cod_amount: 150000,
                },
              }),
              { status: 201 },
            );
          },
        },
      );
      expect(seenXLang).toEqual(["uz", "uz"]);
    }
  });

  // Task 4a: constants verify 15s / 3m auto-refresh contract
  it("exports 15-second / 12-poll (3-minute) auto-refresh interval constants for verifying_key state", () => {
    expect(POCHTA_VERIFY_POLL_INTERVAL_MS).toBe(15_000);
    expect(POCHTA_VERIFY_MAX_POLLS).toBe(12);
    expect(POCHTA_VERIFY_POLL_INTERVAL_MS * POCHTA_VERIFY_MAX_POLLS).toBe(
      180_000,
    );
  });
});
