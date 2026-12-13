import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "@/lib/db/admin";
import {
  AdminForbiddenError,
  AdminUnauthorizedError,
  type AdminAccessDeps,
} from "@/lib/admin/auth";
import { isSameOriginRequest } from "@/lib/admin/csrf";
import { requireAdminRoute } from "@/lib/admin/require-admin";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import {
  buildPublicStorageUrl,
  buildStorageObjectPath,
  ensureFunnelMediaBucket,
  FUNNEL_MEDIA_BUCKET,
  MAX_ASSET_BYTES,
  validateUploadedImageBuffer,
} from "@/lib/funnel/content-assets";

export interface AdminUploadDeps {
  db?: SupabaseClient;
  adminAccessDeps?: AdminAccessDeps;
  supabaseUrl?: string;
  siteUrlEnv?: string;
}

export interface AdminUploadResult {
  status: number;
  body: Record<string, unknown>;
}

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

  if (
    !fileRaw ||
    typeof fileRaw === "string" ||
    typeof fileRaw.arrayBuffer !== "function"
  ) {
    return { status: 400, body: { error: "Rasm fayli tanlanmagan" } };
  }

  if (fileRaw.size > MAX_ASSET_BYTES) {
    return {
      status: 413,
      body: { error: "Rasm hajmi 3 MB dan oshmasligi kerak" },
    };
  }

  const buffer = Buffer.from(await fileRaw.arrayBuffer());
  let validated;
  try {
    validated = validateUploadedImageBuffer(buffer, {
      fileName: fileRaw.name || "image.bin",
      mimeType: fileRaw.type,
    });
  } catch (err) {
    return {
      status: 400,
      body: {
        error: err instanceof Error ? err.message : "Rasm formati noto'g'ri",
      },
    };
  }

  const supabaseUrl = (
    deps?.supabaseUrl ??
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    ""
  ).trim();
  if (!supabaseUrl) {
    return {
      status: 500,
      body: { error: "Supabase Storage manzili sozlanmagan" },
    };
  }

  const db = deps?.db ?? adminDb();

  const [{ data: ws, error: wsErr }, { data: funnel, error: fErr }] =
    await Promise.all([
      db
        .from("workspaces")
        .select("id, slug")
        .eq("id", workspaceId)
        .maybeSingle(),
      db
        .from("funnels")
        .select("id, slug, workspace_id")
        .eq("id", funnelId)
        .eq("workspace_id", workspaceId)
        .maybeSingle(),
    ]);

  if (wsErr || fErr) {
    return {
      status: 500,
      body: { error: "Do'kon yoki voronkani tekshirishda ichki xato" },
    };
  }

  if (!ws || !funnel) {
    return {
      status: 404,
      body: { error: "Voronka yoki do'kon topilmadi" },
    };
  }

  await ensureFunnelMediaBucket(db.storage);

  const objectPath = buildStorageObjectPath(
    String(ws.slug),
    String(funnel.slug),
    validated.sha256Prefix,
    validated.ext,
  );

  const { error: uploadErr } = await db.storage
    .from(FUNNEL_MEDIA_BUCKET)
    .upload(objectPath, buffer, {
      contentType: validated.contentType,
      upsert: true,
    });

  if (uploadErr) {
    return {
      status: 500,
      body: { error: `Rasmni Storage'ga yuklashda xato: ${uploadErr.message}` },
    };
  }

  const publicUrl = buildPublicStorageUrl(
    supabaseUrl,
    FUNNEL_MEDIA_BUCKET,
    objectPath,
  );

  await writeAdminAuditLog(db, {
    actorEmail: adminEmail,
    action: "media.uploaded",
    entityType: "media",
    entityId: funnelId,
    workspaceId,
    before: null,
    after: {
      objectPath,
      contentType: validated.contentType,
      size: validated.size,
    },
  });

  return {
    status: 200,
    body: {
      url: publicUrl,
      path: objectPath,
    },
  };
}
