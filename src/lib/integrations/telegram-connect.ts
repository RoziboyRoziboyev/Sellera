import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import { generateTelegramConnectCode } from "@/lib/telegram/connect-code";
import type { MutationFailure } from "@/lib/integrations/mutation-types";

export async function regenerateTelegramCode(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
): Promise<
  | { ok: true; slug: string; connectCode: string; updatedAt: string }
  | MutationFailure
> {
  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, slug, telegram_connect_code")
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${wsErr.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }

  const nextCode = generateTelegramConnectCode();
  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await db
    .from("workspaces")
    .update({
      telegram_connect_code: nextCode,
      updated_at: nowIso,
    })
    .eq("id", workspaceId)
    .select("slug, updated_at")
    .single();

  if (updErr || !updated) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Telegram kodini yangilashda xato: ${updErr?.message ?? "noma'lum"}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "telegram.code_regenerated",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: { hadCode: Boolean(ws.telegram_connect_code) },
    after: { codeRegenerated: true },
  });

  return {
    ok: true,
    slug: String(updated.slug),
    connectCode: nextCode,
    updatedAt: String(updated.updated_at),
  };
}

export async function disconnectTelegramGroup(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
): Promise<
  | { ok: true; slug: string; connectCode: string; updatedAt: string }
  | MutationFailure
> {
  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, slug, telegram_chat_id")
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${wsErr.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }

  const nextCode = generateTelegramConnectCode();
  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await db
    .from("workspaces")
    .update({
      telegram_chat_id: null,
      telegram_connect_code: nextCode,
      updated_at: nowIso,
    })
    .eq("id", workspaceId)
    .select("slug, updated_at")
    .single();

  if (updErr || !updated) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Telegram guruhini uzishda xato: ${updErr?.message ?? "noma'lum"}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "telegram.disconnected",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: { connected: ws.telegram_chat_id !== null },
    after: { connected: false, codeRegenerated: true },
  });

  return {
    ok: true,
    slug: String(updated.slug),
    connectCode: nextCode,
    updatedAt: String(updated.updated_at),
  };
}

export async function enqueueTelegramTestMessage(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
  nowMs = Date.now(),
): Promise<{ ok: true; dedupeKey: string } | MutationFailure> {
  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, telegram_chat_id")
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${wsErr.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }
  if (ws.telegram_chat_id === null || ws.telegram_chat_id === undefined) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval Telegram guruhni ulang",
    };
  }

  const minuteBucket = Math.floor(nowMs / 60_000);
  const dedupeKey = `tg:test:${workspaceId}:${minuteBucket}`;

  const { error: outboxErr } = await db
    .from("outbox")
    .upsert(
      {
        workspace_id: workspaceId,
        topic: "telegram.send",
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
      error: `Test xabarini navbatga qo'yishda xato: ${outboxErr.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "telegram.test_enqueued",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: null,
    after: { dedupeKey },
  });

  return { ok: true, dedupeKey };
}
