import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AdminForbiddenError,
  AdminUnauthorizedError,
  type AdminAccessDeps,
} from "@/lib/admin/auth";
import { isSameOriginRequest } from "@/lib/admin/csrf";
import { requireAdminRoute } from "@/lib/admin/require-admin";
import { storeFunnelImage, type UploadResult } from "@/lib/funnel/media-upload";

export interface AdminUploadDeps {
  db?: SupabaseClient;
  adminAccessDeps?: AdminAccessDeps;
  supabaseUrl?: string;
  siteUrlEnv?: string;
}

export type AdminUploadResult = UploadResult;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleAdminMediaUpload(
  request: Request,
  deps?: AdminUploadDeps,
): Promise<AdminUploadResult> {
  if (!isSameOriginRequest(request, deps?.siteUrlEnv)) {
    return { status: 403, body: { error: "Ruxsat etilmagan manba" } };
  }

  let adminEmail: string;
  try {
    const admin = await requireAdminRoute(deps?.adminAccessDeps);
    adminEmail = admin.email;
  } catch (err) {
    if (err instanceof AdminUnauthorizedError) {
      return { status: 401, body: { error: err.message } };
    }
    if (err instanceof AdminForbiddenError) {
      return { status: 403, body: { error: err.message } };
    }
    throw err;
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return { status: 400, body: { error: "Multipart forma o'qilmadi" } };
  }

  const workspaceIdRaw = formData.get("workspaceId");
  const funnelIdRaw = formData.get("funnelId");
  const fileRaw = formData.get("file");

  const workspaceId =
    typeof workspaceIdRaw === "string" ? workspaceIdRaw.trim() : "";
  const funnelId = typeof funnelIdRaw === "string" ? funnelIdRaw.trim() : "";

  if (!UUID_REGEX.test(workspaceId) || !UUID_REGEX.test(funnelId)) {
    return {
      status: 400,
      body: { error: "workspaceId va funnelId to'g'ri UUID bo'lishi kerak" },
    };
  }

  return storeFunnelImage({
    db: deps?.db,
    supabaseUrl: deps?.supabaseUrl,
    workspaceId,
    funnelId,
    file: fileRaw,
    actorEmail: adminEmail,
  });
}
