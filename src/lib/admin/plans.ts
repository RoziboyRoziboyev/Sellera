import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  isPlan,
  parseWorkspaceAccess,
  PLANS,
  UNLIMITED_ACCESS,
  type Plan,
  type WorkspaceAccess,
} from "@/lib/access";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import type { MutationFailure } from "@/lib/integrations/mutation-types";
import { writeAdminAuditLog } from "./audit";

export interface PlanLimits {
  plan: Plan;
  maxActiveFunnels: number;
  maxOperators: number;
  maxWorkspaces: number;
  gapi: boolean;
}

export async function getPlanLimits(db: SupabaseClient): Promise<PlanLimits[]> {
  const { data, error } = await db
    .from("plan_limits")
    .select("plan, max_active_funnels, max_operators, max_workspaces, gapi");
  if (error) throw new Error(`plan_limits: ${error.message}`);
  return (data ?? [])
    .filter((row) => isPlan(row.plan))
    .map((row) => ({
      plan: row.plan as Plan,
      maxActiveFunnels: Number(row.max_active_funnels),
      maxOperators: Number(row.max_operators),
      maxWorkspaces: Number(row.max_workspaces),
      gapi: row.gapi === true,
    }))
    .sort((a, b) => a.maxActiveFunnels - b.maxActiveFunnels);
}

export interface SellerPlanInfo {
  access: WorkspaceAccess;
  ownerPhone: string | null;
  limits: PlanLimits[];
}

function noDbInE2E(): boolean {
  return (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  );
}

export async function getSellerPlanInfo(workspaceId: string): Promise<SellerPlanInfo> {
  if (noDbInE2E()) {
    return { access: UNLIMITED_ACCESS, ownerPhone: null, limits: [] };
  }
  const db = adminDb();
  const [wsRes, limits] = await Promise.all([
    db
      .from("workspaces")
      .select("plan, is_trial, access_until, blocked_at, owner_phone")
      .eq("id", workspaceId)
      .maybeSingle(),
    getPlanLimits(db),
  ]);
  if (wsRes.error) throw new Error(`Do'kon tarifi: ${wsRes.error.message}`);
  return {
    access: parseWorkspaceAccess(wsRes.data ?? {}),
    ownerPhone: wsRes.data?.owner_phone ? String(wsRes.data.owner_phone) : null,
    limits,
  };
}

const planInputSchema = z.object({
  workspaceId: z.string().uuid(),
  plan: z.enum(PLANS).nullable(),
  /** Oxirgi ish kuni (YYYY-MM-DD, Toshkent). Shu kun tugaguncha ishlaydi. */
  lastDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
});

function dbFailure(error: { message: string }): MutationFailure {
  return { ok: false, code: "DB_ERROR", error: `Saqlashda xato: ${error.message}` };
}

export async function setSellerPlan(
  db: SupabaseClient,
  actorEmail: string,
  rawInput: { workspaceId: string; plan: string | null; lastDay: string | null },
): Promise<{ ok: true } | MutationFailure> {
  const parsed = planInputSchema.safeParse(rawInput);
  if (!parsed.success || (parsed.data.plan === null) !== (parsed.data.lastDay === null)) {
    return { ok: false, code: "VALIDATION", error: "Tarif va oxirgi kunni birga tanlang" };
  }
  const { workspaceId, plan, lastDay } = parsed.data;
  let accessUntil: string | null = null;
  if (lastDay !== null) {
    const start = Date.parse(`${lastDay}T00:00:00.000+05:00`);
    if (!Number.isFinite(start)) {
      return { ok: false, code: "VALIDATION", error: "Sana noto'g'ri" };
    }
    accessUntil = new Date(start + 24 * 60 * 60 * 1000).toISOString();
  }
  const { error } = await db.rpc("set_workspace_plan", {
    p_workspace_id: workspaceId,
    p_plan: plan,
    p_access_until: accessUntil,
    p_actor_email: actorEmail,
  });
  return error ? dbFailure(error) : { ok: true };
}

export async function setSellerBlocked(
  db: SupabaseClient,
  actorEmail: string,
  input: { workspaceId: string; blocked: boolean },
): Promise<{ ok: true } | MutationFailure> {
  if (!z.string().uuid().safeParse(input.workspaceId).success || typeof input.blocked !== "boolean") {
    return { ok: false, code: "VALIDATION", error: "Noto'g'ri so'rov" };
  }
  const { error } = await db.rpc("set_workspace_blocked", {
    p_workspace_id: input.workspaceId,
    p_blocked: input.blocked,
    p_actor_email: actorEmail,
  });
  return error ? dbFailure(error) : { ok: true };
}

export async function listFunnelSlugs(db: SupabaseClient, workspaceId: string): Promise<string[]> {
  const { data } = await db.from("funnels").select("slug").eq("workspace_id", workspaceId);
  return (data ?? []).map((row) => String(row.slug));
}

export interface SignupHealth {
  ok: boolean;
  enabled: boolean;
  started7d: number;
  verified7d: number;
  completed7d: number;
}

export async function getSignupHealth(now = new Date()): Promise<SignupHealth> {
  const empty = { enabled: false, started7d: 0, verified7d: 0, completed7d: 0 };
  if (noDbInE2E()) return { ok: true, ...empty };
  try {
    const db = adminDb();
    const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const count = async (column?: "verified_at" | "completed_at") => {
      let query = db
        .from("signup_requests")
        .select("id", { count: "exact", head: true })
        .gte("created_at", since);
      if (column) query = query.not(column, "is", null);
      const { count: n, error } = await query;
      if (error) throw new Error(error.message);
      return n ?? 0;
    };
    const [settings, started7d, verified7d, completed7d] = await Promise.all([
      db.from("platform_settings").select("signup_enabled").eq("id", 1).maybeSingle(),
      count(),
      count("verified_at"),
      count("completed_at"),
    ]);
    if (settings.error) throw new Error(settings.error.message);
    return {
      ok: true,
      enabled: settings.data?.signup_enabled === true,
      started7d,
      verified7d,
      completed7d,
    };
  } catch {
    return { ok: false, ...empty };
  }
}

export async function setSignupEnabled(
  db: SupabaseClient,
  actorEmail: string,
  enabled: boolean,
): Promise<{ ok: true } | MutationFailure> {
  if (typeof enabled !== "boolean") {
    return { ok: false, code: "VALIDATION", error: "Noto'g'ri so'rov" };
  }
  const { error } = await db
    .from("platform_settings")
    .upsert(
      { id: 1, signup_enabled: enabled, updated_at: new Date().toISOString() },
      { onConflict: "id" },
    );
  if (error) return dbFailure(error);
  await writeAdminAuditLog(db, {
    actorEmail,
    action: enabled ? "signup.opened" : "signup.closed",
    entityType: "workspace",
    entityId: "00000000-0000-0000-0000-000000000001",
    workspaceId: null,
    after: { enabled },
  });
  return { ok: true };
}
