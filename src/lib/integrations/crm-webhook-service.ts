import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import {
  resolveAndVerifyPublicAddresses,
  validateCrmWebhookUrl,
  type LookupAllFn,
} from "@/lib/integrations/crm-webhook";
import type { MutationFailure } from "@/lib/integrations/mutation-types";

export function generateCrmWebhookSecret(): string {
  return `scrm_${randomBytes(24).toString("hex")}`;
}

function vaultSecretName(workspaceId: string): string {
  return `crm_webhook:${workspaceId}`;
}

async function upsertCrmVaultSecret(
  db: SupabaseClient,
  workspaceId: string,
  existingSecretId: string | null,
  secretValue: string,
): Promise<string> {
  const payload = { webhook_secret: secretValue };
  if (existingSecretId) {
    const { error } = await db.rpc("app_update_secret", {
      p_id: existingSecretId,
      p_secret: JSON.stringify(payload),
    });
    if (error) {
      throw new Error(`Vault sirini yangilashda xato: ${error.message}`);
    }
    return existingSecretId;
  }

  const { data, error } = await db.rpc("app_create_secret", {
    p_name: vaultSecretName(workspaceId),
    p_secret: JSON.stringify(payload),
  });
  if (error || !data) {
    throw new Error(`Vault siri yaratishda xato: ${error?.message ?? "noma'lum"}`);
  }
  return String(data);
}

export async function saveCrmWebhookUrl(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    url: string;
    nowIso?: string;
    lookupImpl?: LookupAllFn;
  },
): Promise<
  | { ok: true; url: string; secretOnce: string | null; connectedAt: string }
  | MutationFailure
> {
  const check = validateCrmWebhookUrl(options.url);
  if (!check.ok) {
    return {
      ok: false,
      code: "VALIDATION",
      error: check.error,
      fieldErrors: { url: check.error },
    };
  }

  try {
    await resolveAndVerifyPublicAddresses(check.url.hostname, {
      lookupImpl: options.lookupImpl,
    });
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : "Webhook manzilini tekshirib bo'lmadi";
    return {
      ok: false,
      code: "VALIDATION",
      error: msg,
      fieldErrors: { url: msg },
    };
  }

  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", options.workspaceId)
    .eq("provider", "crm_webhook")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `CRM integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }

  const nowIso = options.nowIso ?? new Date().toISOString();
  const existingConfig =
    existing?.config &&
    typeof existing.config === "object" &&
    !Array.isArray(existing.config)
      ? (existing.config as Record<string, unknown>)
      : {};
  const existingSecretId = existing?.secret_id ? String(existing.secret_id) : null;
  const needsNewSecret =
    !existing || existing.status === "disabled" || !existingSecretId;

  let secretOnce: string | null = null;
  let secretId = existingSecretId;

  if (needsNewSecret) {
    secretOnce = generateCrmWebhookSecret();
    try {
      secretId = await upsertCrmVaultSecret(
        db,
        options.workspaceId,
        existingSecretId,
        secretOnce,
      );
    } catch (err) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: err instanceof Error ? err.message : "Vault xatosi",
      };
    }
  }

  const existingConnectedAt =
    typeof existingConfig.connected_at === "string" && existingConfig.connected_at
      ? existingConfig.connected_at
      : null;

  const connectedAt =
    !existing || existing.status === "disabled" || !existingConnectedAt
      ? nowIso
      : existingConnectedAt;

  const nextConfig = {
    url: check.normalized,
    connected_at: connectedAt,
  };

  if (existing) {
    const nextStatus =
      existing.status === "disabled" ? "connected" : existing.status;
    const { error: updErr } = await db
      .from("integrations")
      .update({
        status: nextStatus,
        config: nextConfig,
        secret_id: secretId,
        ...(existing.status === "disabled" ? { last_error: null } : {}),
      })
      .eq("id", existing.id)
      .eq("workspace_id", options.workspaceId);

    if (updErr) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `CRM integratsiyasini yangilashda xato: ${updErr.message}`,
      };
    }
  } else {
    const { error: insErr } = await db.from("integrations").insert({
      workspace_id: options.workspaceId,
      provider: "crm_webhook",
      status: "connected",
      config: nextConfig,
      secret_id: secretId,
      last_error: null,
    });

    if (insErr) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `CRM integratsiyasini saqlashda xato: ${insErr.message}`,
      };
    }
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "crm_webhook.saved",
    entityType: "workspace",
    entityId: options.workspaceId,
    workspaceId: options.workspaceId,
    before: null,
    after: {
      changedFields: secretOnce ? ["url", "secret"] : ["url"],
    },
  });

  return {
    ok: true,
    url: check.normalized,
    secretOnce,
    connectedAt,
  };
}

export async function rotateCrmWebhookSecret(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
): Promise<{ ok: true; secretOnce: string } | MutationFailure> {
  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", workspaceId)
    .eq("provider", "crm_webhook")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `CRM integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!existing || existing.status === "disabled") {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval CRM webhook manzilini ulang",
    };
  }

  const nextSecret = generateCrmWebhookSecret();
  const existingSecretId = existing.secret_id ? String(existing.secret_id) : null;
  let secretId: string;
  try {
    secretId = await upsertCrmVaultSecret(
      db,
      workspaceId,
      existingSecretId,
      nextSecret,
    );
  } catch (err) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: err instanceof Error ? err.message : "Vault xatosi",
    };
  }

  if (!existingSecretId) {
    const { error: updErr } = await db
      .from("integrations")
      .update({ secret_id: secretId })
      .eq("id", existing.id)
      .eq("workspace_id", workspaceId);
    if (updErr) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `CRM sirini bog'lashda xato: ${updErr.message}`,
      };
    }
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "crm_webhook.secret_rotated",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: null,
    after: { changedFields: ["secret"] },
  });

  return { ok: true, secretOnce: nextSecret };
}

export async function enqueueCrmWebhookTest(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
  nowMs = Date.now(),
): Promise<{ ok: true; dedupeKey: string } | MutationFailure> {
  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", workspaceId)
    .eq("provider", "crm_webhook")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `CRM integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }
  const cfg =
    existing?.config && typeof existing.config === "object"
      ? (existing.config as Record<string, unknown>)
      : {};
  if (
    !existing ||
    existing.status === "disabled" ||
    !existing.secret_id ||
    typeof cfg.url !== "string" ||
    !cfg.url
  ) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval CRM webhook manzilini ulang",
    };
  }

  const minuteBucket = Math.floor(nowMs / 60_000);
  const dedupeKey = `crm:test:${workspaceId}:${minuteBucket}`;

  const { error: outboxErr } = await db.from("outbox").upsert(
    {
      workspace_id: workspaceId,
      topic: "crm.update",
      order_id: null,
      payload: { kind: "test" },
      dedupe_key: dedupeKey,
    },
    { onConflict: "dedupe_key", ignoreDuplicates: true },
  );

  if (outboxErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Sinov xabarini navbatga qo'yishda xato: ${outboxErr.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "crm_webhook.test_enqueued",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: null,
    after: { dedupeKey },
  });

  return { ok: true, dedupeKey };
}

export async function disconnectCrmWebhook(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
): Promise<{ ok: true } | MutationFailure> {
  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status")
    .eq("workspace_id", workspaceId)
    .eq("provider", "crm_webhook")
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `CRM integratsiyasini o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!existing) {
    return { ok: true };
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
      error: `CRM integratsiyasini uzishda xato: ${updErr.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "crm_webhook.disconnected",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: { status: existing.status },
    after: { status: "disabled" },
  });

  return { ok: true };
}
