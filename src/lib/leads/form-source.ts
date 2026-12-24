import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import { SITE_CONFIG } from "@/config/site";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import type { MutationFailure } from "@/lib/integrations/mutation-types";

export const LEAD_FORM_PROVIDER = "lead_form";

export function hashLeadToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function leadTokenMatches(token: string, expectedHash: unknown): boolean {
  if (typeof expectedHash !== "string" || !/^[0-9a-f]{64}$/.test(expectedHash)) return false;
  return timingSafeEqual(
    Buffer.from(hashLeadToken(token), "hex"),
    Buffer.from(expectedHash, "hex"),
  );
}

export interface FormLeadFailure {
  id: string;
  name: string | null;
  phone: string | null;
  errorCode: string;
  createdAt: string;
}

export interface FormSourceData {
  connected: boolean;
  funnelId: string | null;
  lastLeadAt: string | null;
  funnels: { id: string; title: string; active: boolean }[];
  failures: FormLeadFailure[];
}

function configOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function dbError(message: string): MutationFailure {
  return { ok: false, code: "DB_ERROR", error: message };
}

export async function getFormSource(
  dbFactory: () => SupabaseClient,
  workspaceId: string,
): Promise<FormSourceData> {
  if (isE2EFixturesEnabled() && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    return {
      connected: false,
      funnelId: null,
      lastLeadAt: null,
      funnels: [{ id: "00000000-0000-4000-8000-000000000001", title: "Test mahsulot", active: true }],
      failures: [],
    };
  }
  const db = dbFactory();
  const [intRes, funnelRes, failRes, lastRes] = await Promise.all([
    db
      .from("integrations")
      .select("status, config")
      .eq("workspace_id", workspaceId)
      .eq("provider", LEAD_FORM_PROVIDER)
      .maybeSingle(),
    db
      .from("funnels")
      .select("id, slug, status, products(name)")
      .eq("workspace_id", workspaceId)
      .neq("status", "archived")
      .order("created_at", { ascending: true }),
    db
      .from("form_leads")
      .select("id, customer_name, phone, error_code, created_at")
      .eq("workspace_id", workspaceId)
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(10),
    db
      .from("form_leads")
      .select("created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  for (const res of [intRes, funnelRes, failRes, lastRes]) {
    if (res.error) throw new Error(`Forma lidlari so'rovi: ${res.error.message}`);
  }
  const cfg = configOf(intRes.data?.config);
  return {
    connected: intRes.data?.status === "connected",
    funnelId: typeof cfg.funnel_id === "string" ? cfg.funnel_id : null,
    lastLeadAt: lastRes.data ? String(lastRes.data.created_at) : null,
    funnels: (funnelRes.data ?? []).map((f) => {
      const product = Array.isArray(f.products) ? f.products[0] : f.products;
      return {
        id: String(f.id),
        title: product?.name ? String(product.name) : String(f.slug),
        active: f.status === "active",
      };
    }),
    failures: (failRes.data ?? []).map((r) => ({
      id: String(r.id),
      name: r.customer_name ? String(r.customer_name) : null,
      phone: r.phone ? String(r.phone) : null,
      errorCode: String(r.error_code ?? "unknown"),
      createdAt: String(r.created_at),
    })),
  };
}

/** Sahifani tanlaydi; `rotate` yoki birinchi ulashda yangi maxfiy manzil beradi (bir marta ko'rinadi). */
export async function saveFormSource(
  db: SupabaseClient,
  actor: string,
  input: { workspaceId: string; funnelId: string; rotate: boolean },
): Promise<{ ok: true; urlOnce: string | null } | MutationFailure> {
  if (!z.uuid().safeParse(input.funnelId).success) {
    return { ok: false, code: "VALIDATION", error: "Mahsulot sahifasini tanlang" };
  }
  const { data: funnel, error: funnelErr } = await db
    .from("funnels")
    .select("id")
    .eq("id", input.funnelId)
    .eq("workspace_id", input.workspaceId)
    .neq("status", "archived")
    .maybeSingle();
  if (funnelErr) return dbError(funnelErr.message);
  if (!funnel) return { ok: false, code: "NOT_FOUND", error: "Sahifa topilmadi" };

  const { data: existing, error: loadErr } = await db
    .from("integrations")
    .select("id, status, config")
    .eq("workspace_id", input.workspaceId)
    .eq("provider", LEAD_FORM_PROVIDER)
    .maybeSingle();
  if (loadErr) return dbError(loadErr.message);

  const cfg = configOf(existing?.config);
  const needsToken =
    input.rotate || existing?.status !== "connected" || typeof cfg.token_hash !== "string";
  const token = needsToken ? randomBytes(24).toString("base64url") : null;
  const row = {
    status: "connected",
    config: {
      funnel_id: input.funnelId,
      token_hash: token ? hashLeadToken(token) : cfg.token_hash,
    },
    last_error: null,
  };
  const saved = existing
    ? await db
        .from("integrations")
        .update(row)
        .eq("id", existing.id)
        .eq("workspace_id", input.workspaceId)
        .select("id")
        .single()
    : await db
        .from("integrations")
        .insert({ ...row, workspace_id: input.workspaceId, provider: LEAD_FORM_PROVIDER })
        .select("id")
        .single();
  if (saved.error) return dbError(saved.error.message);

  await writeAdminAuditLog(db, {
    actorEmail: actor,
    action: "lead_form.saved",
    entityType: "workspace",
    entityId: input.workspaceId,
    workspaceId: input.workspaceId,
    before: null,
    after: { changedFields: token ? ["funnel_id", "token"] : ["funnel_id"] },
  });
  return {
    ok: true,
    urlOnce: token
      ? `${SITE_CONFIG.siteUrl}/api/webhooks/leads/${String(saved.data.id)}/${token}`
      : null,
  };
}

export async function disconnectFormSource(
  db: SupabaseClient,
  actor: string,
  workspaceId: string,
): Promise<{ ok: true } | MutationFailure> {
  const { error } = await db
    .from("integrations")
    .update({ status: "disabled", config: {}, last_error: null })
    .eq("workspace_id", workspaceId)
    .eq("provider", LEAD_FORM_PROVIDER);
  if (error) return dbError(error.message);
  await writeAdminAuditLog(db, {
    actorEmail: actor,
    action: "lead_form.disconnected",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: null,
    after: { status: "disabled" },
  });
  return { ok: true };
}
