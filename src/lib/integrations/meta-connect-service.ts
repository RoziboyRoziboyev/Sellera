import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import {
  metaConnectFormSchema,
  type MetaConnectFormInput,
} from "@/lib/admin/validation";
import {
  buildMetaConnectInputFromForm,
  runMetaConnect,
} from "@/lib/funnel/meta-connect";
import { createSupabaseMetaConnectStore } from "@/lib/funnel/supabase-integration-store";
import {
  formatZodErrors,
  type MutationFailure,
} from "@/lib/integrations/mutation-types";

export const TEST_EVENT_CODE_TTL_MS = 60 * 60 * 1000;
const TEST_EVENT_CODE_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

function redactSecretFromError(message: string, secret: string): string {
  const trimmed = secret.trim();
  const masked =
    trimmed.length > 0 ? message.split(trimmed).join("[REDACTED]") : message;
  return sanitizeAdminError(masked) ?? "Meta sozlamalarini saqlashda xato";
}

function computeSellerMetaChangedFields(
  input: MetaConnectFormInput,
): string[] {
  const fields: string[] = [];
  if (input.pixelId?.trim()) fields.push("pixelId");
  if (input.currency) fields.push("currency");
  if (input.currency === "USD" && input.usdRateUzs !== undefined && input.usdRateUzs !== null) {
    fields.push("usdRateUzs");
  }
  if (input.capiToken?.trim()) fields.push("capiToken");
  return fields;
}

export async function saveSellerMetaIntegration(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    input: MetaConnectFormInput;
    supabaseUrl?: string;
    auditMode?: "admin" | "seller";
  },
): Promise<
  | {
      ok: true;
      slug: string;
      funnelSlugs: string[];
      pixelId: string | null;
      hasSecret: boolean;
      currency: "UZS" | "USD" | null;
      usdRateUzs: number | null;
    }
  | MutationFailure
> {
  const parsed = metaConnectFormSchema.safeParse(options.input);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const [
    { data: ws, error: wsErr },
    { data: funnels, error: fErr },
    { data: existingInt, error: intErr },
  ] = await Promise.all([
    db
      .from("workspaces")
      .select("id, slug, meta_pixel_id")
      .eq("id", options.workspaceId)
      .maybeSingle(),
    db
      .from("funnels")
      .select("slug")
      .eq("workspace_id", options.workspaceId),
    db
      .from("integrations")
      .select("config")
      .eq("workspace_id", options.workspaceId)
      .eq("provider", "meta_capi")
      .maybeSingle(),
  ]);

  if (wsErr || fErr || intErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Meta ma'lumotlarini o'qishda xato: ${(wsErr ?? fErr ?? intErr)!.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }

  const slug = String(ws.slug);
  const funnelSlugs = (funnels ?? []).map((f) => String(f.slug));
  const oldConfig =
    existingInt?.config && typeof existingInt.config === "object"
      ? (existingInt.config as Record<string, unknown>)
      : null;

  const adapterInput = buildMetaConnectInputFromForm({
    shopSlug: slug,
    pixelId: parsed.data.pixelId,
    currency: parsed.data.currency,
    usdRateUzs: parsed.data.usdRateUzs,
    capiToken: parsed.data.capiToken,
    supabaseUrl:
      options.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "",
  });

  let connectResult;
  try {
    connectResult = await runMetaConnect(
      createSupabaseMetaConnectStore(db),
      adapterInput,
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const redacted = redactSecretFromError(rawMsg, parsed.data.capiToken);
    if (options.auditMode === "seller") {
      console.error("[seller:meta.connect] error:", redacted);
      return {
        ok: false,
        code: "DB_ERROR",
        error: redacted,
      };
    }
    return {
      ok: false,
      code: "VALIDATION",
      error: redacted,
    };
  }

  if (connectResult.dryRun) {
    throw new Error("Kutilmagan dryRun holati");
  }

  const finalConfig =
    connectResult.capiResult.mode === "skipped"
      ? oldConfig
      : connectResult.capiResult.config;

  const finalCurrency =
    finalConfig?.currency === "USD" || finalConfig?.currency === "UZS"
      ? finalConfig.currency
      : null;
  const rawUsdRate =
    finalConfig && "usd_rate_uzs" in finalConfig
      ? finalConfig.usd_rate_uzs
      : null;
  const finalRate =
    finalCurrency === "USD" && typeof rawUsdRate === "number"
      ? rawUsdRate
      : null;

  if (options.auditMode === "seller") {
    await writeAdminAuditLog(db, {
      actorEmail,
      action: "meta.updated",
      entityType: "workspace",
      entityId: options.workspaceId,
      workspaceId: options.workspaceId,
      before: null,
      after: {
        changedFields: computeSellerMetaChangedFields(options.input),
      },
    });
  } else {
    await writeAdminAuditLog(db, {
      actorEmail,
      action: "meta.updated",
      entityType: "workspace",
      entityId: options.workspaceId,
      workspaceId: options.workspaceId,
      before: {
        pixelId: ws.meta_pixel_id ? String(ws.meta_pixel_id) : null,
        currency:
          oldConfig?.currency === "USD" || oldConfig?.currency === "UZS"
            ? oldConfig.currency
            : null,
      },
      after: {
        pixelId: connectResult.pixelId,
        currency: finalCurrency,
        usdRateUzs: finalRate,
        token: parsed.data.capiToken ? "set" : "unchanged",
      },
    });
  }

  return {
    ok: true,
    slug,
    funnelSlugs,
    pixelId: connectResult.pixelId,
    hasSecret: connectResult.hasSecret,
    currency: finalCurrency,
    usdRateUzs: finalRate,
  };
}

export async function saveMetaTestEventCode(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    testEventCode: string;
    nowMs?: number;
  },
): Promise<
  | { ok: true; testEventCode: string | null; testEventUntil: string | null }
  | MutationFailure
> {
  const trimmed = options.testEventCode.trim();
  if (trimmed && !TEST_EVENT_CODE_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: "VALIDATION",
      error:
        "Sinov kodi faqat lotin harflari, raqamlar, '-' va '_' dan iborat (1–64 belgi) bo'lishi kerak",
      fieldErrors: {
        testEventCode:
          "Sinov kodi faqat lotin harflari, raqamlar, '-' va '_' dan iborat bo'lishi kerak",
      },
    };
  }

  const { data: existingInt, error: intErr } = await db
    .from("integrations")
    .select("id, status, config, secret_id")
    .eq("workspace_id", options.workspaceId)
    .eq("provider", "meta_capi")
    .maybeSingle();

  if (intErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Meta integratsiyasini o'qishda xato: ${intErr.message}`,
    };
  }

  if (!existingInt || existingInt.status !== "connected" || !existingInt.secret_id) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval Meta Pixel va CAPI tokenni ulang",
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const existingConfig =
    existingInt.config &&
    typeof existingInt.config === "object" &&
    !Array.isArray(existingInt.config)
      ? { ...(existingInt.config as Record<string, unknown>) }
      : {};

  let nextCode: string | null = null;
  let nextUntil: string | null = null;
  if (trimmed) {
    nextCode = trimmed;
    nextUntil = new Date(nowMs + TEST_EVENT_CODE_TTL_MS).toISOString();
    existingConfig.test_event_code = nextCode;
    existingConfig.test_event_until = nextUntil;
  } else {
    delete existingConfig.test_event_code;
    delete existingConfig.test_event_until;
  }

  const { error: updErr } = await db
    .from("integrations")
    .update({ config: existingConfig })
    .eq("id", existingInt.id)
    .eq("workspace_id", options.workspaceId);

  if (updErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Sinov kodini saqlashda xato: ${updErr.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: trimmed ? "meta.test_event_set" : "meta.test_event_cleared",
    entityType: "workspace",
    entityId: options.workspaceId,
    workspaceId: options.workspaceId,
    before: null,
    after: { changedFields: ["testEventCode"] },
  });

  return {
    ok: true,
    testEventCode: nextCode,
    testEventUntil: nextUntil,
  };
}
