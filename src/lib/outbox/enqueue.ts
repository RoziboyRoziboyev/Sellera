import { adminDb } from "@/lib/db/admin";
import { AppError } from "@/lib/errors";
import { t } from "@/lib/i18n";

export type OutboxTopic =
  | "telegram.send"
  | "telegram.edit"
  | "telegram.reply"
  | "capi.send"
  | "crm.upsert"
  | "crm.update";

export interface OutboxEntry {
  workspaceId: string;
  topic: OutboxTopic;
  orderId?: string | null;
  payload: Record<string, unknown>;
  dedupeKey: string;
}

/**
 * Outbox navbatiga yozish (dedupe_key takrorlansa e'tiborsiz qoldiriladi).
 * M2 da faqat navbatga yozish ishlatiladi; handler'lar va after() M4 da qo'shiladi.
 */
export async function enqueueOutbox(entries: OutboxEntry[]): Promise<void> {
  if (entries.length === 0) return;

  const db = adminDb();
  const rows = entries.map((entry) => ({
    workspace_id: entry.workspaceId,
    topic: entry.topic,
    order_id: entry.orderId ?? null,
    payload: entry.payload,
    dedupe_key: entry.dedupeKey,
  }));

  const { error } = await db
    .from("outbox")
    .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true });

  if (error) {
    throw new AppError("INTERNAL", t("errors.generic"), error.message);
  }
}
