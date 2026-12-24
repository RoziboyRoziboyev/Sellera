import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "@/lib/db/admin";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import {
  buildPublicStorageUrl,
  buildStorageObjectPath,
  ensureFunnelMediaBucket,
  FUNNEL_MEDIA_BUCKET,
  MAX_ASSET_BYTES,
  validateUploadedImageBuffer,
} from "@/lib/funnel/content-assets";

export interface UploadResult {
  status: number;
  body: Record<string, unknown>;
}

/** Bitta rasmni tekshirib (hajm, tur, magic bytes), shu do'kon va voronka papkasiga yozadi. */
export async function storeFunnelImage(input: {
  db?: SupabaseClient;
  supabaseUrl?: string;
  workspaceId: string;
  funnelId: string;
  file: FormDataEntryValue | null;
  actorEmail: string;
}): Promise<UploadResult> {
  const { workspaceId, funnelId, file, actorEmail } = input;

  if (
    !file ||
    typeof file === "string" ||
    typeof file.arrayBuffer !== "function"
  ) {
    return { status: 400, body: { error: "Rasm fayli tanlanmagan" } };
  }

  if (file.size > MAX_ASSET_BYTES) {
    return {
      status: 413,
      body: { error: "Rasm hajmi 3 MB dan oshmasligi kerak" },
    };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  let validated;
  try {
    validated = validateUploadedImageBuffer(buffer, {
      fileName: file.name || "image.bin",
      mimeType: file.type,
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
    input.supabaseUrl ??
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    ""
  ).trim();
  if (!supabaseUrl) {
    return {
      status: 500,
      body: { error: "Supabase Storage manzili sozlanmagan" },
    };
  }

  const db = input.db ?? adminDb();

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
    actorEmail,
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
