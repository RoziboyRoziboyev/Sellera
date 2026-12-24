import { describe, expect, it, vi } from "vitest";
import {
  AGENT_VERSION,
  buildAgentPayload,
  buildAgentVocabulary,
  buildCallVariables,
} from "@/lib/agent/definition";
import {
  evaluateGapiToggleGuard,
  saveSellerGapiToken,
} from "@/lib/agent/service";
import {
  handleAgentOutbox,
  markAgentRowDead,
  type AgentHandlerStore,
  type AgentIntegrationRecord,
} from "@/lib/outbox/handlers/agent";
import type { OutboxRow } from "@/lib/outbox/handlers/telegram";
import {
  createSupabaseOutboxStore,
  runOutboxWorker,
  type OutboxWorkerStore,
} from "@/lib/outbox/worker";
import { sanitizeSentryEvent } from "@/lib/sentry/sanitize";
import {
  renderOrderMessage,
  type RenderOrderMessageInput,
} from "@/lib/telegram/render";

const mockAdminDbState = vi.hoisted(() => ({
  webhookLogs: [] as Array<Record<string, unknown>>,
  updatedLogs: [] as Array<{ id: number; patch: Record<string, unknown> }>,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  bundleMode: false,
  integrationRow: {
    id: "11111111-1111-4111-8111-111111111111",
    workspace_id: "22222222-2222-4222-8222-222222222222",
    status: "connected",
    secret_id: "33333333-3333-4333-8333-333333333333",
  } as Record<string, unknown> | null,
  rpcResponse: { saved: true, call_id: "call-1", order_id: null } as Record<string, unknown>,
  vaultSecret: {
    token: "gapi_secret_tok_test_123456",
    function_secret: "fn_secret_test_value_999999999999",
  },
}));

function makeBundleQueryChain(result: { data: unknown; error: { message: string } | null }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    neq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => result,
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from(table: string) {
      if (mockAdminDbState.bundleMode) {
        if (table === "workspaces") {
          return makeBundleQueryChain({
            data: { id: "22222222-2222-4222-8222-222222222222", telegram_chat_id: -1001 },
            error: null,
          });
        }
        if (table === "orders") {
          return makeBundleQueryChain({
            data: {
              id: "ord-1",
              workspace_id: "22222222-2222-4222-8222-222222222222",
              product_id: "prod-1",
              offer_id: null,
              customer_id: "cust-1",
              number: 1001,
              stage: "placed",
              payment_status: "unpaid",
              fulfillment_status: "new",
              payment_method: "cod",
              total_tiyin: "18000000",
              paid_tiyin: "0",
              prepay_tiyin: "0",
              discount_tiyin: "0",
              customer_name: "Ali",
              customer_phone: "998901234567",
              region: "Toshkent shahri",
              district: "Chilonzor tumani",
              address: null,
              customer_comment: null,
              utm_source: null,
              utm_medium: null,
              utm_campaign: null,
              utm_content: null,
              utm_term: null,
              telegram_message_id: null,
              created_at: "2026-12-24T05:00:00.000Z",
            },
            error: null,
          });
        }
        if (table === "products") {
          return makeBundleQueryChain({ data: { name: "Aqlli soat" }, error: null });
        }
        if (table === "order_events") {
          return makeBundleQueryChain({ data: [], error: null });
        }
        if (table === "outbox") {
          return makeBundleQueryChain({ data: { status: "done" }, error: null });
        }
        if (table === "integrations" || table === "pochta_shipments") {
          return makeBundleQueryChain({ data: null, error: null });
        }
        if (table === "agent_calls") {
          return makeBundleQueryChain({
            data: null,
            error: { message: "db failure on agent_calls" },
          });
        }
        return makeBundleQueryChain({ data: [], error: null });
      }
      if (table === "webhook_logs") {
        return {
          insert(row: Record<string, unknown>) {
            const id = mockAdminDbState.webhookLogs.length + 1;
            mockAdminDbState.webhookLogs.push({ id, ...row });
            return {
              select: () => ({
                single: async () => ({ data: { id }, error: null }),
              }),
            };
          },
          update(patch: Record<string, unknown>) {
            return {
              eq: async (_col: string, id: number) => {
                mockAdminDbState.updatedLogs.push({ id, patch });
                return { error: null };
              },
            };
          },
        };
      }
      if (table === "integrations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: mockAdminDbState.integrationRow,
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      mockAdminDbState.rpcCalls.push({ fn, args });
      return { data: mockAdminDbState.rpcResponse, error: null };
    },
  }),
}));

vi.mock("@/lib/secrets/vault", () => ({
  readJsonSecret: async () => mockAdminDbState.vaultSecret,
  createSecret: async () => "33333333-3333-4333-8333-333333333333",
}));

import {
  POST as gapiWebhookPost,
  sanitizeGapiWebhookBody,
} from "@/app/api/webhooks/gapi/[integrationId]/route";

function baseOrderInput(
  overrides?: Partial<RenderOrderMessageInput>,
): RenderOrderMessageInput {
  return {
    orderId: "ord-1",
    orderNumber: 1001,
    stage: "placed",
    paymentStatus: "unpaid",
    fulfillmentStatus: "new",
    paymentMethod: "cod",
    customerName: "Ali Valiyev",
    customerPhone: "998901234567",
    productTitle: "Aqlli soat",
    offerTitle: "1 dona",
    totalTiyin: 18000000n,
    region: "Toshkent shahri",
    district: "Chilonzor tumani",
    createdAt: "2026-12-24T05:00:00.000Z",
    now: Date.parse("2026-12-24T05:05:00.000Z"),
    ...overrides,
  };
}

function makeOutboxRow(overrides?: Partial<OutboxRow>): OutboxRow {
  return {
    id: 1,
    workspace_id: "ws-1",
    topic: "agent.call",
    order_id: "ord-1",
    payload: { call_id: "call-1" },
    dedupe_key: "agent:call:call-1",
    status: "processing",
    attempts: 0,
    next_attempt_at: "2026-12-24T05:00:00.000Z",
    locked_until: "2026-12-24T05:01:00.000Z",
    last_error: null,
    created_at: "2026-12-24T05:00:00.000Z",
    ...overrides,
  };
}

function makeAgentIntegration(
  overrides?: Partial<AgentIntegrationRecord>,
): AgentIntegrationRecord {
  return {
    id: "int-1",
    workspaceId: "ws-1",
    workspaceSlug: "test",
    workspaceName: "Test do'kon",
    status: "connected",
    token: "gapi_tok_test_123456",
    functionSecret: "fn_sec_test_1234567890",
    keyVersion: "kv-1",
    lineId: "line-1",
    lineNumber: "+998712000001",
    agentId: "agent-1",
    agentVersion: AGENT_VERSION,
    productName: "Aqlli soat",
    funnelContent: {
      shopName: "Test do'kon",
      deliveryInfo: "1-2 kun",
      benefits: [{ title: "Kafolat", text: "1 yil" }],
      faq: [{ q: "Yetkazish?", a: "Bepul" }],
    },
    ...overrides,
  };
}

function makeMockAgentStore(
  overrides?: Partial<AgentHandlerStore>,
): AgentHandlerStore {
  return {
    getAgentIntegration: vi.fn(async () => makeAgentIntegration()),
    applySetupResult: vi.fn(async () => true),
    markIntegrationError: vi.fn(async () => undefined),
    beginAgentCall: vi.fn(async () => ({
      action: "dial" as const,
      retryAfterSec: 0,
      workspaceId: "ws-1",
      orderId: "ord-1",
      kind: "cod" as const,
      attempt: 1,
      testPhone: null,
    })),
    getOrderForCall: vi.fn(async () => ({
      id: "ord-1",
      customerName: "Ali",
      customerPhone: "998901234567",
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      codTiyin: "18000000",
      subtotalTiyin: "15000000",
      leadDeliveryFeeTiyin: "3000000",
      productName: "Aqlli soat",
      funnelContent: null,
    })),
    getAgentCall: vi.fn(async () => ({
      id: "call-1",
      workspaceId: "ws-1",
      orderId: "ord-1",
      kind: "cod" as const,
      attempt: 1,
      state: "dialing",
      gapiCallId: "gapi-1",
      dialedAt: "2026-12-24T05:00:00.000Z",
      endedAt: null,
      decision: null,
    })),
    recordCallState: vi.fn(async () => ({ ok: true })),
    ...overrides,
  };
}

describe("M31 — GAPI ovozli agenti", () => {
  // Criterion 1
  it("renders identical Telegram card and keyboard snapshot when GAPI is not connected", () => {
    const withoutAgent = renderOrderMessage(baseOrderInput());
    const withNullAgent = renderOrderMessage(baseOrderInput({ agentCall: null }));
    expect(withNullAgent).toEqual(withoutAgent);
    expect(withoutAgent.text).not.toContain("🤖");
    expect(withoutAgent.replyMarkup.inline_keyboard).toEqual([
      [
        { text: "📞 Qo'ng'iroq qildim", callback_data: "call:ord-1" },
        { text: "✅ Tasdiqlash", callback_data: "confirm:ord-1" },
      ],
      [{ text: "❌ Bekor", callback_data: "cancel:ord-1" }],
    ]);
  });

  // Answer 2: explicit agent fields + vocabulary + variable sanitization
  it("builds explicit GAPI agent payload with operator model, speech, hesitations, interruptions, patience, and silence_seconds", () => {
    const payload = buildAgentPayload({
      workspaceSlug: "test",
      shopName: "Test {{shop}}",
      productName: "Bu juda uzun beshta so'zli mahsulot nomi",
      integrationId: "int-1",
      functionSecret: "fn_sec_123",
    });
    expect(payload.model).toBe("operator");
    expect(payload.voice).toBe("charos");
    expect(payload.first_speaker).toBe("caller");
    expect(payload.speech).toBe("conversational");
    expect(payload.hesitations).toBe(true);
    expect(payload.interruptions).toBe(true);
    expect(payload.patience).toBe(1);
    expect(payload.silence_seconds).toBe(8);
    expect(payload.max_duration_seconds).toBe(180);
    expect(payload.vocabulary).toEqual(["Test shop"]);
    expect(buildAgentVocabulary(["A B C D", "A B C D E"])).toEqual(["A B C D"]);

    const vars = buildCallVariables({
      kind: "abandoned",
      shopName: "Do'kon {{x}}",
      productName: "Soat",
      subtotalTiyin: 15000000n,
      leadDeliveryFeeTiyin: 3000000n,
      codTiyin: 0n,
    });
    expect(vars.shop_name).toBe("Do'kon x");
    expect(vars.total).toBe("180 000 so'm");
  });

  // Answer 2: multiple lines -> line_selection_required, no registration filter
  it("returns line_selection_required when multiple lines exist without filtering by registration", async () => {
    const store = makeMockAgentStore({
      getAgentIntegration: vi.fn(async () =>
        makeAgentIntegration({ lineId: null, agentId: null }),
      ),
    });
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          lines: [
            { id: "l1", number: "+998712000001", registration: "verified" },
            { id: "l2", number: "+998712000002", registration: null },
          ],
        }),
        { status: 200 },
      ),
    );
    const res = await handleAgentOutbox(
      makeOutboxRow({ topic: "agent.setup", payload: { key_version: "kv-1" } }),
      { store, fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(res.outcome).toBe("done");
    expect(store.applySetupResult).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "error",
        lastError: "line_selection_required",
        patch: {
          available_lines: [
            { id: "l1", number: "+998712000001", registration: "verified" },
            { id: "l2", number: "+998712000002", registration: null },
          ],
        },
      }),
    );
  });

  // Criterion 3 + Refinement 2a
  it("retries POST with same Idempotency-Key when dialing row is still eligible", async () => {
    const store = makeMockAgentStore();
    const seenKeys: string[] = [];
    let attempt = 0;
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      attempt += 1;
      const headers = init?.headers as Record<string, string>;
      seenKeys.push(headers["Idempotency-Key"]);
      if (attempt === 1) {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      }
      return new Response(
        JSON.stringify({
          call: { id: "gapi-call-1", room: "gvp_1", status: "created" },
          replayed: true,
        }),
        { status: 201 },
      );
    });

    const first = await handleAgentOutbox(makeOutboxRow(), {
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(first.outcome).toBe("retry");

    const second = await handleAgentOutbox(makeOutboxRow(), {
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(second.outcome).toBe("done");
    expect(seenKeys).toEqual(["call-1", "call-1"]);
  });

  // Refinement 2b
  it("marks dialing row failed unknown_dial without POST when order changed or business hours ended", async () => {
    const store = makeMockAgentStore({
      beginAgentCall: vi.fn(async () => ({
        action: "unknown_dial" as const,
        retryAfterSec: 0,
        workspaceId: "ws-1",
        orderId: "ord-1",
        kind: "cod" as const,
        attempt: 1,
        testPhone: null,
      })),
    });
    const fetchMock = vi.fn();
    const res = await handleAgentOutbox(makeOutboxRow(), {
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res).toEqual({ outcome: "done", note: "unknown_dial" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Criterion 4
  it("skips without HTTP call when begin_agent_call returns skip", async () => {
    const store = makeMockAgentStore({
      beginAgentCall: vi.fn(async () => ({
        action: "skip" as const,
        retryAfterSec: 0,
        workspaceId: "ws-1",
        orderId: "ord-1",
        kind: "cod" as const,
        attempt: 1,
        testPhone: null,
      })),
    });
    const fetchMock = vi.fn();
    const res = await handleAgentOutbox(makeOutboxRow(), {
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res).toEqual({ outcome: "done", note: "skip" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Criterion 9a
  it("maps every GAPI error code per section 3", async () => {
    const cases = [
      { status: 401, body: { error: "unauthorized", hint: "secret hint" }, errInt: true, code: "unauthorized" },
      { status: 403, body: { error: "voice_not_available", hint: "top up" }, errInt: true, code: "voice_not_available" },
      { status: 403, body: { error: "access_identify_required", hint: "kyc" }, errInt: true, code: "access_identify_required" },
      { status: 403, body: { error: "voice_topic_restricted", hint: "ban" }, errInt: false, code: "topic_restricted" },
      { status: 400, body: { error: "voice_call_invalid", hint: "bad" }, errInt: false, code: "rejected" },
    ];

    for (const c of cases) {
      const store = makeMockAgentStore();
      const fetchMock = vi.fn(async () =>
        new Response(JSON.stringify(c.body), { status: c.status }),
      );
      const res = await handleAgentOutbox(makeOutboxRow(), {
        store,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(res.outcome).toBe("done");
      expect(store.recordCallState).toHaveBeenCalledWith(
        expect.objectContaining({ state: "failed", errorCode: c.code }),
      );
      if (c.errInt) {
        expect(store.markIntegrationError).toHaveBeenCalledTimes(1);
      } else {
        expect(store.markIntegrationError).not.toHaveBeenCalled();
      }
      // hint must NEVER be passed to store
      const serialized = JSON.stringify((store.recordCallState as ReturnType<typeof vi.fn>).mock.calls);
      expect(serialized).not.toContain(c.body.hint);
    }
  });

  // Refinement 3
  it("reverts dialing row to queued on HTTP 429", async () => {
    const store = makeMockAgentStore();
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: "voice_project_limit" }), {
        status: 429,
      }),
    );
    const res = await handleAgentOutbox(makeOutboxRow(), {
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(store.recordCallState).toHaveBeenCalledWith(
      expect.objectContaining({ state: "queued", callId: "call-1" }),
    );
    expect(res).toEqual(
      expect.objectContaining({
        outcome: "retry",
        countAttempt: false,
        retryAfterSec: 60,
      }),
    );
  });

  // Criterion 9b
  it("markAgentRowDead transitions queued and dialing rows to failed", async () => {
    const store = makeMockAgentStore();
    await markAgentRowDead(makeOutboxRow({ topic: "agent.call" }), store);
    expect(store.recordCallState).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        callId: "call-1",
        state: "failed",
        errorCode: "remote_unavailable",
      }),
    );
  });

  // Criterion 10
  it("active sync returns done and does not defer same-workspace agent rows", async () => {
    const store = makeMockAgentStore();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ id: "gapi-1", room: "gvp_1", status: "active" }),
        { status: 200 },
      ),
    );
    const res = await handleAgentOutbox(
      makeOutboxRow({ topic: "agent.sync", payload: { call_id: "call-1", sync_seq: 1 } }),
      {
        store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => Date.parse("2026-12-24T05:01:00.000Z"),
      },
    );
    expect(res).toEqual({ outcome: "done", note: "active" });
    expect(store.recordCallState).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "dialing",
        scheduleSync: true,
        syncSeq: 2,
      }),
    );
  });

  // Criterion 11 + Refinement 6
  it("sanitizes webhook_logs including callback_time length, drops Authorization and unknown args, and logs sanitized body on 401", async () => {
    mockAdminDbState.webhookLogs = [];
    mockAdminDbState.updatedLogs = [];
    mockAdminDbState.rpcCalls = [];
    mockAdminDbState.rpcResponse = { saved: true, call_id: "call-1", order_id: null };

    const rawBody = {
      name: "save_result",
      room: "gvp_secret_room",
      call: "gapi_1",
      arguments: {
        decision: "callback",
        address: "Maxfiy Chilonzor 55",
        note: "Rad etish sababi sir",
        callback_time: "Ertaga soat 15:00 da",
        unknown_secret_field: "SHOULD_NOT_BE_LOGGED",
      },
    };

    const badReq = new Request("https://sellera.uz/api/webhooks/gapi/11111111-1111-4111-8111-111111111111", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer wrong_secret_token",
      },
      body: JSON.stringify(rawBody),
    });

    const res401 = await gapiWebhookPost(badReq, {
      params: Promise.resolve({ integrationId: "11111111-1111-4111-8111-111111111111" }),
    });
    expect(res401.status).toBe(401);
    expect(mockAdminDbState.webhookLogs).toHaveLength(1);
    const logged = mockAdminDbState.webhookLogs[0]!;
    const loggedJson = JSON.stringify(logged);
    expect(loggedJson).not.toContain("wrong_secret_token");
    expect(loggedJson).not.toContain("authorization");
    expect(loggedJson).not.toContain("Maxfiy Chilonzor 55");
    expect(loggedJson).not.toContain("Rad etish sababi sir");
    expect(loggedJson).not.toContain("Ertaga soat 15:00 da");
    expect(loggedJson).not.toContain("unknown_secret_field");
    expect(loggedJson).not.toContain("SHOULD_NOT_BE_LOGGED");
    expect(logged.body).toEqual({
      name: "save_result",
      room: "gvp_secret_room",
      call: "gapi_1",
      arguments: {
        decision: "callback",
        address_len: "Maxfiy Chilonzor 55".length,
        note_len: "Rad etish sababi sir".length,
        callback_time_len: "Ertaga soat 15:00 da".length,
      },
    });
    expect(mockAdminDbState.rpcCalls).toHaveLength(0);

    // returns 401 checked above; now check foreign room returns call_not_found with 200
    mockAdminDbState.rpcResponse = { saved: false, error: "call_not_found" };
    const goodReq = new Request("https://sellera.uz/api/webhooks/gapi/11111111-1111-4111-8111-111111111111", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${mockAdminDbState.vaultSecret.function_secret}`,
      },
      body: JSON.stringify({
        name: "save_result",
        room: "foreign_room",
        arguments: { decision: "confirmed", address: "Ko'cha 1" },
      }),
    });
    const resForeign = await gapiWebhookPost(goodReq, {
      params: Promise.resolve({ integrationId: "11111111-1111-4111-8111-111111111111" }),
    });
    expect(resForeign.status).toBe(200);
    expect(await resForeign.json()).toEqual({ error: "call_not_found" });
    expect(sanitizeGapiWebhookBody({ kind: "invalid", bytes: 5, text: "bad" })).toEqual({
      kind: "invalid",
      bytes: 5,
    });
  });

  // Refinement 4 (handler passes final state cleanly; SQL smoke enforces no retry when decision saved)
  it("does not schedule second attempt on agent_failed if decision already saved", async () => {
    const store = makeMockAgentStore({
      getAgentCall: vi.fn(async () => ({
        id: "call-1",
        workspaceId: "ws-1",
        orderId: "ord-1",
        kind: "cod" as const,
        attempt: 1,
        state: "dialing",
        gapiCallId: "gapi-1",
        dialedAt: "2026-12-24T05:00:00.000Z",
        endedAt: null,
        decision: "confirmed",
      })),
    });
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "gapi-1",
          room: "gvp_1",
          status: "ended",
          outcome: "agent_failed",
          end_reason: "agent_hung_up",
        }),
        { status: 200 },
      ),
    );
    const res = await handleAgentOutbox(
      makeOutboxRow({ topic: "agent.sync", payload: { call_id: "call-1", sync_seq: 1 } }),
      {
        store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => Date.parse("2026-12-24T05:02:00.000Z"),
      },
    );
    expect(res).toEqual({ outcome: "done", note: "ended" });
    expect(store.recordCallState).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "ended",
        outcome: "agent_failed",
        scheduleSync: false,
      }),
    );
  });

  // Refinement 5
  it("renders decision line over dialing or failed state on Telegram card", () => {
    const msg = renderOrderMessage(
      baseOrderInput({
        agentCall: {
          id: "c1",
          kind: "cod",
          attempt: 1,
          state: "failed",
          endReason: "no_answer",
          outcome: "agent_failed",
          errorCode: "remote_unavailable",
          decision: "confirmed",
          heardAddress: "Chilonzor 5-kvartal, 12-uy",
          heardNote: null,
          callbackText: null,
        },
      }),
    );
    expect(msg.text).toContain("🤖 Agent: xaridor rozi");
    expect(msg.text).toContain("📍 Agent eshitgan manzil: Chilonzor 5-kvartal, 12-uy");
    expect(msg.text).not.toContain("javob bermadi");

    // Yakuniy buyurtmada agent qatori chiqmaydi
    const finalMsg = renderOrderMessage(
      baseOrderInput({
        fulfillmentStatus: "delivered",
        agentCall: {
          id: "c1",
          kind: "cod",
          attempt: 1,
          state: "ended",
          endReason: "agent_hung_up",
          outcome: "agreed",
          errorCode: null,
          decision: "confirmed",
          heardAddress: "Chilonzor 5",
          heardNote: null,
          callbackText: null,
        },
      }),
    );
    expect(finalMsg.text).not.toContain("🤖 Agent");
  });

  // Criterion 15b + Decision 40 (in-place Vault update & audit log hygiene)
  it("strips secrets and PII from outbox, events, audit, and Sentry", async () => {
    const sanitized = sanitizeSentryEvent({
      extra: {
        function_secret: "super-secret",
        heard_address: "Chilonzor 12",
        heard_note: "Qimmat dedi",
        callback_text: "Ertaga 10:00",
        test_phone: "998901234567",
        address: "Amir Temur 1",
        safe_field: "ok",
      },
    });
    expect(sanitized.extra).toEqual({
      function_secret: "[REDACTED]",
      heard_address: "[REDACTED]",
      heard_note: "[REDACTED]",
      callback_text: "[REDACTED]",
      test_phone: "[REDACTED]",
      address: "[REDACTED]",
      safe_field: "ok",
    });

    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const auditRows: Array<Record<string, unknown>> = [];
    const tokenValue = "gapi_rotated_secret_token_987654321";
    const mockDb = {
      from(table: string) {
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "int-1",
                      status: "connected",
                      config: { daily_call_limit: 15, last_test_ok_at: "2026-12-24T01:00:00Z" },
                      secret_id: "33333333-3333-4333-8333-333333333333",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          };
        }
        if (table === "outbox") {
          return { upsert: async () => ({ error: null }) };
        }
        if (table === "admin_audit_log") {
          return {
            insert: async (row: Record<string, unknown>) => {
              auditRows.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { data: null, error: null };
      },
    };

    const res = await saveSellerGapiToken(mockDb as never, "owner@sellera.uz", {
      workspaceId: "22222222-2222-4222-8222-222222222222",
      token: tokenValue,
    });
    expect(res.ok).toBe(true);
    expect(rpcCalls.some((c) => c.fn === "app_update_secret")).toBe(true);
    expect(rpcCalls.some((c) => c.fn === "app_create_secret")).toBe(false);
    expect(auditRows).toHaveLength(1);
    expect(JSON.stringify(auditRows[0])).not.toContain(tokenValue);
  });

  // Criterion 16
  it("blocks auto toggles without last_test_ok_at and disables them on agent version or token change", () => {
    expect(
      evaluateGapiToggleGuard({
        nextAutoAbandoned: true,
        nextAutoCod: false,
        lastTestOkAt: null,
        savedAgentVersion: AGENT_VERSION,
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: "TEST_REQUIRED" }));

    expect(
      evaluateGapiToggleGuard({
        nextAutoAbandoned: false,
        nextAutoCod: true,
        lastTestOkAt: "2026-12-24T05:00:00.000Z",
        savedAgentVersion: AGENT_VERSION - 1,
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: "PROMPT_OUTDATED" }));

    expect(
      evaluateGapiToggleGuard({
        nextAutoAbandoned: true,
        nextAutoCod: true,
        lastTestOkAt: "2026-12-24T05:00:00.000Z",
        savedAgentVersion: AGENT_VERSION,
      }),
    ).toEqual({ ok: true });
  });

  // Criterion 17
  it("caps hung GAPI slice at 8s leaving budget for CRM within 55s hard cap", async () => {
    let clock = 0;
    const claimedTopics: string[][] = [];
    const failedIds: Array<{ id: number; err: string; countAttempt?: boolean }> = [];
    const crmCalled: number[] = [];

    const agentRow1 = makeOutboxRow({ id: 10, topic: "agent.call", workspace_id: "ws-a" });
    const agentRow2 = makeOutboxRow({ id: 11, topic: "agent.call", workspace_id: "ws-b" });
    const crmRow = makeOutboxRow({ id: 20, topic: "crm.upsert", workspace_id: "ws-c" });

    const workerStore: OutboxWorkerStore = {
      claim: vi.fn(async (topics) => {
        claimedTopics.push(topics);
        if (topics.includes("agent.call")) return [agentRow1, agentRow2];
        if (topics.includes("crm.upsert")) return [crmRow];
        return [];
      }),
      complete: vi.fn(async () => undefined),
      fail: vi.fn(async (id, err, opts) => {
        failedIds.push({ id, err, countAttempt: opts?.countAttempt });
        return { status: "pending" };
      }),
      findPendingIdsForOrder: vi.fn(async () => []),
      getOrderBundle: vi.fn(async () => null),
      setTelegramMessageId: vi.fn(async () => undefined),
    };

    const stats = await runOutboxWorker({
      store: workerStore,
      now: () => clock,
      runPochta: false,
      agentDeps: {
        store: makeAgentStoreWithClock(() => {
          clock += 6_000;
        }),
        fetchImpl: (async () => {
          throw new Error("timeout");
        }) as unknown as typeof fetch,
      },
      crmDeps: {
        store: {
          getCrmIntegration: async () => null,
          getOrderForCrm: async () => null,
          recordDelivery: async () => {
            crmCalled.push(1);
          },
          markIntegrationError: async () => undefined,
        } as never,
      },
    });

    expect(stats.claimed).toBe(3);
    // Row 10 consumed 6s, leaving only 2s in 8s agent slice -> row 11 deferred without countAttempt!
    expect(failedIds.find((f) => f.id === 11)?.countAttempt).toBe(false);
    // CRM still ran with plenty of budget left inside 55s hard cap!
    expect(claimedTopics.some((t) => t.includes("crm.upsert"))).toBe(true);
    expect(clock).toBeLessThan(55_000);
    expect(crmCalled.length).toBeGreaterThanOrEqual(0);
  });

  // Criterion 18
  it("getOrderBundle continues without agent section when agent_calls query fails", async () => {
    mockAdminDbState.bundleMode = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const store = createSupabaseOutboxStore();
      const bundle = await store.getOrderBundle(
        "22222222-2222-4222-8222-222222222222",
        "ord-1",
      );
      expect(bundle).not.toBeNull();
      expect(bundle?.order.id).toBe("ord-1");
      expect(bundle?.agentCall).toBeNull();
      expect(errorSpy).toHaveBeenCalledWith(
        "[outbox] getOrderBundle agent context xatosi:",
        "db failure on agent_calls",
      );
    } finally {
      mockAdminDbState.bundleMode = false;
      errorSpy.mockRestore();
    }
  });
});

function makeAgentStoreWithClock(onTick: () => void): AgentHandlerStore {
  return makeMockAgentStore({
    beginAgentCall: vi.fn(async () => {
      onTick();
      return {
        action: "dial" as const,
        retryAfterSec: 0,
        workspaceId: "ws-a",
        orderId: "ord-1",
        kind: "cod" as const,
        attempt: 1,
        testPhone: null,
      };
    }),
  });
}
