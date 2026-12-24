import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AGENT_VERSION } from "@/lib/agent/definition";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import { normalize as normalizePhone } from "@/lib/phone";
import { readJsonSecret } from "@/lib/secrets/vault";

export interface GapiVaultSecret {
  token: string;
  function_secret: string;
}

export interface GapiAvailableLine {
  id: string;
  number: string;
  registration: string | null;
}

export interface GapiAdminSnapshot {
  configured: boolean;
  status: "not_connected" | "connected" | "error" | "disabled";
  lastError: string | null;
  lineId: string | null;
  lineNumber: string | null;
  availableLines: GapiAvailableLine[];
  agentId: string | null;
  agentVersion: number | null;
  currentAgentVersion: number;
  promptOutdated: boolean;
  verifiedAt: string | null;
  lastTestOkAt: string | null;
  autoAbandoned: boolean;
  autoCod: boolean;
  autoForm: boolean;
  /** Pro yoki Agency (yoki tarifsiz eski do'kon), sinov davri emas */
  planAllowed: boolean;
  dailyCallLimit: number;
  todayStats: {
    calls: number;
    durationMinutes: number;
    chargedG: number;
  };
  lastTestCall: {
    id: string;
    state: string;
    endReason: string | null;
    errorCode: string | null;
    durationSeconds: number | null;
    decision: string | null;
    heardAddress: string | null;
    heardNote: string | null;
    callbackText: string | null;
    createdAt: string;
  } | null;
}

export type GapiServiceResult<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; code: string; error: string };

const gapiTokenSchema = z.string().trim().min(10, "Token juda qisqa").max(512);
const gapiLineIdSchema = z.string().trim().min(1).max(200);
const gapiSettingsSchema = z.object({
  autoAbandoned: z.boolean(),
  autoCod: z.boolean(),
  autoForm: z.boolean(),
  dailyCallLimit: z.number().int().min(1).max(200),
});

export function parseAvailableLines(raw: unknown): GapiAvailableLine[] {
  if (!Array.isArray(raw)) return [];
  const out: GapiAvailableLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== "string" || !obj.id.trim()) continue;
    if (typeof obj.number !== "string" || !obj.number.trim()) continue;
    out.push({
      id: obj.id.trim(),
      number: obj.number.trim(),
      registration:
        typeof obj.registration === "string" && obj.registration.trim()
          ? obj.registration.trim()
          : null,
    });
  }
  return out;
}

export function evaluateGapiToggleGuard(params: {
  nextAutoAbandoned: boolean;
  nextAutoCod: boolean;
  nextAutoForm?: boolean;
  lastTestOkAt: string | null;
  savedAgentVersion: number | null;
  currentAgentVersion?: number;
}): { ok: true } | { ok: false; code: string; error: string } {
  const enablingAny =
    params.nextAutoAbandoned || params.nextAutoCod || params.nextAutoForm === true;
  if (!enablingAny) {
    return { ok: true };
  }
  const expectedVer = params.currentAgentVersion ?? AGENT_VERSION;
  if (!params.lastTestOkAt) {
    return {
      ok: false,
      code: "TEST_REQUIRED",
      error: "Avval muvaffaqiyatli sinov qo'ng'irog'ini o'tkazing",
    };
  }
  if (params.savedAgentVersion !== expectedVer) {
    return {
      ok: false,
      code: "PROMPT_OUTDATED",
      error: "Agent matni yangilangan. Avval «Yangilash» ni bosing va qayta sinov qiling",
    };
  }
  return { ok: true };
}

function asConfigObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

async function enqueueAgentSetup(
  db: SupabaseClient,
  workspaceId: string,
  keyVersion: string,
): Promise<void> {
  const { error } = await db.from("outbox").upsert(
    {
      workspace_id: workspaceId,
      topic: "agent.setup",
      order_id: null,
      payload: { key_version: keyVersion },
      dedupe_key: `agent:setup:${workspaceId}:${keyVersion}`,
    },
    { onConflict: "dedupe_key", ignoreDuplicates: true },
  );
  if (error) {
    throw new Error(`agent.setup navbatga qo'yilmadi: ${error.message}`);
  }
}

export async function saveSellerGapiToken(
  db: SupabaseClient,
  actorEmail: string,
  input: { workspaceId: string; token: string },
): Promise<GapiServiceResult<{ keyVersion: string }>> {
  const parsedToken = gapiTokenSchema.safeParse(input.token);
  if (!parsedToken.success) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "GAPI tokeni noto'g'ri yoki juda qisqa",
    };
  }

  const { data: existing, error: readErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", input.workspaceId)
    .eq("provider", "gapi")
    .maybeSingle();

  if (readErr) {
    return { ok: false, code: "DB_ERROR", error: "Ma'lumotlar bazasi xatosi" };
  }

  let functionSecret = randomBytes(32).toString("hex");
  if (existing?.secret_id) {
    try {
      const oldSecret = await readJsonSecret<GapiVaultSecret>(
        String(existing.secret_id),
      );
      if (
        typeof oldSecret?.function_secret === "string" &&
        oldSecret.function_secret.length >= 32
      ) {
        functionSecret = oldSecret.function_secret;
      }
    } catch {
      // Eski sir o'qilmasa yangi function_secret yaratiladi
    }
  }

  const serializedSecret = JSON.stringify({
    token: parsedToken.data,
    function_secret: functionSecret,
  } satisfies GapiVaultSecret);

  let secretId: string;
  if (existing?.secret_id) {
    // 40-qaror: token qayta berilsa Vault siri joyida yangilanadi, yangisi yaratilmaydi
    const { error: updSecErr } = await db.rpc("app_update_secret", {
      p_id: String(existing.secret_id),
      p_secret: serializedSecret,
    });
    if (updSecErr) {
      return { ok: false, code: "DB_ERROR", error: "GAPI siri yangilanmadi" };
    }
    secretId = String(existing.secret_id);
  } else {
    const { data: createdSec, error: createSecErr } = await db.rpc(
      "app_create_secret",
      {
        p_name: `gapi:${input.workspaceId}`,
        p_secret: serializedSecret,
      },
    );
    if (createSecErr || !createdSec) {
      return { ok: false, code: "DB_ERROR", error: "GAPI siri saqlanmadi" };
    }
    secretId = String(createdSec);
  }

  const keyVersion = randomUUID();
  const prevCfg = asConfigObject(existing?.config);
  const nextCfg: Record<string, unknown> = {
    ...prevCfg,
    key_version: keyVersion,
    verified_at: null,
    last_test_ok_at: null,
    auto_abandoned: false,
    auto_cod: false,
    auto_form: false,
    auto_enabled_at: null,
    daily_call_limit:
      typeof prevCfg.daily_call_limit === "number" &&
      prevCfg.daily_call_limit >= 1 &&
      prevCfg.daily_call_limit <= 200
        ? Math.trunc(prevCfg.daily_call_limit)
        : 30,
  };

  if (existing) {
    const { error: updErr } = await db
      .from("integrations")
      .update({
        status: "connected",
        secret_id: secretId,
        last_error: null,
        config: nextCfg,
      })
      .eq("id", existing.id)
      .eq("workspace_id", input.workspaceId);
    if (updErr) {
      return { ok: false, code: "DB_ERROR", error: "GAPI saqlanmadi" };
    }
  } else {
    const { error: insErr } = await db.from("integrations").insert({
      workspace_id: input.workspaceId,
      provider: "gapi",
      status: "connected",
      secret_id: secretId,
      last_error: null,
      config: nextCfg,
    });
    if (insErr) {
      return { ok: false, code: "DB_ERROR", error: "GAPI saqlanmadi" };
    }
  }

  await enqueueAgentSetup(db, input.workspaceId, keyVersion);

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "gapi.token_saved",
    entityType: "workspace",
    entityId: input.workspaceId,
    workspaceId: input.workspaceId,
    after: {
      has_token: true,
      auto_abandoned: false,
      auto_cod: false,
    },
  });

  return { ok: true, keyVersion };
}

export async function selectSellerGapiLine(
  db: SupabaseClient,
  actorEmail: string,
  input: { workspaceId: string; lineId: string },
): Promise<GapiServiceResult<{ lineId: string; lineNumber: string }>> {
  const parsedLine = gapiLineIdSchema.safeParse(input.lineId);
  if (!parsedLine.success) {
    return { ok: false, code: "VALIDATION", error: "Raqam tanlanmagan" };
  }

  const { data: row, error: readErr } = await db
    .from("integrations")
    .select("id, status, config")
    .eq("workspace_id", input.workspaceId)
    .eq("provider", "gapi")
    .maybeSingle();

  if (readErr || !row || row.status === "disabled") {
    return { ok: false, code: "NOT_CONNECTED", error: "GAPI ulanmagan" };
  }

  const cfg = asConfigObject(row.config);
  const available = parseAvailableLines(cfg.available_lines);
  const matched = available.find((l) => l.id === parsedLine.data);
  if (!matched) {
    return {
      ok: false,
      code: "LINE_NOT_FOUND",
      error: "Tanlangan raqam ro'yxatda topilmadi",
    };
  }

  const keyVersion = randomUUID();
  const { error: patchErr } = await db.rpc("patch_integration_config", {
    p_integration_id: row.id,
    p_workspace_id: input.workspaceId,
    p_patch: {
      line_id: matched.id,
      line_number: matched.number,
      key_version: keyVersion,
    },
  });
  if (patchErr) {
    return { ok: false, code: "DB_ERROR", error: "Raqam saqlanmadi" };
  }

  await enqueueAgentSetup(db, input.workspaceId, keyVersion);

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "gapi.line_selected",
    entityType: "workspace",
    entityId: input.workspaceId,
    workspaceId: input.workspaceId,
    after: { line_id: matched.id },
  });

  return { ok: true, lineId: matched.id, lineNumber: matched.number };
}

export async function refreshSellerGapiAgent(
  db: SupabaseClient,
  actorEmail: string,
  input: { workspaceId: string },
): Promise<GapiServiceResult<{ keyVersion: string }>> {
  const { data: row, error: readErr } = await db
    .from("integrations")
    .select("id, status, config")
    .eq("workspace_id", input.workspaceId)
    .eq("provider", "gapi")
    .maybeSingle();

  if (readErr || !row || row.status === "disabled") {
    return { ok: false, code: "NOT_CONNECTED", error: "GAPI ulanmagan" };
  }

  const cfg = asConfigObject(row.config);
  const prevVersion =
    typeof cfg.agent_version === "number" ? cfg.agent_version : null;
  const promptChanged = prevVersion !== AGENT_VERSION;
  const keyVersion = randomUUID();

  const patch: Record<string, unknown> = {
    key_version: keyVersion,
    ...(promptChanged
      ? {
          last_test_ok_at: null,
          auto_abandoned: false,
          auto_cod: false,
          auto_form: false,
          auto_enabled_at: null,
        }
      : {}),
  };

  const { error: patchErr } = await db.rpc("patch_integration_config", {
    p_integration_id: row.id,
    p_workspace_id: input.workspaceId,
    p_patch: patch,
  });
  if (patchErr) {
    return { ok: false, code: "DB_ERROR", error: "Yangilash boshlanmadi" };
  }

  await enqueueAgentSetup(db, input.workspaceId, keyVersion);

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "gapi.agent_refreshed",
    entityType: "workspace",
    entityId: input.workspaceId,
    workspaceId: input.workspaceId,
    after: { agent_version: AGENT_VERSION, prompt_changed: promptChanged },
  });

  return { ok: true, keyVersion };
}

export async function startSellerGapiTestCall(
  db: SupabaseClient,
  actorEmail: string,
  input: { workspaceId: string; phone: string },
): Promise<GapiServiceResult<{ callId: string }>> {
  const norm = normalizePhone(input.phone);
  if (!norm.ok) {
    return {
      ok: false,
      code: "INVALID_PHONE",
      error: "Telefon raqami noto'g'ri (masalan: +998 90 123 45 67)",
    };
  }

  const { data, error } = await db.rpc("enqueue_agent_test_call", {
    p_workspace_id: input.workspaceId,
    p_phone: norm.phone,
  });

  if (error) {
    if (error.message.includes("RATE_LIMITED")) {
      return {
        ok: false,
        code: "RATE_LIMITED",
        error: "10 daqiqada ko'pi bilan 3 ta sinov qo'ng'irog'i mumkin",
      };
    }
    if (error.message.includes("NO_ACTIVE_FUNNEL")) {
      return {
        ok: false,
        code: "NO_ACTIVE_FUNNEL",
        error: "Avval voronkani faollashtiring",
      };
    }
    if (error.message.includes("GAPI_NOT_READY")) {
      return {
        ok: false,
        code: "GAPI_NOT_READY",
        error: "Avval GAPI tokeni va raqamini to'liq ulang",
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: "Sinov qo'ng'irog'ini boshlab bo'lmadi",
    };
  }

  const callId = String(data);

  // Audit logda telefon raqami HECH QACHON yozilmaydi
  await writeAdminAuditLog(db, {
    actorEmail,
    action: "gapi.test_call_enqueued",
    entityType: "workspace",
    entityId: input.workspaceId,
    workspaceId: input.workspaceId,
    after: { call_id: callId },
  });

  return { ok: true, callId };
}

export async function updateSellerGapiSettings(
  db: SupabaseClient,
  actorEmail: string,
  input: {
    workspaceId: string;
    autoAbandoned: boolean;
    autoCod: boolean;
    autoForm: boolean;
    dailyCallLimit: number;
  },
): Promise<
  GapiServiceResult<{
    autoAbandoned: boolean;
    autoCod: boolean;
    autoForm: boolean;
    dailyCallLimit: number;
  }>
> {
  const parsed = gapiSettingsSchema.safeParse({
    autoAbandoned: input.autoAbandoned,
    autoCod: input.autoCod,
    autoForm: input.autoForm,
    dailyCallLimit: input.dailyCallLimit,
  });
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Kunlik chegara 1 dan 200 gacha bo'lishi kerak",
    };
  }

  const { data: row, error: readErr } = await db
    .from("integrations")
    .select("id, status, config")
    .eq("workspace_id", input.workspaceId)
    .eq("provider", "gapi")
    .maybeSingle();

  if (readErr || !row || row.status === "disabled") {
    return { ok: false, code: "NOT_CONNECTED", error: "GAPI ulanmagan" };
  }

  const cfg = asConfigObject(row.config);
  const lastTestOkAt =
    typeof cfg.last_test_ok_at === "string" && cfg.last_test_ok_at.trim()
      ? cfg.last_test_ok_at.trim()
      : null;
  const savedVersion =
    typeof cfg.agent_version === "number" ? cfg.agent_version : null;

  const guard = evaluateGapiToggleGuard({
    nextAutoAbandoned: parsed.data.autoAbandoned,
    nextAutoCod: parsed.data.autoCod,
    nextAutoForm: parsed.data.autoForm,
    lastTestOkAt,
    savedAgentVersion: savedVersion,
  });
  if (!guard.ok) return guard;

  const wasAnyEnabled =
    cfg.auto_abandoned === true || cfg.auto_cod === true || cfg.auto_form === true;
  const nextAnyEnabled =
    parsed.data.autoAbandoned || parsed.data.autoCod || parsed.data.autoForm;

  if (nextAnyEnabled) {
    const { data: allowed, error: planErr } = await db.rpc("workspace_can_use_agent", {
      p_workspace_id: input.workspaceId,
    });
    if (planErr) {
      return { ok: false, code: "DB_ERROR", error: "Ma'lumotlar bazasi xatosi" };
    }
    if (allowed !== true) {
      return {
        ok: false,
        code: "PLAN_REQUIRED",
        error: "AI agent Pro va Agency tarifida ishlaydi",
      };
    }
  }

  const patch: Record<string, unknown> = {
    auto_abandoned: parsed.data.autoAbandoned,
    auto_cod: parsed.data.autoCod,
    auto_form: parsed.data.autoForm,
    daily_call_limit: parsed.data.dailyCallLimit,
  };
  if (nextAnyEnabled && (!wasAnyEnabled || !cfg.auto_enabled_at)) {
    patch.auto_enabled_at = new Date().toISOString();
  } else if (!nextAnyEnabled) {
    patch.auto_enabled_at = null;
  }

  const { error: patchErr } = await db.rpc("patch_integration_config", {
    p_integration_id: row.id,
    p_workspace_id: input.workspaceId,
    p_patch: patch,
  });
  if (patchErr) {
    return { ok: false, code: "DB_ERROR", error: "Sozlamalar saqlanmadi" };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "gapi.settings_updated",
    entityType: "workspace",
    entityId: input.workspaceId,
    workspaceId: input.workspaceId,
    after: {
      auto_abandoned: parsed.data.autoAbandoned,
      auto_cod: parsed.data.autoCod,
      auto_form: parsed.data.autoForm,
      daily_call_limit: parsed.data.dailyCallLimit,
    },
  });

  return {
    ok: true,
    autoAbandoned: parsed.data.autoAbandoned,
    autoCod: parsed.data.autoCod,
    autoForm: parsed.data.autoForm,
    dailyCallLimit: parsed.data.dailyCallLimit,
  };
}

export interface SellerAgentChoice {
  /** Mijozga kim qo'ng'iroq qiladi */
  caller: "seller" | "agent";
  /** Agentni yoqib bo'lmasa sababi */
  blockedBy: "not_connected" | "plan" | "not_tested" | null;
  lineNumber: string | null;
  dailyCallLimit: number;
}

export async function getSellerAgentChoice(
  db: SupabaseClient,
  workspaceId: string,
): Promise<SellerAgentChoice> {
  const [intRes, planRes] = await Promise.all([
    db
      .from("integrations")
      .select("status, config")
      .eq("workspace_id", workspaceId)
      .eq("provider", "gapi")
      .maybeSingle(),
    db.rpc("workspace_can_use_agent", { p_workspace_id: workspaceId }),
  ]);
  if (intRes.error) throw new Error(`GAPI holati: ${intRes.error.message}`);
  if (planRes.error) throw new Error(`Tarif holati: ${planRes.error.message}`);

  const cfg = asConfigObject(intRes.data?.config);
  const ready = Boolean(
    intRes.data?.status === "connected" && cfg.line_id && cfg.agent_id,
  );
  const guard = evaluateGapiToggleGuard({
    nextAutoAbandoned: true,
    nextAutoCod: true,
    lastTestOkAt: typeof cfg.last_test_ok_at === "string" ? cfg.last_test_ok_at : null,
    savedAgentVersion: typeof cfg.agent_version === "number" ? cfg.agent_version : null,
  });
  const anyOn =
    cfg.auto_abandoned === true || cfg.auto_cod === true || cfg.auto_form === true;
  const blockedBy =
    planRes.data !== true
      ? "plan"
      : !ready
        ? "not_connected"
        : !guard.ok
          ? "not_tested"
          : null;

  return {
    caller: anyOn && blockedBy === null ? "agent" : "seller",
    blockedBy,
    lineNumber: typeof cfg.line_number === "string" ? cfg.line_number : null,
    dailyCallLimit: typeof cfg.daily_call_limit === "number" ? cfg.daily_call_limit : 30,
  };
}

/** Sotuvchi tanlovi: agent hamma turdagi lidga qo'ng'iroq qiladi yoki hech biriga. */
export async function setSellerAgentChoice(
  db: SupabaseClient,
  actor: string,
  input: { workspaceId: string; caller: "seller" | "agent" },
): Promise<GapiServiceResult<{ caller: "seller" | "agent" }>> {
  const current = await getSellerAgentChoice(db, input.workspaceId);
  if (input.caller === "agent" && current.blockedBy === "not_connected") {
    return { ok: false, code: "NOT_CONNECTED", error: "AI agent hali ulanmagan" };
  }
  const on = input.caller === "agent";
  const result = await updateSellerGapiSettings(db, actor, {
    workspaceId: input.workspaceId,
    autoAbandoned: on,
    autoCod: on,
    autoForm: on,
    dailyCallLimit: current.dailyCallLimit,
  });
  return result.ok ? { ok: true, caller: input.caller } : result;
}

export async function disconnectSellerGapi(
  db: SupabaseClient,
  actorEmail: string,
  input: { workspaceId: string },
): Promise<GapiServiceResult<{ skippedQueued: number }>> {
  const { data, error } = await db.rpc("disconnect_gapi_integration", {
    p_workspace_id: input.workspaceId,
  });
  if (error) {
    return { ok: false, code: "DB_ERROR", error: "GAPI uzib bo'lmadi" };
  }

  const skippedQueued = Number(data ?? 0);

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "gapi.disconnected",
    entityType: "workspace",
    entityId: input.workspaceId,
    workspaceId: input.workspaceId,
    after: { status: "disabled", skipped_queued: skippedQueued },
  });

  return { ok: true, skippedQueued };
}
