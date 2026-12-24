"use server";

import { revalidatePath, updateTag } from "next/cache";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { adminDb } from "@/lib/db/admin";
import { funnelCacheTag } from "@/lib/funnel/queries";
import type { MutationFailure } from "@/lib/integrations/mutation-types";
import { hitPostgresRateLimit } from "@/lib/rate-limit";
import {
  createSellerFunnel,
  saveSellerFunnel,
  setSellerFunnelActive,
  type SellerFunnelForm,
  type SellerFunnelNeed,
} from "./funnel-editor";
import { tSeller } from "./i18n";
import { requireSeller } from "./require-seller";

/** Baza xatosi matni sotuvchiga chiqmaydi. */
function safeFailure(scope: string, failure: MutationFailure): MutationFailure {
  if (failure.code !== "DB_ERROR" && failure.code !== "PARTIAL_FAILURE") return failure;
  console.error(`[seller:${scope}] ${failure.code}:`, sanitizeAdminError(failure.error));
  return { ok: false, code: failure.code, error: tSeller("seller.connections.dbError") };
}

function unexpected(scope: string, err: unknown): MutationFailure {
  return safeFailure(scope, {
    ok: false,
    code: "DB_ERROR",
    error: err instanceof Error ? err.message : "Noma'lum xato",
  });
}

function refresh(slugs: string[]): void {
  for (const slug of new Set(slugs)) {
    updateTag(funnelCacheTag(slug));
    revalidatePath(`/kabinet/voronkalar/${slug}`);
  }
  revalidatePath("/kabinet/voronkalar");
  revalidatePath("/kabinet");
}

export async function createSellerFunnelAction(input: {
  productName: string;
  priceSoum: number;
  deliveryFeeSoum: number;
}): Promise<{ ok: true; slug: string } | MutationFailure> {
  const session = await requireSeller();
  try {
    if (!(await hitPostgresRateLimit(`sel:newpage:${session.workspaceId}`, 86400, 30))) {
      return { ok: false, code: "VALIDATION", error: tSeller("seller.newFunnel.rateLimited") };
    }
    const result = await createSellerFunnel(adminDb(), session, input);
    if (!result.ok) return safeFailure("page-create", result);
    refresh([result.slug]);
    return result;
  } catch (err) {
    return unexpected("page-create", err);
  }
}

export async function saveSellerFunnelAction(
  input: SellerFunnelForm,
): Promise<
  { ok: true; slug: string; updatedAt: string; needs: SellerFunnelNeed[] } | MutationFailure
> {
  const session = await requireSeller();
  try {
    const result = await saveSellerFunnel(adminDb(), session, input);
    if (!result.ok) return safeFailure("page-save", result);
    refresh([result.oldSlug, result.slug]);
    return { ok: true, slug: result.slug, updatedAt: result.updatedAt, needs: result.needs };
  } catch (err) {
    return unexpected("page-save", err);
  }
}

export async function setSellerFunnelActiveAction(input: {
  funnelId: string;
  expectedUpdatedAt: string;
  active: boolean;
}): Promise<{ ok: true; status: "active" | "paused"; updatedAt: string } | MutationFailure> {
  const session = await requireSeller();
  try {
    const result = await setSellerFunnelActive(adminDb(), session, input);
    if (!result.ok) return safeFailure("page-status", result);
    refresh([result.slug]);
    return { ok: true, status: result.status, updatedAt: result.updatedAt };
  } catch (err) {
    return unexpected("page-status", err);
  }
}
