import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import type { MutationFailure } from "@/lib/integrations/mutation-types";

export interface OsonPochtaVaultSecret {
  api_key?: string;
  webhook_secret?: string;
}

export type OsonPochtaVisibleState =
  | "disconnected"
  | "verifying_key"
  | "waiting_webhook_secret"
  | "connected"
  | "error";

export const OSON_POCHTA_MIN_WEIGHT_G = 1;
export const OSON_POCHTA_MAX_WEIGHT_G = 100_000;

export function validateOsonPochtaApiKey(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: "API kalitni kiriting" };
  }
  if (!value.startsWith("op_live_")) {
    return {
      ok: false,
      error: "API kalit op_live_ bilan boshlanishi kerak",
    };
  }
  if (value.length < 10 || value.length > 300 || /\s/.test(value)) {
    return {
      ok: false,
      error: "API kalit 10–300 belgidan iborat bo'lishi va bo'shliqsiz bo'lishi kerak",
    };
  }
  return { ok: true, value };
}

export function validateOsonPochtaUnitWeightG(
  raw: number,
): { ok: true; value: number } | { ok: false; error: string } {
  if (
    !Number.isInteger(raw) ||
    raw < OSON_POCHTA_MIN_WEIGHT_G ||
    raw > OSON_POCHTA_MAX_WEIGHT_G
  ) {
    return {
      ok: false,
      error: "Og'irlik 1 dan 100 000 gacha butun son (gramm) bo'lishi kerak",
    };
  }
  return { ok: true, value: raw };
}

export function validateOsonPochtaWebhookSecret(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: "Webhook sirini kiriting" };
  }
  if (value.length > 300) {
    return { ok: false, error: "Webhook siri 300 belgidan oshmasligi kerak" };
  }
  return { ok: true, value };
}

export function computeOsonPochtaVisibleState(input: {
  status: string | null | undefined;
  hasSecretId: boolean;
  hasApiKey: boolean;
  keyVerifiedAt: string | null | undefined;
  hasWebhookSecret: boolean;
}): OsonPochtaVisibleState {
  if (
    !input.status ||
    input.status === "disabled" ||
    !input.hasSecretId ||
    !input.hasApiKey
  ) {
    return "disconnected";
  }
  if (input.status === "error") {
    return "error";
  }
  if (!input.keyVerifiedAt) {
    return "verifying_key";
  }
  if (!input.hasWebhookSecret) {
    return "waiting_webhook_secret";
  }
  return "connected";
}

function vaultSecretName(workspaceId: string): string {
  return `oson_pochta:${workspaceId}:${randomUUID()}`;
}

async function readVaultJson(
  db: SupabaseClient,
  secretId: string,
): Promise<OsonPochtaVaultSecret> {
  const { data, error } = await db.rpc("app_read_secret", { p_id: secretId });
  if (error) {
    throw new Error(`Vault o'qishda xato: ${error.message}`);
  }
  if (typeof data !== "string" || !data.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(data) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as OsonPochtaVaultSecret;
    }
    return {};
  } catch {
    return {};
  }
}

async function writeVaultJson(
  db: SupabaseClient,
  workspaceId: string,
  existingSecretId: string | null,
  value: OsonPochtaVaultSecret,
): Promise<string> {
  const serialized = JSON.stringify(value);
  if (existingSecretId) {
    const { error } = await db.rpc("app_update_secret", {
      p_id: existingSecretId,
      p_secret: serialized,
    });
    if (error) {
      throw new Error(`Vault yangilashda xato: ${error.message}`);
    }
    return existingSecretId;
  }

  const { data, error } = await db.rpc("app_create_secret", {
    p_name: vaultSecretName(workspaceId),
    p_secret: serialized,
  });
  if (error || !data) {
    throw new Error(`Vault yaratishda xato: ${error?.message ?? "bo'sh"}`);
  }
  return String(data);
}

export async function saveOsonPochtaKeyAndWeight(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    apiKey?: string;
    unitWeightG: number;
  },
): Promise<
  | {
      ok: true;
      integrationId: string;
      unitWeightG: number;
      keyChanged: boolean;
    }
  | MutationFailure
> {
  const weightCheck = validateOsonPochtaUnitWeightG(options.unitWeightG);
  if (!weightCheck.ok) {
    return {
      ok: false,
      code: "VALIDATION",
      error: weightCheck.error,
      fieldErrors: { unitWeightG: weightCheck.error },
    };
  }

  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", options.workspaceId)
    .eq("provider", "oson_pochta")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }

  const existingCfg =
    existing?.config &&
    typeof existing.config === "object" &&
    !Array.isArray(existing.config)
      ? (existing.config as Record<string, unknown>)
      : {};
  const existingSecretId = existing?.secret_id ? String(existing.secret_id) : null;
  const trimmedKey = options.apiKey?.trim() ?? "";

  // Faqat og'irlikni yangilash (kalit almashtirilmasa)
  if (!trimmedKey) {
    if (
      !existing ||
      existing.status === "disabled" ||
      !existingSecretId ||
      existingCfg.has_api_key !== true
    ) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "API kalitni kiriting",
        fieldErrors: { apiKey: "API kalitni kiriting" },
      };
    }

    const { data: patched, error: patchErr } = await db.rpc(
      "patch_integration_config",
      {
        p_integration_id: existing.id,
        p_workspace_id: options.workspaceId,
        p_patch: { unit_weight_g: weightCheck.value },
      },
    );
    if (patchErr || patched === false) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `Oson Pochta og'irligini yangilashda xato: ${patchErr?.message ?? "yangilanmadi"}`,
      };
    }

    await writeAdminAuditLog(db, {
      actorEmail,
      action: "oson_pochta.saved",
      entityType: "workspace",
      entityId: options.workspaceId,
      workspaceId: options.workspaceId,
      before: null,
      after: { changedFields: ["unit_weight_g"] },
    });

    return {
      ok: true,
      integrationId: String(existing.id),
      unitWeightG: weightCheck.value,
      keyChanged: false,
    };
  }

  // Yangi yoki almashtirilayotgan API kalit
  const keyCheck = validateOsonPochtaApiKey(trimmedKey);
  if (!keyCheck.ok) {
    return {
      ok: false,
      code: "VALIDATION",
      error: keyCheck.error,
      fieldErrors: { apiKey: keyCheck.error },
    };
  }

  let nextVault: OsonPochtaVaultSecret = { api_key: keyCheck.value };
  if (existing && existing.status !== "disabled" && existingSecretId) {
    try {
      const currentVault = await readVaultJson(db, existingSecretId);
      nextVault = {
        ...currentVault,
        api_key: keyCheck.value,
      };
    } catch (err) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: err instanceof Error ? err.message : "Vault xatosi",
      };
    }
  }

  let secretId: string;
  try {
    secretId = await writeVaultJson(
      db,
      options.workspaceId,
      existingSecretId,
      nextVault,
    );
  } catch (err) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: err instanceof Error ? err.message : "Vault xatosi",
    };
  }

  const keyVersion = randomUUID();
  let integrationId: string;

  if (!existing) {
    const { data: inserted, error: insErr } = await db
      .from("integrations")
      .insert({
        workspace_id: options.workspaceId,
        provider: "oson_pochta",
        status: "connected",
        secret_id: secretId,
        last_error: null,
        config: {
          unit_weight_g: weightCheck.value,
          test_mode: true,
          auto_deliver: false,
          has_api_key: true,
          has_webhook_secret: false,
          key_version: keyVersion,
          key_verified_at: null,
          last_webhook_at: null,
        },
      })
      .select("id")
      .single();

    if (insErr || !inserted?.id) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `Oson Pochta integratsiyasini saqlashda xato: ${insErr?.message ?? "bo'sh"}`,
      };
    }
    integrationId = String(inserted.id);
  } else if (existing.status === "disabled") {
    const { error: updErr } = await db
      .from("integrations")
      .update({
        status: "connected",
        secret_id: secretId,
        last_error: null,
        config: {
          unit_weight_g: weightCheck.value,
          test_mode: true,
          auto_deliver: false,
          has_api_key: true,
          has_webhook_secret: false,
          key_version: keyVersion,
          key_verified_at: null,
          last_webhook_at: null,
        },
      })
      .eq("id", existing.id)
      .eq("workspace_id", options.workspaceId);

    if (updErr) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `Oson Pochta integratsiyasini qayta ulashda xato: ${updErr.message}`,
      };
    }
    integrationId = String(existing.id);
  } else {
    // Active/error qatorda config ga to'g'ridan-to'g'ri yozmaymiz (last_webhook_at poygasiga qarshi)
    const { error: updErr } = await db
      .from("integrations")
      .update({
        status: "connected",
        secret_id: secretId,
        last_error: null,
      })
      .eq("id", existing.id)
      .eq("workspace_id", options.workspaceId);

    if (updErr) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `Oson Pochta integratsiyasini yangilashda xato: ${updErr.message}`,
      };
    }

    const { data: patched, error: patchErr } = await db.rpc(
      "patch_integration_config",
      {
        p_integration_id: existing.id,
        p_workspace_id: options.workspaceId,
        p_patch: {
          unit_weight_g: weightCheck.value,
          has_api_key: true,
          key_version: keyVersion,
          key_verified_at: null,
        },
      },
    );
    if (patchErr || patched === false) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `Oson Pochta config yangilashda xato: ${patchErr?.message ?? "yangilanmadi"}`,
      };
    }
    integrationId = String(existing.id);
  }

  // Kalit tekshiruvi outbox orqali: payload'da kalitning o'zi EMAS, faqat key_version
  const { error: outboxErr } = await db.from("outbox").insert({
    workspace_id: options.workspaceId,
    topic: "pochta.geo",
    order_id: null,
    payload: { key_version: keyVersion },
    dedupe_key: `pochta:geo:${options.workspaceId}:${keyVersion}`,
  });

  if (outboxErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `pochta.geo navbatga qo'yishda xato: ${outboxErr.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "oson_pochta.saved",
    entityType: "workspace",
    entityId: options.workspaceId,
    workspaceId: options.workspaceId,
    before: null,
    after: { changedFields: ["api_key", "unit_weight_g"] },
  });

  return {
    ok: true,
    integrationId,
    unitWeightG: weightCheck.value,
    keyChanged: true,
  };
}

export async function saveOsonPochtaWebhookSecret(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    webhookSecret: string;
  },
): Promise<{ ok: true } | MutationFailure> {
  const secretCheck = validateOsonPochtaWebhookSecret(options.webhookSecret);
  if (!secretCheck.ok) {
    return {
      ok: false,
      code: "VALIDATION",
      error: secretCheck.error,
      fieldErrors: { webhookSecret: secretCheck.error },
    };
  }

  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", options.workspaceId)
    .eq("provider", "oson_pochta")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }

  const existingCfg =
    existing?.config &&
    typeof existing.config === "object" &&
    !Array.isArray(existing.config)
      ? (existing.config as Record<string, unknown>)
      : {};
  const existingSecretId = existing?.secret_id ? String(existing.secret_id) : null;

  if (
    !existing ||
    existing.status === "disabled" ||
    !existingSecretId ||
    existingCfg.has_api_key !== true
  ) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval Oson Pochta API kalitini saqlang",
    };
  }

  try {
    const currentVault = await readVaultJson(db, existingSecretId);
    await writeVaultJson(db, options.workspaceId, existingSecretId, {
      ...currentVault,
      webhook_secret: secretCheck.value,
    });
  } catch (err) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: err instanceof Error ? err.message : "Vault xatosi",
    };
  }

  const { data: patched, error: patchErr } = await db.rpc(
    "patch_integration_config",
    {
      p_integration_id: existing.id,
      p_workspace_id: options.workspaceId,
      p_patch: { has_webhook_secret: true },
    },
  );
  if (patchErr || patched === false) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta webhook holatini saqlashda xato: ${patchErr?.message ?? "yangilanmadi"}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "oson_pochta.webhook_secret_saved",
    entityType: "workspace",
    entityId: options.workspaceId,
    workspaceId: options.workspaceId,
    before: null,
    after: { changedFields: ["webhook_secret"] },
  });

  return { ok: true };
}

export async function setOsonPochtaTestMode(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    testMode: boolean;
  },
): Promise<{ ok: true; testMode: boolean } | MutationFailure> {
  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status")
    .eq("workspace_id", options.workspaceId)
    .eq("provider", "oson_pochta")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!existing || existing.status === "disabled") {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval Oson Pochta integratsiyasini ulang",
    };
  }

  const nextTestMode = Boolean(options.testMode);
  const { data: patched, error: patchErr } = await db.rpc(
    "patch_integration_config",
    {
      p_integration_id: existing.id,
      p_workspace_id: options.workspaceId,
      p_patch: { test_mode: nextTestMode },
    },
  );
  if (patchErr || patched === false) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta sinov rejimini yangilashda xato: ${patchErr?.message ?? "yangilanmadi"}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "oson_pochta.test_mode_changed",
    entityType: "workspace",
    entityId: options.workspaceId,
    workspaceId: options.workspaceId,
    before: null,
    after: { changedFields: ["test_mode"] },
  });

  return { ok: true, testMode: nextTestMode };
}

export async function disconnectOsonPochta(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
): Promise<{ ok: true } | MutationFailure> {
  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, secret_id")
    .eq("workspace_id", workspaceId)
    .eq("provider", "oson_pochta")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!existing) {
    return { ok: true };
  }

  // Fix #9a: haqiqiy ochiq jo'natma bor do'konda "Uzish" rad etiladi
  const { count: openRealCount, error: openErr } = await db
    .from("pochta_shipments")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("is_test", false)
    .in("state", ["creating", "active"]);

  if (openErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Ochiq jo'natmalarni tekshirishda xato: ${openErr.message}`,
    };
  }
  if ((openRealCount ?? 0) > 0) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval ochiq jo'natmalarni yakunlang",
    };
  }

  if (existing.secret_id) {
    try {
      await writeVaultJson(db, workspaceId, String(existing.secret_id), {});
    } catch (err) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: err instanceof Error ? err.message : "Vault xatosi",
      };
    }
  }

  const { error: updErr } = await db
    .from("integrations")
    .update({
      status: "disabled",
      config: {},
      last_error: null,
    })
    .eq("id", existing.id)
    .eq("workspace_id", workspaceId);

  if (updErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta integratsiyasini uzishda xato: ${updErr.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "oson_pochta.disconnected",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: { status: existing.status },
    after: { status: "disabled" },
  });

  return { ok: true };
}

export async function setOsonPochtaAutoDeliver(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    autoDeliver: boolean;
  },
): Promise<{ ok: true; autoDeliver: boolean } | MutationFailure> {
  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", options.workspaceId)
    .eq("provider", "oson_pochta")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Oson Pochta integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!existing || existing.status === "disabled") {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval Oson Pochta integratsiyasini ulang",
    };
  }

  const prevCfg =
    existing.config &&
    typeof existing.config === "object" &&
    !Array.isArray(existing.config)
      ? (existing.config as Record<string, unknown>)
      : {};
  const nextValue = Boolean(options.autoDeliver);

  // Item 11: auto_deliver ni yoqish faqat "Ulangan" holatida mumkin (o'chirish har doim mumkin)
  if (nextValue) {
    const hasSecretId = Boolean(existing.secret_id);
    const visibleState = computeOsonPochtaVisibleState({
      status: String(existing.status),
      hasSecretId,
      hasApiKey: hasSecretId && prevCfg.has_api_key === true,
      keyVerifiedAt:
        typeof prevCfg.key_verified_at === "string"
          ? prevCfg.key_verified_at
          : null,
      hasWebhookSecret: hasSecretId && prevCfg.has_webhook_secret === true,
    });
    if (visibleState !== "connected") {
      return {
        ok: false,
        code: "VALIDATION",
        error: "auto_deliver faqat Oson Pochta to'liq ulanganda yoqiladi",
      };
    }
  }

  const prevValue = prevCfg.auto_deliver === true;

  const { data: patched, error: patchErr } = await db.rpc(
    "patch_integration_config",
    {
      p_integration_id: existing.id,
      p_workspace_id: options.workspaceId,
      p_patch: { auto_deliver: nextValue },
    },
  );
  if (patchErr || patched === false) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `auto_deliver yangilashda xato: ${patchErr?.message ?? "yangilanmadi"}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "oson_pochta.auto_deliver_changed",
    entityType: "workspace",
    entityId: options.workspaceId,
    workspaceId: options.workspaceId,
    before: { auto_deliver: prevValue },
    after: { auto_deliver: nextValue },
  });

  return { ok: true, autoDeliver: nextValue };
}

export async function detachPochtaShipmentAdmin(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    orderId: string;
  },
): Promise<{ ok: true; shipmentId: string } | MutationFailure> {
  const { data, error } = await db.rpc("detach_pochta_shipment", {
    p_workspace_id: options.workspaceId,
    p_order_id: options.orderId,
    p_actor: `admin:${actorEmail}`,
  });

  if (error) {
    if (error.message.includes("NO_OPEN_SHIPMENT")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu buyurtmada ochiq pochta jo'natmasi topilmadi",
      };
    }
    if (error.message.includes("ORDER_NOT_FOUND")) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Buyurtma topilmadi",
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Pochtadan ajratishda xato: ${error.message}`,
    };
  }

  const shipmentId = String(data);
  await writeAdminAuditLog(db, {
    actorEmail,
    action: "oson_pochta.shipment_detached",
    entityType: "order",
    entityId: options.orderId,
    workspaceId: options.workspaceId,
    before: { state: "open" },
    after: { state: "failed", error_code: "detached", shipment_id: shipmentId },
  });

  return { ok: true, shipmentId };
}

/**
 * `X-Oson-Signature: t=<unix>,v1=<hex>` sarlavhasini xom tana bo'yicha tekshiradi.
 * `|now - t| > toleranceSec` (300s) yoki noto'g'ri formatda `false`.
 */
export function verifyOsonPochtaSignature(params: {
  header: string | null;
  rawBody: string;
  secret: string;
  nowSec?: number;
  toleranceSec?: number;
}): boolean {
  const { header, rawBody, secret } = params;
  if (!header || !secret) return false;

  const parts = header
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  let timestampStr: string | null = null;
  let signatureHex: string | null = null;

  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) return false;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === "t") {
      if (timestampStr !== null) return false;
      timestampStr = val;
    } else if (key === "v1") {
      if (signatureHex !== null) return false;
      signatureHex = val;
    } else {
      return false;
    }
  }

  if (!timestampStr || !signatureHex) return false;
  if (!/^\d+$/.test(timestampStr)) return false;
  if (!/^[0-9a-f]{64}$/i.test(signatureHex)) return false;

  const t = Number(timestampStr);
  if (!Number.isSafeInteger(t) || t <= 0) return false;

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const toleranceSec = params.toleranceSec ?? 300;
  if (Math.abs(nowSec - t) > toleranceSec) return false;

  const expected = createHmac("sha256", secret)
    .update(`${timestampStr}.${rawBody}`)
    .digest();
  const provided = Buffer.from(signatureHex, "hex");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

/**
 * Sinov hodisasini aniqlaydi (docs.osonpochta.uz da aniq o'rni ko'rsatilmagan):
 * `X-Oson-Test: 1`, `body.test === true`, `body.data.test === true`, yoki `id` `"evt_test_"` bilan boshlansa.
 */
export function isOsonPochtaTestWebhook(
  headers: Headers,
  parsedBody: Record<string, unknown>,
): boolean {
  if (headers.get("x-oson-test")?.trim() === "1") return true;
  if (parsedBody.test === true) return true;
  const data = parsedBody.data;
  if (
    data &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    (data as Record<string, unknown>).test === true
  ) {
    return true;
  }
  if (typeof parsedBody.id === "string" && parsedBody.id.startsWith("evt_test_")) {
    return true;
  }
  return false;
}
