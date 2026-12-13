"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import { createAdminAuthServerClient } from "@/lib/admin/supabase-auth";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import { checkRateLimit, hitPostgresRateLimit } from "@/lib/rate-limit";
import { sellerPasswordRateLimitKey } from "./auth";
import { tSeller } from "./i18n";
import { requireSeller } from "./require-seller";

export interface ChangePasswordState {
  error?: string;
}

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10).max(200),
  confirmPassword: z.string().min(1).max(200),
});

async function hitPasswordRateLimit(key: string): Promise<boolean> {
  if (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return checkRateLimit(key, 10, 900 * 1000).allowed;
  }
  return hitPostgresRateLimit(key, 900, 10);
}

export async function changeSellerPasswordAction(
  _prevState: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const session = await requireSeller({ allowMustChangePassword: true });

  const parsed = changePasswordSchema.safeParse({
    currentPassword: String(formData.get("currentPassword") ?? ""),
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
  });

  if (!parsed.success) {
    const newPw = String(formData.get("newPassword") ?? "");
    if (newPw.length > 0 && newPw.length < 10) {
      return { error: tSeller("seller.password.tooShort") };
    }
    return { error: tSeller("seller.password.error") };
  }

  const { currentPassword, newPassword, confirmPassword } = parsed.data;
  if (newPassword !== confirmPassword) {
    return { error: tSeller("seller.password.mismatch") };
  }
  if (newPassword === currentPassword) {
    return { error: tSeller("seller.password.sameAsCurrent") };
  }

  const allowed = await hitPasswordRateLimit(
    sellerPasswordRateLimitKey(session.email),
  );
  if (!allowed) {
    return { error: tSeller("seller.password.rateLimited") };
  }

  const supabase = await createAdminAuthServerClient();
  const { error: signInErr } = await supabase.auth.signInWithPassword({
    email: session.email,
    password: currentPassword,
  });
  if (signInErr) {
    return { error: tSeller("seller.password.invalidCurrent") };
  }

  const db = adminDb();
  const { error: authUpdErr } = await db.auth.admin.updateUserById(
    session.userId,
    { password: newPassword },
  );
  if (authUpdErr) {
    return { error: tSeller("seller.password.error") };
  }

  const { error: memErr } = await db
    .from("workspace_members")
    .update({ must_change_password: false })
    .eq("user_id", session.userId)
    .eq("workspace_id", session.workspaceId);

  if (memErr) {
    return { error: tSeller("seller.password.error") };
  }

  redirect("/kabinet");
}
