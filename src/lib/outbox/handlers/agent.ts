import { adminDb } from "@/lib/db/admin";
import {
  AGENT_VERSION,
  buildAgentName,
  buildAgentPayload,
  buildCallVariables,
  type AgentCallKind,
} from "@/lib/agent/definition";
import type { AgentTranscriptTurn } from "@/lib/agent/call-view";
import {
  createGapiClient,
  GAPI_REQUEST_TIMEOUT_MS,
  type GapiResult,
} from "@/lib/agent/gapi-client";
import type { GapiVaultSecret } from "@/lib/agent/service";
import type {
  OutboxHandlerResult,
  OutboxRow,
} from "@/lib/outbox/handlers/telegram";
import { parseDbTiyin } from "@/lib/money";
import { readJsonSecret } from "@/lib/secrets/vault";

export const SUPPORTED_AGENT_OUTBOX_TOPICS = [
  "agent.setup",
  "agent.call",
  "agent.sync",
  "agent.transcript",
] as const;

export const AGENT_CALL_MAX_ATTEMPTS = 5;
export const AGENT_SYNC_TIMEOUT_MS = 30 * 60 * 1000;
export const AGENT_OUTCOME_GRACE_MS = 60 * 1000;
/** agent.setup dagi hamma so'rovga umumiy vaqt */
export const AGENT_SETUP_BUDGET_MS = 6_000;
/** Shundan kam qolsa PUT/POST boshlanmaydi: javobsiz POST ikkinchi agent ochishi mumkin */
export const AGENT_SETUP_WRITE_MIN_MS = 2_500;
/** Matn tayyor bo'lmasa shuncha urinishdan keyin jim to'xtaymiz, u GAPI kabinetida qoladi */
export const AGENT_TRANSCRIPT_ATTEMPTS = 4;

export interface AgentIntegrationRecord {
  id: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  status: "connected" | "error" | "disabled";
  token: string | null;
  functionSecret: string | null;
  keyVersion: string | null;
  lineId: string | null;
  lineNumber: string | null;
  agentId: string | null;
  agentVersion: number | null;
  productName: string;
  /** Faol sahifa narxi + yetkazish; faol sahifa yo'q bo'lsa null */
  activeFunnelTotalTiyin: string | null;
  funnelContent: {
    shopName?: string;
    deliveryInfo?: string;
    benefits?: Array<{ title?: string; text?: string }>;
    faq?: Array<{ q?: string; a?: string }>;
  } | null;
}

export interface BeginAgentCallResult {
  action:
    | "not_found"
    | "already_dialed"
    | "skip"
    | "defer"
    | "dial"
    | "unknown_dial";
  retryAfterSec: number;
  workspaceId: string | null;
  orderId: string | null;
  kind: AgentCallKind | null;
  attempt: number;
  testPhone: string | null;
}

export interface AgentOrderForCall {
  id: string;
  customerName: string;
  customerPhone: string;
  region: string | null;
  district: string | null;
  codTiyin: string;
  subtotalTiyin: string;
  leadDeliveryFeeTiyin: string;
  productName: string;
  funnelContent: {
    shopName?: string;
    deliveryInfo?: string;
    benefits?: Array<{ title?: string; text?: string }>;
    faq?: Array<{ q?: string; a?: string }>;
  } | null;
}

export interface AgentCallRecord {
  id: string;
  workspaceId: string;
  orderId: string | null;
  kind: AgentCallKind;
  attempt: number;
  state: string;
  gapiCallId: string | null;
  dialedAt: string | null;
  endedAt: string | null;
  decision: string | null;
}

export interface AgentHandlerStore {
  getAgentIntegration(
    workspaceId: string,
  ): Promise<AgentIntegrationRecord | null>;
  applySetupResult(params: {
    workspaceId: string;
    keyVersion: string;
    status: "connected" | "error";
    lastError: string | null;
    patch?: Record<string, unknown>;
  }): Promise<boolean>;
  markIntegrationError(
    workspaceId: string,
    lastError: string,
  ): Promise<void>;
  beginAgentCall(
    callId: string,
    nowIso?: string,
  ): Promise<BeginAgentCallResult>;
  getOrderForCall(
    workspaceId: string,
    orderId: string,
  ): Promise<AgentOrderForCall | null>;
  getAgentCall(
    workspaceId: string,
    callId: string,
  ): Promise<AgentCallRecord | null>;
  recordCallState(params: {
    workspaceId: string;
    callId: string;
    state: "queued" | "dialing" | "ended" | "failed" | "skipped";
    gapiCallId?: string | null;
    room?: string | null;
    endReason?: string | null;
    outcome?: string | null;
    errorCode?: string | null;
    durationSeconds?: number | null;
    chargedG?: number | null;
    scheduleSync?: boolean;
    syncSeq?: number;
    nowIso?: string;
  }): Promise<unknown>;
  saveTranscript(
    workspaceId: string,
    callId: string,
    turns: AgentTranscriptTurn[],
  ): Promise<void>;
}

export interface AgentHandlerDeps {
  store?: AgentHandlerStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

function asObj(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function parseFunnelContentLite(raw: unknown) {
  const obj = asObj(raw);
  return {
    shopName: typeof obj.shopName === "string" ? obj.shopName : undefined,
    deliveryInfo:
      typeof obj.deliveryInfo === "string" ? obj.deliveryInfo : undefined,
    benefits: Array.isArray(obj.benefits)
      ? (obj.benefits as Array<{ title?: string; text?: string }>)
      : undefined,
    faq: Array.isArray(obj.faq)
      ? (obj.faq as Array<{ q?: string; a?: string }>)
      : undefined,
  };
}

export function createSupabaseAgentStore(): AgentHandlerStore {
  const db = adminDb();

  return {
    async getAgentIntegration(workspaceId) {
      const [intRes, wsRes, funnelRes, productRes] = await Promise.all([
        db
          .from("integrations")
          .select("id, workspace_id, status, config, secret_id")
          .eq("workspace_id", workspaceId)
          .eq("provider", "gapi")
          .maybeSingle(),
        db
          .from("workspaces")
          .select("id, name, slug")
          .eq("id", workspaceId)
          .maybeSingle(),
        db
          .from("funnels")
          .select("product_id, content, status, price_tiyin, delivery_fee_tiyin")
          .eq("workspace_id", workspaceId)
          .eq("status", "active")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        db
          .from("products")
          .select("id, name")
          .eq("workspace_id", workspaceId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (intRes.error) {
        throw new Error(`GAPI integratsiya o'qishda xato: ${intRes.error.message}`);
      }
      if (wsRes.error) {
        throw new Error(`Workspace o'qishda xato: ${wsRes.error.message}`);
      }
      if (!intRes.data || !wsRes.data) return null;

      const cfg = asObj(intRes.data.config);
      let token: string | null = null;
      let functionSecret: string | null = null;
      if (intRes.data.status !== "disabled" && intRes.data.secret_id) {
        const parsed = await readJsonSecret<GapiVaultSecret>(
          String(intRes.data.secret_id),
        );
        token = parsed?.token?.trim() || null;
        functionSecret = parsed?.function_secret?.trim() || null;
      }

      let productName = productRes.data?.name
        ? String(productRes.data.name)
        : "Mahsulot";
      if (funnelRes.data?.product_id) {
        const { data: prod } = await db
          .from("products")
          .select("name")
          .eq("workspace_id", workspaceId)
          .eq("id", String(funnelRes.data.product_id))
          .maybeSingle();
        if (prod?.name) productName = String(prod.name);
      }

      return {
        id: String(intRes.data.id),
        workspaceId: String(intRes.data.workspace_id),
        workspaceSlug: String(wsRes.data.slug),
        workspaceName: String(wsRes.data.name),
        status: intRes.data.status as "connected" | "error" | "disabled",
        token,
        functionSecret,
        keyVersion:
          typeof cfg.key_version === "string" && cfg.key_version.trim()
            ? cfg.key_version.trim()
            : null,
        lineId:
          typeof cfg.line_id === "string" && cfg.line_id.trim()
            ? cfg.line_id.trim()
            : null,
        lineNumber:
          typeof cfg.line_number === "string" && cfg.line_number.trim()
            ? cfg.line_number.trim()
            : null,
        agentId:
          typeof cfg.agent_id === "string" && cfg.agent_id.trim()
            ? cfg.agent_id.trim()
            : null,
        agentVersion:
          typeof cfg.agent_version === "number" ? cfg.agent_version : null,
        productName,
        activeFunnelTotalTiyin: funnelRes.data
          ? (
              parseDbTiyin(funnelRes.data.price_tiyin) +
              parseDbTiyin(funnelRes.data.delivery_fee_tiyin)
            ).toString()
          : null,
        funnelContent: funnelRes.data?.content
          ? parseFunnelContentLite(funnelRes.data.content)
          : null,
      };
    },

    async applySetupResult(params) {
      const { data, error } = await db.rpc("apply_agent_setup_result", {
        p_workspace_id: params.workspaceId,
        p_key_version: params.keyVersion,
        p_status: params.status,
        p_last_error: params.lastError,
        p_patch: params.patch ?? {},
      });
      if (error) {
        throw new Error(`apply_agent_setup_result xatosi: ${error.message}`);
      }
      return Boolean(data);
    },

    async markIntegrationError(workspaceId, lastError) {
      const { error } = await db
        .from("integrations")
        .update({ status: "error", last_error: lastError })
        .eq("workspace_id", workspaceId)
        .eq("provider", "gapi")
        .neq("status", "disabled");
      if (error) {
        throw new Error(`GAPI error holatini yozishda xato: ${error.message}`);
      }
    },

    async beginAgentCall(callId, nowIso) {
      const { data, error } = await db.rpc("begin_agent_call", {
        p_call_id: callId,
        ...(nowIso ? { p_now: nowIso } : {}),
      });
      if (error) {
        throw new Error(`begin_agent_call xatosi: ${error.message}`);
      }
      const row = (Array.isArray(data) ? data[0] : data) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        return {
          action: "not_found",
          retryAfterSec: 0,
          workspaceId: null,
          orderId: null,
          kind: null,
          attempt: 0,
          testPhone: null,
        };
      }
      return {
        action: String(row.action) as BeginAgentCallResult["action"],
        retryAfterSec: Number(row.retry_after_sec ?? 0),
        workspaceId: row.workspace_id ? String(row.workspace_id) : null,
        orderId: row.order_id ? String(row.order_id) : null,
        kind: row.kind ? (String(row.kind) as BeginAgentCallResult["kind"]) : null,
        attempt: Number(row.attempt ?? 0),
        testPhone: row.test_phone ? String(row.test_phone) : null,
      };
    },

    async getOrderForCall(workspaceId, orderId) {
      const { data: order, error } = await db
        .from("orders")
        .select(
          "id, product_id, funnel_id, customer_name, customer_phone, region, district, cod_tiyin, subtotal_tiyin, lead_delivery_fee_tiyin",
        )
        .eq("workspace_id", workspaceId)
        .eq("id", orderId)
        .maybeSingle();

      if (error) {
        throw new Error(`Buyurtmani o'qishda xato: ${error.message}`);
      }
      if (!order) return null;

      const [prodRes, funnelRes] = await Promise.all([
        db
          .from("products")
          .select("name")
          .eq("workspace_id", workspaceId)
          .eq("id", String(order.product_id))
          .maybeSingle(),
        db
          .from("funnels")
          .select("content")
          .eq("workspace_id", workspaceId)
          .eq("id", String(order.funnel_id))
          .maybeSingle(),
      ]);

      return {
        id: String(order.id),
        customerName: String(order.customer_name),
        customerPhone: String(order.customer_phone),
        region: order.region ? String(order.region) : null,
        district: order.district ? String(order.district) : null,
        codTiyin: String(order.cod_tiyin),
        subtotalTiyin: String(order.subtotal_tiyin),
        leadDeliveryFeeTiyin: String(order.lead_delivery_fee_tiyin),
        productName: prodRes.data?.name ? String(prodRes.data.name) : "Mahsulot",
        funnelContent: funnelRes.data?.content
          ? parseFunnelContentLite(funnelRes.data.content)
          : null,
      };
    },

    async getAgentCall(workspaceId, callId) {
      const { data, error } = await db
        .from("agent_calls")
        .select(
          "id, workspace_id, order_id, kind, attempt, state, gapi_call_id, dialed_at, ended_at, decision",
        )
        .eq("workspace_id", workspaceId)
        .eq("id", callId)
        .maybeSingle();
      if (error) {
        throw new Error(`agent_calls o'qishda xato: ${error.message}`);
      }
      if (!data) return null;
      return {
        id: String(data.id),
        workspaceId: String(data.workspace_id),
        orderId: data.order_id ? String(data.order_id) : null,
        kind: String(data.kind) as AgentCallRecord["kind"],
        attempt: Number(data.attempt),
        state: String(data.state),
        gapiCallId: data.gapi_call_id ? String(data.gapi_call_id) : null,
        dialedAt: data.dialed_at ? String(data.dialed_at) : null,
        endedAt: data.ended_at ? String(data.ended_at) : null,
        decision: data.decision ? String(data.decision) : null,
      };
    },

    async recordCallState(params) {
      const { data, error } = await db.rpc("record_agent_call_state", {
        p_workspace_id: params.workspaceId,
        p_call_id: params.callId,
        p_state: params.state,
        p_gapi_call_id: params.gapiCallId ?? null,
        p_room: params.room ?? null,
        p_end_reason: params.endReason ?? null,
        p_outcome: params.outcome ?? null,
        p_error_code: params.errorCode ?? null,
        p_duration_seconds: params.durationSeconds ?? null,
        p_charged_g: params.chargedG ?? null,
        p_schedule_sync: params.scheduleSync ?? false,
        p_sync_seq: params.syncSeq ?? 1,
        ...(params.nowIso ? { p_now: params.nowIso } : {}),
      });
      if (error) {
        throw new Error(`record_agent_call_state xatosi: ${error.message}`);
      }
      return data;
    },

    async saveTranscript(workspaceId, callId, turns) {
      const { error } = await db.rpc("save_agent_transcript", {
        p_workspace_id: workspaceId,
        p_call_id: callId,
        p_transcript: turns,
      });
      if (error) throw new Error(`save_agent_transcript xatosi: ${error.message}`);
    },
  };
}

export async function markAgentRowDead(
  row: OutboxRow,
  store: AgentHandlerStore,
): Promise<void> {
  if (row.topic === "agent.setup") {
    const keyVersion =
      typeof row.payload?.key_version === "string"
        ? row.payload.key_version.trim()
        : "";
    if (!keyVersion) return;
    await store.applySetupResult({
      workspaceId: row.workspace_id,
      keyVersion,
      status: "error",
      lastError: "remote_unavailable",
    });
    return;
  }

  const callId =
    typeof row.payload?.call_id === "string" ? row.payload.call_id.trim() : "";
  if (!callId) return;

  if (row.topic === "agent.call" || row.topic === "agent.sync") {
    await store.recordCallState({
      workspaceId: row.workspace_id,
      callId,
      state: "failed",
      errorCode: "remote_unavailable",
    });
  }
}

/** agent.setup dagi muvaffaqiyatsiz so'rov natijasi */
async function handleSetupFailure(
  res: Extract<GapiResult<unknown>, { ok: false }>,
  markError: (lastError: string, patch?: Record<string, unknown>) => Promise<unknown>,
  rejectOther4xx: boolean,
): Promise<OutboxHandlerResult> {
  const closed =
    res.status === 401
      ? "invalid_token"
      : res.status === 403 &&
          (res.code === "voice_not_available" || res.code === "access_identify_required")
        ? res.code
        : null;
  if (closed) {
    await markError(closed);
    return { outcome: "done", note: closed };
  }
  if (res.status === 429) {
    return {
      outcome: "retry",
      error: "rate_limited",
      retryAfterSec: res.code === "voice_project_limit" ? 60 : (res.retryAfterSec ?? 300),
      countAttempt: false,
    };
  }
  if (rejectOther4xx && res.status !== null && res.status >= 400 && res.status < 500) {
    const code = res.code ?? "rejected";
    await markError(code);
    return { outcome: "done", note: code };
  }
  return { outcome: "retry", error: "gapi_unavailable", countAttempt: true };
}

async function handleAgentSetup(
  row: OutboxRow,
  store: AgentHandlerStore,
  deps: AgentHandlerDeps | undefined,
  now: () => number,
): Promise<OutboxHandlerResult> {
  const keyVersion =
    typeof row.payload?.key_version === "string"
      ? row.payload.key_version.trim()
      : "";
  const integration = await store.getAgentIntegration(row.workspace_id);
  if (
    !keyVersion ||
    !integration ||
    integration.status === "disabled" ||
    !integration.token ||
    !integration.functionSecret ||
    integration.keyVersion !== keyVersion
  ) {
    return { outcome: "done", note: "stale_or_disabled" };
  }

  const nowMs = now();
  const timeLeft = () => nowMs + AGENT_SETUP_BUDGET_MS - now();
  const client = createGapiClient({
    fetchImpl: deps?.fetchImpl,
    timeoutMs: () => Math.min(deps?.timeoutMs ?? GAPI_REQUEST_TIMEOUT_MS, timeLeft()),
  });
  const markError = (lastError: string, patch?: Record<string, unknown>) =>
    store.applySetupResult({
      workspaceId: row.workspace_id,
      keyVersion,
      status: "error",
      lastError,
      ...(patch ? { patch } : {}),
    });

  // Agent hali yo'q bo'lsa, POST dan oldin ro'yxatdan qidiramiz: oldingi POST javobsiz qolgan bo'lishi mumkin
  const [linesRes, agentsRes] = await Promise.all([
    client.listLines(integration.token),
    integration.agentId ? null : client.listAgents(integration.token),
  ]);
  if (!linesRes.ok) return handleSetupFailure(linesRes, markError, false);

  // registration bo'yicha filtr qo'yilmaydi — faqat ko'rsatiladi
  const availableLines = linesRes.data.map((l) => ({
    id: l.id,
    number: l.number,
    registration: l.registration,
  }));

  if (availableLines.length === 0) {
    await markError("line_not_found", { available_lines: [] });
    return { outcome: "done", note: "line_not_found" };
  }

  // Token boshqa loyihadan bo'lsa eski raqam ro'yxatda yo'q: bitta raqam o'zi tanlanadi
  const chosenLine =
    availableLines.find((l) => l.id === integration.lineId) ??
    (availableLines.length === 1 ? availableLines[0]! : null);
  if (!chosenLine) {
    await markError("line_selection_required", {
      available_lines: availableLines,
      ...(integration.lineId ? { line_id: null, line_number: null } : {}),
    });
    return { outcome: "done", note: "line_selection_required" };
  }

  let targetAgentId = integration.agentId;
  if (agentsRes?.ok) {
    const expectedName = buildAgentName(integration.workspaceSlug);
    targetAgentId = agentsRes.data.find((a) => a.name === expectedName)?.id ?? null;
  } else if (agentsRes) {
    // Faqat 2xx, lekin shakli notanish javobda POST mumkin; aks holda ikkinchi agent ochilib qoladi
    const unknownShape =
      agentsRes.kind === "invalid_response" && agentsRes.status !== null;
    if (!unknownShape) return handleSetupFailure(agentsRes, markError, false);
  }

  const shopName = integration.funnelContent?.shopName || integration.workspaceName;
  const payload = buildAgentPayload({
    workspaceSlug: integration.workspaceSlug,
    shopName,
    productName: integration.productName,
    integrationId: integration.id,
    functionSecret: integration.functionSecret,
    deliveryInfo: integration.funnelContent?.deliveryInfo,
    benefits: integration.funnelContent?.benefits,
    faq: integration.funnelContent?.faq,
  });

  if (timeLeft() < AGENT_SETUP_WRITE_MIN_MS) {
    return { outcome: "retry", error: "setup_budget_exceeded", countAttempt: true };
  }

  const agentRes = targetAgentId
    ? await client.updateAgent(integration.token, targetAgentId, payload)
    : await client.createAgent(integration.token, payload);

  if (!agentRes.ok) {
    if (agentRes.status === 404 && targetAgentId) {
      // Agent bu tokenning loyihasida yo'q: keyingi urinish qidiradi yoki yangisini ochadi
      await markError("agent_not_found", { agent_id: null });
      return { outcome: "retry", error: "agent_not_found", countAttempt: true };
    }
    return handleSetupFailure(agentRes, markError, true);
  }

  await store.applySetupResult({
    workspaceId: row.workspace_id,
    keyVersion,
    status: "connected",
    lastError: null,
    patch: {
      available_lines: availableLines,
      line_id: chosenLine.id,
      line_number: chosenLine.number,
      agent_id: agentRes.data.id,
      agent_version: AGENT_VERSION,
      verified_at: new Date(nowMs).toISOString(),
    },
  });

  return { outcome: "done", note: "connected" };
}

async function handleAgentCall(
  row: OutboxRow,
  store: AgentHandlerStore,
  client: ReturnType<typeof createGapiClient>,
  nowMs: number,
): Promise<OutboxHandlerResult> {
  const callId =
    typeof row.payload?.call_id === "string" ? row.payload.call_id.trim() : "";
  if (!callId) {
    return {
      outcome: "retry",
      error: "missing_call_id",
      countAttempt: false,
      forceDead: true,
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const begin = await store.beginAgentCall(callId, nowIso);

  if (
    begin.action === "not_found" ||
    begin.action === "already_dialed" ||
    begin.action === "skip" ||
    begin.action === "unknown_dial"
  ) {
    return { outcome: "done", note: begin.action };
  }

  if (begin.action === "defer") {
    return {
      outcome: "retry",
      error: "outside_business_hours",
      retryAfterSec: Math.max(60, begin.retryAfterSec),
      countAttempt: false,
      leaveLocked: true,
    };
  }

  const integration = await store.getAgentIntegration(row.workspace_id);
  if (
    !integration ||
    integration.status !== "connected" ||
    !integration.token ||
    !integration.lineId ||
    !integration.agentId
  ) {
    await store.recordCallState({
      workspaceId: row.workspace_id,
      callId,
      state: "failed",
      errorCode: "not_connected",
      nowIso,
    });
    return { outcome: "done", note: "not_connected" };
  }

  let toPhone = "";
  let variables: ReturnType<typeof buildCallVariables>;

  if (begin.kind === "test") {
    if (!begin.testPhone) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "skipped",
        nowIso,
      });
      return { outcome: "done", note: "missing_test_phone" };
    }
    if (!integration.activeFunnelTotalTiyin) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "failed",
        errorCode: "no_active_funnel",
        nowIso,
      });
      return { outcome: "done", note: "no_active_funnel" };
    }
    toPhone = `+${begin.testPhone.replace(/^\+/, "")}`;
    variables = buildCallVariables({
      kind: "test",
      shopName: integration.funnelContent?.shopName || integration.workspaceName,
      clientName: "Asoschi",
      productName: integration.productName,
      codTiyin: integration.activeFunnelTotalTiyin,
      deliveryInfo: integration.funnelContent?.deliveryInfo,
      benefits: integration.funnelContent?.benefits,
      faq: integration.funnelContent?.faq,
      region: "Toshkent shahri",
    });
  } else {
    if (!begin.orderId) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "skipped",
        nowIso,
      });
      return { outcome: "done", note: "missing_order_id" };
    }
    const order = await store.getOrderForCall(row.workspace_id, begin.orderId);
    if (!order) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "skipped",
        nowIso,
      });
      return { outcome: "done", note: "order_not_found" };
    }
    toPhone = `+${order.customerPhone.replace(/^\+/, "")}`;
    const fc = order.funnelContent ?? integration.funnelContent;
    variables = buildCallVariables({
      kind: begin.kind ?? "cod",
      shopName: fc?.shopName || integration.workspaceName,
      clientName: order.customerName,
      productName: order.productName,
      codTiyin: order.codTiyin,
      subtotalTiyin: order.subtotalTiyin,
      leadDeliveryFeeTiyin: order.leadDeliveryFeeTiyin,
      deliveryInfo: fc?.deliveryInfo,
      benefits: fc?.benefits,
      faq: fc?.faq,
      region: order.region,
      district: order.district,
    });
  }

  const callRes = await client.createCall(integration.token, {
    agentId: integration.agentId,
    to: toPhone,
    from: integration.lineId,
    variables,
    idempotencyKey: callId,
  });

  if (!callRes.ok) {
    // 401 -> integratsiya error + call failed
    if (callRes.status === 401) {
      await store.markIntegrationError(row.workspace_id, "invalid_token");
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "failed",
        errorCode: "unauthorized",
        nowIso,
      });
      return { outcome: "done", note: "unauthorized" };
    }

    // 403 voice_not_available / access_identify_required -> integratsiya error
    if (
      callRes.status === 403 &&
      (callRes.code === "voice_not_available" ||
        callRes.code === "access_identify_required")
    ) {
      await store.markIntegrationError(row.workspace_id, callRes.code);
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "failed",
        errorCode: callRes.code,
        nowIso,
      });
      return { outcome: "done", note: callRes.code };
    }

    // 403 voice_topic_restricted -> faqat shu qo'ng'iroq failed
    if (callRes.status === 403 && callRes.code === "voice_topic_restricted") {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "failed",
        errorCode: "topic_restricted",
        nowIso,
      });
      return { outcome: "done", note: "topic_restricted" };
    }

    // 429 -> Tuzatish #3: qo'ng'iroq ketmagan, qatorni queued ga qaytaramiz
    if (callRes.status === 429) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "queued",
        nowIso,
      });
      const retryAfterSec =
        callRes.code === "voice_project_limit"
          ? 60
          : (callRes.retryAfterSec ?? 300);
      return {
        outcome: "retry",
        error: callRes.code ?? "rate_limited",
        retryAfterSec,
        countAttempt: false,
      };
    }

    // 400 voice_call_invalid va boshqa 4xx -> shu qo'ng'iroq failed, rejected
    if (callRes.status !== null && callRes.status >= 400 && callRes.status < 500) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "failed",
        errorCode: "rejected",
        nowIso,
      });
      return { outcome: "done", note: callRes.code ?? "rejected" };
    }

    // 5xx, timeout, buzuq javob -> qator dialing da qoladi (o'sha Idempotency-Key bilan retry!)
    return {
      outcome: "retry",
      error: callRes.code ?? "gapi_unavailable",
      countAttempt: true,
    };
  }

  await store.recordCallState({
    workspaceId: row.workspace_id,
    callId,
    state: "dialing",
    gapiCallId: callRes.data.id,
    room: callRes.data.room,
    scheduleSync: true,
    syncSeq: 1,
    nowIso,
  });

  return { outcome: "done", note: "dialed" };
}

async function handleAgentSync(
  row: OutboxRow,
  store: AgentHandlerStore,
  client: ReturnType<typeof createGapiClient>,
  nowMs: number,
): Promise<OutboxHandlerResult> {
  const callId =
    typeof row.payload?.call_id === "string" ? row.payload.call_id.trim() : "";
  const syncSeq =
    typeof row.payload?.sync_seq === "number" && row.payload.sync_seq >= 1
      ? Math.trunc(row.payload.sync_seq)
      : 1;

  if (!callId) {
    return {
      outcome: "retry",
      error: "missing_call_id",
      countAttempt: false,
      forceDead: true,
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const call = await store.getAgentCall(row.workspace_id, callId);
  if (!call || call.state === "ended" || call.state === "failed" || call.state === "skipped") {
    return { outcome: "done", note: "already_done" };
  }

  if (!call.gapiCallId) {
    await store.recordCallState({
      workspaceId: row.workspace_id,
      callId,
      state: "failed",
      errorCode: "missing_gapi_call_id",
      nowIso,
    });
    return { outcome: "done", note: "missing_gapi_call_id" };
  }

  const dialedMs = call.dialedAt ? Date.parse(call.dialedAt) : NaN;
  if (Number.isFinite(dialedMs) && nowMs - dialedMs >= AGENT_SYNC_TIMEOUT_MS) {
    await store.recordCallState({
      workspaceId: row.workspace_id,
      callId,
      state: "failed",
      errorCode: "sync_timeout",
      nowIso,
    });
    return { outcome: "done", note: "sync_timeout" };
  }

  const integration = await store.getAgentIntegration(row.workspace_id);
  if (!integration || !integration.token || integration.status === "disabled") {
    await store.recordCallState({
      workspaceId: row.workspace_id,
      callId,
      state: "failed",
      errorCode: "not_connected",
      nowIso,
    });
    return { outcome: "done", note: "not_connected" };
  }

  const res = await client.getCall(integration.token, call.gapiCallId);
  if (!res.ok) {
    if (res.status === 401) {
      await store.markIntegrationError(row.workspace_id, "invalid_token");
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "failed",
        errorCode: "unauthorized",
        nowIso,
      });
      return { outcome: "done", note: "unauthorized" };
    }
    if (res.status === 429) {
      return {
        outcome: "retry",
        error: res.code ?? "rate_limited",
        retryAfterSec:
          res.code === "voice_project_limit"
            ? 60
            : (res.retryAfterSec ?? 300),
        countAttempt: false,
      };
    }
    if (res.status !== null && res.status >= 400 && res.status < 500) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "failed",
        errorCode: "sync_rejected",
        nowIso,
      });
      return { outcome: "done", note: res.code ?? "sync_rejected" };
    }
    return {
      outcome: "retry",
      error: res.code ?? "gapi_unavailable",
      countAttempt: true,
    };
  }

  const remote = res.data;
  // created / active -> done + keyingi agent.sync (retry emas!)
  if (remote.status === "created" || remote.status === "active") {
    await store.recordCallState({
      workspaceId: row.workspace_id,
      callId,
      state: "dialing",
      gapiCallId: remote.id,
      room: remote.room,
      durationSeconds: remote.durationSeconds,
      chargedG: remote.chargedG,
      scheduleSync: true,
      syncSeq: syncSeq + 1,
      nowIso,
    });
    return { outcome: "done", note: remote.status };
  }

  if (remote.status === "ended") {
    const remoteEndedMs = remote.endedAt
      ? Date.parse(remote.endedAt)
      : call.endedAt
        ? Date.parse(call.endedAt)
        : NaN;
    const withinOutcomeGrace =
      !Number.isFinite(remoteEndedMs) ||
      nowMs - remoteEndedMs < AGENT_OUTCOME_GRACE_MS;

    if (!remote.outcome && withinOutcomeGrace) {
      await store.recordCallState({
        workspaceId: row.workspace_id,
        callId,
        state: "ended",
        gapiCallId: remote.id,
        room: remote.room,
        endReason: remote.endReason,
        durationSeconds: remote.durationSeconds,
        chargedG: remote.chargedG,
        scheduleSync: true,
        syncSeq: syncSeq + 1,
        nowIso,
      });
      return { outcome: "done", note: "awaiting_outcome" };
    }

    await store.recordCallState({
      workspaceId: row.workspace_id,
      callId,
      state: "ended",
      gapiCallId: remote.id,
      room: remote.room,
      endReason: remote.endReason,
      outcome: remote.outcome,
      durationSeconds: remote.durationSeconds,
      chargedG: remote.chargedG,
      scheduleSync: false,
      nowIso,
    });
    return { outcome: "done", note: "ended" };
  }

  await store.recordCallState({
    workspaceId: row.workspace_id,
    callId,
    state: "failed",
    gapiCallId: remote.id,
    room: remote.room,
    endReason: remote.endReason,
    outcome: remote.outcome,
    errorCode: remote.endReason ?? "call_failed",
    durationSeconds: remote.durationSeconds,
    chargedG: remote.chargedG,
    scheduleSync: false,
    nowIso,
  });
  return { outcome: "done", note: "failed" };
}

async function handleAgentTranscript(
  row: OutboxRow,
  store: AgentHandlerStore,
  client: ReturnType<typeof createGapiClient>,
): Promise<OutboxHandlerResult> {
  const callId =
    typeof row.payload?.call_id === "string" ? row.payload.call_id.trim() : "";
  const call = callId ? await store.getAgentCall(row.workspace_id, callId) : null;
  if (!call?.gapiCallId || !call.orderId) return { outcome: "done", note: "no_call" };

  const integration = await store.getAgentIntegration(row.workspace_id);
  if (!integration?.token || integration.status === "disabled") {
    return { outcome: "done", note: "not_connected" };
  }

  const res = await client.getTranscript(integration.token, call.gapiCallId);
  if (res.ok && res.data.length > 0) {
    await store.saveTranscript(row.workspace_id, callId, res.data);
    return { outcome: "done", note: "saved" };
  }
  if (!res.ok && res.status === 429) {
    return {
      outcome: "retry",
      error: "rate_limited",
      retryAfterSec: res.retryAfterSec ?? 300,
      countAttempt: false,
    };
  }
  if (!res.ok && (res.status === 401 || res.status === 403)) {
    return { outcome: "done", note: "transcript_forbidden" };
  }
  // 404 — matn hali tayyor emas; 5xx va timeout ham shu yo'ldan
  if (row.attempts + 1 >= AGENT_TRANSCRIPT_ATTEMPTS) {
    return { outcome: "done", note: "transcript_unavailable" };
  }
  return { outcome: "retry", error: "transcript_not_ready", countAttempt: true };
}

export async function handleAgentOutbox(
  row: OutboxRow,
  deps?: AgentHandlerDeps,
): Promise<OutboxHandlerResult> {
  const store = deps?.store ?? createSupabaseAgentStore();
  const client = createGapiClient({
    fetchImpl: deps?.fetchImpl,
    timeoutMs: deps?.timeoutMs ?? GAPI_REQUEST_TIMEOUT_MS,
  });
  const nowMs = (deps?.now ?? Date.now)();

  if (row.topic === "agent.setup") {
    return handleAgentSetup(row, store, deps, deps?.now ?? Date.now);
  }
  if (row.topic === "agent.transcript") {
    return handleAgentTranscript(row, store, client);
  }
  if (row.topic === "agent.call") {
    return handleAgentCall(row, store, client, nowMs);
  }
  if (row.topic === "agent.sync") {
    return handleAgentSync(row, store, client, nowMs);
  }

  return {
    outcome: "retry",
    error: `Qo'llab-quvvatlanmaydigan agent mavzusi: ${row.topic}`,
    countAttempt: false,
  };
}
