import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addSellerMember,
  removeSellerMember,
  resetSellerMemberPassword,
  type SellerMemberStore,
} from "@/lib/admin/members";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { hitPostgresRateLimit } from "@/lib/rate-limit";
import type { SellerSession } from "./auth";
import { tSeller } from "./i18n";

type Owner = Pick<SellerSession, "workspaceId" | "email" | "access">;
type Failure = { ok: false; error: string };

export type OperatorIssued =
  | { ok: true; userId: string; email: string; temporaryPassword: string }
  | Failure;

export interface OperatorRow {
  userId: string;
  email: string;
  mustChangePassword: boolean;
  createdAt: string;
}

export interface OperatorsData {
  operators: OperatorRow[];
  /** null — cheklovsiz (tarifsiz eski do'kon) */
  max: number | null;
}

const fail = (key: "limit" | "email" | "taken" | "notFound" | "rateLimited" | "generic"): Failure => ({
  ok: false,
  error: tSeller(`seller.operators.errors.${key}`),
});

function unexpected(scope: string, err: unknown): Failure {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("PLAN_LIMIT_OPERATORS")) return fail("limit");
  console.error(`[operators:${scope}]`, sanitizeAdminError(message));
  return fail("generic");
}

export async function getOperators(
  db: SupabaseClient,
  owner: Pick<Owner, "workspaceId" | "access">,
): Promise<OperatorsData> {
  const [membersRes, limitRes] = await Promise.all([
    db
      .from("workspace_members")
      .select("user_id, email, must_change_password, created_at")
      .eq("workspace_id", owner.workspaceId)
      .eq("role", "operator")
      .order("created_at", { ascending: true }),
    owner.access.plan
      ? db.from("plan_limits").select("max_operators").eq("plan", owner.access.plan).maybeSingle()
      : null,
  ]);
  if (membersRes.error) throw new Error(`Operatorlar: ${membersRes.error.message}`);
  if (limitRes?.error) throw new Error(`Tarif chegarasi: ${limitRes.error.message}`);
  return {
    operators: (membersRes.data ?? []).map((m) => ({
      userId: String(m.user_id),
      email: String(m.email ?? ""),
      mustChangePassword: Boolean(m.must_change_password),
      createdAt: String(m.created_at),
    })),
    max: limitRes?.data ? Number(limitRes.data.max_operators) : null,
  };
}

export async function addOperator(
  db: SupabaseClient,
  store: SellerMemberStore,
  owner: Owner,
  email: string,
  hitRateLimit: typeof hitPostgresRateLimit = hitPostgresRateLimit,
): Promise<OperatorIssued> {
  try {
    if (!(await hitRateLimit(`sel:operator:${owner.workspaceId}`, 3600, 20))) {
      return fail("rateLimited");
    }
    // Akkaunt ochishdan oldin tekshiramiz; poygada bazadagi trigger to'xtatadi
    const { operators, max } = await getOperators(db, owner);
    if (max !== null && operators.length >= max) return fail("limit");

    const result = await addSellerMember(store, {
      workspaceId: owner.workspaceId,
      email,
      actorEmail: `seller:${owner.email}`,
      role: "operator",
    });
    if (result.ok) return result;
    // Email boshqa do'konda borligini sotuvchiga aytmaymiz
    return fail(result.code === "VALIDATION" ? "email" : "taken");
  } catch (err) {
    return unexpected("add", err);
  }
}

/** Egasi faqat o'z do'konidagi operatorga tegadi, boshqa egaga emas. */
async function findOperator(store: SellerMemberStore, owner: Owner, userId: string) {
  const member = await store.findMemberInWorkspace(owner.workspaceId, userId);
  return member?.role === "operator" ? member : null;
}

export async function resetOperatorPassword(
  store: SellerMemberStore,
  owner: Owner,
  userId: string,
): Promise<OperatorIssued> {
  try {
    if (!(await findOperator(store, owner, userId))) return fail("notFound");
    const result = await resetSellerMemberPassword(store, {
      workspaceId: owner.workspaceId,
      userId,
      actorEmail: `seller:${owner.email}`,
    });
    return result.ok ? result : fail("notFound");
  } catch (err) {
    return unexpected("reset", err);
  }
}

export async function removeOperator(
  store: SellerMemberStore,
  owner: Owner,
  userId: string,
): Promise<{ ok: true } | Failure> {
  try {
    if (!(await findOperator(store, owner, userId))) return fail("notFound");
    const result = await removeSellerMember(store, {
      workspaceId: owner.workspaceId,
      userId,
      actorEmail: `seller:${owner.email}`,
    });
    return result.ok ? { ok: true } : fail("notFound");
  } catch (err) {
    return unexpected("remove", err);
  }
}
