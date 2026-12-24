import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FunnelContent } from "@/lib/funnel/schema";

export interface AdminAuditEntryInput {
  actorEmail: string;
  action: string;
  entityType: "workspace" | "funnel" | "media" | "order" | "customer";
  entityId: string;
  workspaceId: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/**
 * Asoschi panelidagi har bir yozish amalini `admin_audit_log` jadvaliga yozadi.
 * Faqat service_role client orqali chaqiriladi.
 */
export async function writeAdminAuditLog(
  db: SupabaseClient,
  entry: AdminAuditEntryInput,
): Promise<void> {
  const { error } = await db.from("admin_audit_log").insert({
    actor_email: entry.actorEmail.trim().toLowerCase(),
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    workspace_id: entry.workspaceId,
    before: entry.before ?? null,
    after: entry.after ?? null,
  });
  if (error) {
    throw new Error(`Audit log yozishda xato: ${error.message}`);
  }
}

const CONTENT_KEYS: (keyof FunnelContent)[] = [
  "shopName",
  "headline",
  "subheadline",
  "images",
  "videoUrl",
  "countdown",
  "stockBadge",
  "benefits",
  "reviews",
  "faq",
  "ctaText",
  "deliveryInfo",
  "privacyUrl",
  "seller",
];

/**
 * Voronka mazmunida qaysi maydonlar o'zgarganini aniqlaydi (audit uchun faqat nomlar ro'yxati).
 */
export function computeChangedContentFields(
  before: FunnelContent,
  after: FunnelContent,
): string[] {
  const changed: string[] = [];
  for (const key of CONTENT_KEYS) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changed.push(key);
    }
  }
  return changed;
}
