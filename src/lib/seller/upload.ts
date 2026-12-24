import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isSameOriginRequest } from "@/lib/admin/csrf";
import { createAdminAuthRouteClient, hasSupabaseAuthEnv } from "@/lib/admin/supabase-auth";
import { MAX_ASSET_BYTES } from "@/lib/funnel/content-assets";
import { storeFunnelImage } from "@/lib/funnel/media-upload";
import { hitPostgresRateLimit } from "@/lib/rate-limit";
import { isOperator, type SellerSession } from "./auth";
import { tSeller } from "./i18n";
import { loadSellerMembershipByUserId } from "./require-seller";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SellerUploadDeps {
  siteUrlEnv?: string;
  db?: SupabaseClient;
  supabaseUrl?: string;
  getSession?: (request: Request, response: NextResponse) => Promise<SellerSession | null>;
  hitRateLimit?: (key: string, windowSec: number, max: number) => Promise<boolean>;
}

async function defaultGetSession(
  request: Request,
  response: NextResponse,
): Promise<SellerSession | null> {
  if (!hasSupabaseAuthEnv()) return null;
  const { data, error } = await createAdminAuthRouteClient(request, response).auth.getUser();
  return error || !data.user ? null : loadSellerMembershipByUserId(data.user.id);
}

/** Do'kon faqat sessiyadan olinadi: formadagi `workspaceId` o'qilmaydi. */
export async function handleSellerUpload(
  request: Request,
  deps?: SellerUploadDeps,
): Promise<NextResponse> {
  const cookieJar = NextResponse.json({});
  const reply = (status: number, body: Record<string, unknown>) => {
    const response = NextResponse.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
    // Yangilangan sessiya cookie'lari yo'qolmasin
    for (const cookie of cookieJar.cookies.getAll()) response.cookies.set(cookie);
    return response;
  };

  if (!isSameOriginRequest(request, deps?.siteUrlEnv ?? process.env.NEXT_PUBLIC_SITE_URL)) {
    return reply(403, { error: tSeller("seller.errors.forbidden") });
  }
  try {
    const session = await (deps?.getSession ?? defaultGetSession)(request, cookieJar);
    if (!session || session.mustChangePassword || isOperator(session)) {
      return reply(401, { error: tSeller("seller.errors.forbidden") });
    }
    if (Number(request.headers.get("content-length") ?? 0) > MAX_ASSET_BYTES + 64 * 1024) {
      return reply(413, { error: "Rasm hajmi 3 MB dan oshmasligi kerak" });
    }
    if (
      !(await (deps?.hitRateLimit ?? hitPostgresRateLimit)(
        `sel:upload:${session.workspaceId}`,
        3600,
        60,
      ))
    ) {
      return reply(429, { error: tSeller("seller.editor.errors.tooManyUploads") });
    }

    const form = await request.formData();
    const funnelId = String(form.get("funnelId") ?? "");
    if (!UUID.test(funnelId)) return reply(400, { error: "Sahifa topilmadi" });

    const result = await storeFunnelImage({
      db: deps?.db,
      supabaseUrl: deps?.supabaseUrl,
      workspaceId: session.workspaceId,
      funnelId,
      file: form.get("file"),
      actorEmail: session.email,
    });
    if (result.status >= 500) {
      console.error("[seller:upload]", result.status);
      return reply(result.status, { error: tSeller("seller.editor.images.failed") });
    }
    return reply(result.status, result.body);
  } catch (err) {
    console.error("[seller:upload]", err instanceof Error ? err.name : "xato");
    return reply(500, { error: tSeller("seller.editor.images.failed") });
  }
}
