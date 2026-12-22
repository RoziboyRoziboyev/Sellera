import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidRegionDistrict } from "@/config/regions";
import { fromSoum } from "@/lib/money";
import {
  extractAllowedAddressFields,
  type OrderAddressField,
} from "@/lib/admin/queries";
import { parsePaymentSettings } from "@/lib/orders/pricing";
import {
  buildMetaConnectInputFromForm,
  runMetaConnect,
} from "@/lib/funnel/meta-connect";
import { generateTelegramConnectCode } from "@/lib/telegram/connect-code";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import {
  funnelContentSchema,
  parseFunnelContent,
  type FunnelContent,
} from "@/lib/funnel/schema";
import {
  funnelContentInputSchema,
  isExternalOrRootUrl,
} from "@/lib/funnel/content-assets";
import {
  applyFunnelOffersSync,
  assertFunnelOwnership,
  buildFunnelWritePlan,
  planFunnelOffersSync,
  upsertPilotProduct,
  type DesiredFunnelOffer,
  type ExistingFunnelRef,
} from "@/lib/funnel/seed-helpers";
import {
  createSupabaseMetaConnectStore,
  createSupabaseOffersStore,
  createSupabaseProductStore,
} from "@/lib/funnel/supabase-integration-store";
import {
  computeChangedContentFields,
  writeAdminAuditLog,
} from "@/lib/admin/audit";
import {
  buildPaymentSettingsFromForm,
  checkFunnelActivationReadiness,
  FUNNEL_STATUSES,
  funnelSettingsInputSchema,
  metaConnectFormSchema,
  sellerCreateSchema,
  sellerUpdateSchema,
  validateSlug,
  type FunnelSettingsInput,
  type FunnelStatus,
  type MetaConnectFormInput,
} from "@/lib/admin/validation";

export type MutationFailureCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "CONFIRM_OPEN_ORDERS"
  | "DRAFT_ONLY"
  | "PARTIAL_FAILURE"
  | "DB_ERROR";

export type MutationFailure = {
  ok: false;
  code: MutationFailureCode;
  error: string;
  fieldErrors?: Record<string, string>;
  warnings?: string[];
};

const CONFLICT_MESSAGE = "Boshqa oynada o'zgartirilgan, sahifani yangilang";
const LOCKED_SLUG_MESSAGE =
  "Faol voronka manzilini o'zgartirib bo'lmaydi — reklama havolalari buziladi";

function isUniqueViolation(error: { code?: string; message?: string } | null): boolean {
  return error?.code === "23505" || Boolean(error?.message?.includes("duplicate key"));
}

function formatZodErrors(issues: { path: PropertyKey[]; message: string }[]): {
  message: string;
  fieldErrors: Record<string, string>;
} {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join(".") || "_form";
    if (!fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  const first = issues[0]?.message ?? "Kiritilgan ma'lumotlar noto'g'ri";
  return { message: first, fieldErrors };
}

async function isAtmosConnected(
  db: SupabaseClient,
  workspaceId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("integrations")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("provider", "atmos")
    .eq("status", "connected")
    .maybeSingle();
  if (error) {
    throw new Error(`Atmos integratsiyasini tekshirishda xato: ${error.message}`);
  }
  return Boolean(data);
}

export async function createSeller(
  db: SupabaseClient,
  actorEmail: string,
  rawInput: { name: string; slug: string },
): Promise<
  | { ok: true; workspace: { id: string; name: string; slug: string } }
  | MutationFailure
> {
  const parsed = sellerCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const { name, slug } = parsed.data;
  const { data: existing, error: lookupErr } = await db
    .from("workspaces")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (lookupErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'kon tekshiruvida xato: ${lookupErr.message}`,
    };
  }
  if (existing) {
    return {
      ok: false,
      code: "CONFLICT",
      error: "Bu do'kon slugi allaqachon band",
      fieldErrors: { slug: "Bu do'kon slugi allaqachon band" },
    };
  }

  const connectCode = generateTelegramConnectCode();
  const { data: inserted, error: insertErr } = await db
    .from("workspaces")
    .insert({
      name,
      slug,
      telegram_connect_code: connectCode,
      meta_pixel_id: null,
    })
    .select("id, name, slug")
    .single();

  if (insertErr || !inserted) {
    if (isUniqueViolation(insertErr)) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu do'kon slugi allaqachon band",
        fieldErrors: { slug: "Bu do'kon slugi allaqachon band" },
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'kon yaratishda xato: ${insertErr?.message ?? "noma'lum"}`,
    };
  }

  const workspace = {
    id: String(inserted.id),
    name: String(inserted.name),
    slug: String(inserted.slug),
  };

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "seller.created",
    entityType: "workspace",
    entityId: workspace.id,
    workspaceId: workspace.id,
    before: null,
    after: { name: workspace.name, slug: workspace.slug },
  });

  return { ok: true, workspace };
}

export async function updateSellerName(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
  rawInput: { name: string; expectedUpdatedAt: string },
): Promise<
  | { ok: true; workspace: { id: string; name: string; slug: string; updatedAt: string } }
  | MutationFailure
> {
  const parsed = sellerUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const { data: currentWs, error: loadErr } = await db
    .from("workspaces")
    .select("id, name")
    .eq("id", workspaceId)
    .maybeSingle();
  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!currentWs) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }
  const oldName = String(currentWs.name);

  const nowIso = new Date().toISOString();
  const { data: updatedRows, error: updateErr } = await db
    .from("workspaces")
    .update({
      name: parsed.data.name,
      updated_at: nowIso,
    })
    .eq("id", workspaceId)
    .eq("updated_at", parsed.data.expectedUpdatedAt)
    .select("id, name, slug, updated_at");

  if (updateErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'kon nomini yangilashda xato: ${updateErr.message}`,
    };
  }

  if (!updatedRows || updatedRows.length === 0) {
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  const row = updatedRows[0];
  const workspace = {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    updatedAt: String(row.updated_at),
  };

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "seller.updated",
    entityType: "workspace",
    entityId: workspace.id,
    workspaceId: workspace.id,
    before: { name: oldName },
    after: { name: workspace.name, slug: workspace.slug },
  });

  return { ok: true, workspace };
}

function buildDesiredOffers(offers: FunnelSettingsInput["offers"]): DesiredFunnelOffer[] {
  return offers.map((offer, idx) => ({
    title: offer.title.trim(),
    quantity: offer.quantity,
    price_tiyin: fromSoum(offer.priceSoum).toString(),
    badge: offer.badge.trim() ? offer.badge.trim() : null,
    is_default: offer.isDefault,
    sort: idx,
  }));
}

export async function createFunnelWithProduct(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    input: FunnelSettingsInput;
  },
): Promise<
  | { ok: true; funnelId: string; slug: string; productId: string }
  | MutationFailure
> {
  const parsed = funnelSettingsInputSchema.safeParse(options.input);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const slugCheck = validateSlug(parsed.data.slug);
  if (!slugCheck.ok) {
    return {
      ok: false,
      code: "VALIDATION",
      error: slugCheck.error,
      fieldErrors: { slug: slugCheck.error },
    };
  }

  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, name, slug")
    .eq("id", options.workspaceId)
    .maybeSingle();
  if (wsErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${wsErr.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }

  if (parsed.data.atmosEnabled) {
    const atmosOk = await isAtmosConnected(db, options.workspaceId);
    if (!atmosOk) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "Atmos integratsiyasi ulanmagan — avval Atmos'ni ulang",
        fieldErrors: { atmosEnabled: "Atmos ulanmagan" },
      };
    }
  }

  const { data: slugTaken, error: slugErr } = await db
    .from("funnels")
    .select("id")
    .eq("slug", slugCheck.slug)
    .maybeSingle();
  if (slugErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Voronka manzilini tekshirishda xato: ${slugErr.message}`,
    };
  }
  if (slugTaken) {
    return {
      ok: false,
      code: "CONFLICT",
      error: "Bu voronka manzili (slug) allaqachon band",
      fieldErrors: { slug: "Bu voronka manzili (slug) allaqachon band" },
    };
  }

  const paymentSettings = buildPaymentSettingsFromForm({
    codEnabled: parsed.data.codEnabled,
    atmosEnabled: parsed.data.atmosEnabled,
    prepayEnabled: parsed.data.prepayEnabled,
    prepayAmountSoum: parsed.data.prepayAmountSoum,
    onlineIncentivePercent: parsed.data.onlineIncentivePercent,
  });
  const desiredOffers = buildDesiredOffers(parsed.data.offers);

  const product = await upsertPilotProduct(createSupabaseProductStore(db), {
    workspaceId: options.workspaceId,
    existingProductId: null,
    name: parsed.data.productName,
    mxikCode: parsed.data.mxikCode ? parsed.data.mxikCode : null,
  });

  const defaultContent = funnelContentSchema.parse({
    shopName: String(ws.name),
    headline: parsed.data.productName,
    subheadline: "",
    images: [],
    videoUrl: null,
    countdown: { enabled: false, endsAt: null },
    stockBadge: { enabled: false },
    benefits: [],
    reviews: [],
    faq: [],
    ctaText: "Buyurtma berish",
    deliveryInfo: "",
    privacyUrl: "/maxfiylik",
  });

  const writePlan = buildFunnelWritePlan({
    existingFunnel: null,
    workspaceId: options.workspaceId,
    productId: product.id,
    slug: slugCheck.slug,
    status: "draft",
    priceTiyin: fromSoum(parsed.data.priceSoum).toString(),
    oldPriceTiyin:
      parsed.data.oldPriceSoum !== null
        ? fromSoum(parsed.data.oldPriceSoum).toString()
        : null,
    deliveryFeeTiyin: fromSoum(parsed.data.deliveryFeeSoum).toString(),
    paymentSettings,
    defaultContent,
  });

  if (writePlan.mode !== "insert") {
    throw new Error("Kutilmagan reja holati");
  }

  const { data: insertedFunnel, error: funnelErr } = await db
    .from("funnels")
    .insert({
      ...writePlan.payload,
      abandon_after_sec: parsed.data.abandonAfterSec,
    })
    .select("id, slug")
    .single();

  if (funnelErr || !insertedFunnel) {
    if (isUniqueViolation(funnelErr)) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu voronka manzili (slug) allaqachon band",
        fieldErrors: { slug: "Bu voronka manzili (slug) allaqachon band" },
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Voronka yaratishda xato: ${funnelErr?.message ?? "noma'lum"}`,
    };
  }

  const funnelId = String(insertedFunnel.id);
  const funnelSlug = String(insertedFunnel.slug);

  await applyFunnelOffersSync(createSupabaseOffersStore(db), {
    workspaceId: options.workspaceId,
    funnelId,
    plan: {
      toUpdate: [],
      toInsert: desiredOffers,
      toDelete: [],
      warnings: [],
    },
  });

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "funnel.created",
    entityType: "funnel",
    entityId: funnelId,
    workspaceId: options.workspaceId,
    before: null,
    after: {
      slug: funnelSlug,
      status: "draft",
      productId: product.id,
      priceTiyin: writePlan.payload.price_tiyin,
      oldPriceTiyin: writePlan.payload.old_price_tiyin,
      deliveryFeeTiyin: writePlan.payload.delivery_fee_tiyin,
      abandonAfterSec: parsed.data.abandonAfterSec,
      offersCount: desiredOffers.length,
    },
  });

  return { ok: true, funnelId, slug: funnelSlug, productId: product.id };
}

export async function updateFunnelSettings(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    funnelId: string;
    expectedUpdatedAt: string;
    input: FunnelSettingsInput;
    confirmOpenPriceChange?: boolean;
  },
): Promise<
  | {
      ok: true;
      funnelId: string;
      oldSlug: string;
      newSlug: string;
      updatedAt: string;
    }
  | MutationFailure
> {
  if (!options.expectedUpdatedAt.trim()) {
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  // 1. Pre-flight: Zod tekshiruvi (hech qanday DB yozishsiz)
  const parsed = funnelSettingsInputSchema.safeParse(options.input);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  // 2. Pre-flight: voronkani workspace_id bilan yuklash va egasini tekshirish
  const { data: rawFunnel, error: loadErr } = await db
    .from("funnels")
    .select(
      "id, workspace_id, product_id, slug, status, updated_at, price_tiyin, old_price_tiyin, delivery_fee_tiyin, abandon_after_sec",
    )
    .eq("id", options.funnelId)
    .eq("workspace_id", options.workspaceId)
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Voronkani o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!rawFunnel) {
    return { ok: false, code: "NOT_FOUND", error: "Voronka topilmadi" };
  }

  const existingFunnel: ExistingFunnelRef = {
    id: String(rawFunnel.id),
    workspace_id: String(rawFunnel.workspace_id),
    product_id: rawFunnel.product_id ? String(rawFunnel.product_id) : null,
  };
  const oldSlug = String(rawFunnel.slug);
  const funnelStatus = String(rawFunnel.status);
  const beforeSettingsSnapshot = {
    slug: oldSlug,
    priceTiyin: rawFunnel.price_tiyin !== undefined ? String(rawFunnel.price_tiyin) : null,
    oldPriceTiyin:
      rawFunnel.old_price_tiyin !== null && rawFunnel.old_price_tiyin !== undefined
        ? String(rawFunnel.old_price_tiyin)
        : null,
    deliveryFeeTiyin:
      rawFunnel.delivery_fee_tiyin !== undefined
        ? String(rawFunnel.delivery_fee_tiyin)
        : null,
    abandonAfterSec:
      rawFunnel.abandon_after_sec !== undefined
        ? Number(rawFunnel.abandon_after_sec)
        : null,
  };

  assertFunnelOwnership(existingFunnel, options.workspaceId, oldSlug);

  // 3. Pre-flight: faqat draft voronkada slug o'zgarishi mumkin (1-tuzatish)
  const nextSlug = parsed.data.slug.trim();
  const slugChanged = nextSlug !== oldSlug;
  if (slugChanged) {
    if (funnelStatus !== "draft") {
      return {
        ok: false,
        code: "DRAFT_ONLY",
        error: LOCKED_SLUG_MESSAGE,
        fieldErrors: { slug: LOCKED_SLUG_MESSAGE },
      };
    }

    const nextSlugCheck = validateSlug(nextSlug);
    if (!nextSlugCheck.ok) {
      return {
        ok: false,
        code: "VALIDATION",
        error: nextSlugCheck.error,
        fieldErrors: { slug: nextSlugCheck.error },
      };
    }

    const { data: collision, error: colErr } = await db
      .from("funnels")
      .select("id")
      .eq("slug", nextSlug)
      .neq("id", existingFunnel.id)
      .maybeSingle();
    if (colErr) {
      return {
        ok: false,
        code: "DB_ERROR",
        error: `Slug unikalligini tekshirishda xato: ${colErr.message}`,
      };
    }
    if (collision) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu voronka manzili (slug) allaqachon band",
        fieldErrors: { slug: "Bu voronka manzili (slug) allaqachon band" },
      };
    }
  }

  // 4. Pre-flight: Atmos tekshiruvi
  if (parsed.data.atmosEnabled) {
    const atmosOk = await isAtmosConnected(db, options.workspaceId);
    if (!atmosOk) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "Atmos integratsiyasi ulanmagan — avval Atmos'ni ulang",
        fieldErrors: { atmosEnabled: "Atmos ulanmagan" },
      };
    }
  }

  // 5. Pre-flight: planFunnelOffersSync va ochiq buyurtmalar narx ogohlantirishi (3-tuzatish)
  const offersStore = createSupabaseOffersStore(db);
  const desiredOffers = buildDesiredOffers(parsed.data.offers);
  let offersPlan;
  try {
    offersPlan = await planFunnelOffersSync(offersStore, {
      workspaceId: options.workspaceId,
      funnelId: existingFunnel.id,
      desiredOffers,
    });
  } catch (err) {
    return {
      ok: false,
      code: "VALIDATION",
      error: err instanceof Error ? err.message : "Paketlar tekshiruvida xato",
      fieldErrors: {
        offers: err instanceof Error ? err.message : "Paketlar xatosi",
      },
    };
  }

  if (offersPlan.warnings.length > 0 && !options.confirmOpenPriceChange) {
    return {
      ok: false,
      code: "CONFIRM_OPEN_ORDERS",
      error: offersPlan.warnings.join(" "),
      warnings: offersPlan.warnings,
    };
  }

  const paymentSettings = buildPaymentSettingsFromForm({
    codEnabled: parsed.data.codEnabled,
    atmosEnabled: parsed.data.atmosEnabled,
    prepayEnabled: parsed.data.prepayEnabled,
    prepayAmountSoum: parsed.data.prepayAmountSoum,
    onlineIncentivePercent: parsed.data.onlineIncentivePercent,
  });

  // buildFunnelWritePlan existingFunnel bilan content'ga tegmaydi
  const placeholderProductId =
    existingFunnel.product_id ?? "00000000-0000-0000-0000-000000000000";
  const writePlan = buildFunnelWritePlan({
    existingFunnel,
    workspaceId: options.workspaceId,
    productId: placeholderProductId,
    slug: nextSlug,
    status: funnelStatus,
    priceTiyin: fromSoum(parsed.data.priceSoum).toString(),
    oldPriceTiyin:
      parsed.data.oldPriceSoum !== null
        ? fromSoum(parsed.data.oldPriceSoum).toString()
        : null,
    deliveryFeeTiyin: fromSoum(parsed.data.deliveryFeeSoum).toString(),
    paymentSettings,
    defaultContent: {},
  });

  const { product_id: _ignoredProductId, ...funnelPatch } = writePlan.payload;
  void _ignoredProductId;

  // YOZISH 1: avval funnels shartli yangilanishi (raw updated_at bilan optimistic lock — 2-tuzatish)
  const nowIso = new Date().toISOString();
  const { data: updatedRows, error: funnelUpdErr } = await db
    .from("funnels")
    .update({
      ...funnelPatch,
      ...(existingFunnel.product_id ? { product_id: existingFunnel.product_id } : {}),
      abandon_after_sec: parsed.data.abandonAfterSec,
      updated_at: nowIso,
    })
    .eq("id", existingFunnel.id)
    .eq("workspace_id", options.workspaceId)
    .eq("updated_at", options.expectedUpdatedAt)
    .select("id, slug, updated_at");

  if (funnelUpdErr) {
    if (isUniqueViolation(funnelUpdErr)) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu voronka manzili (slug) allaqachon band",
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Voronkani saqlashda xato: ${funnelUpdErr.message}`,
    };
  }

  if (!updatedRows || updatedRows.length === 0) {
    // Hech narsa yozilmadi: product, offers va audit ga tegilmaydi
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  const savedUpdatedAt = String(updatedRows[0].updated_at);

  // YOZISH 2 va 3: mahsulot va paketlar (o'rtada xato bo'lsa audit logda partial: true)
  let failedStep: "product" | "offers" = "product";
  try {
    const product = await upsertPilotProduct(createSupabaseProductStore(db), {
      workspaceId: options.workspaceId,
      existingProductId: existingFunnel.product_id,
      name: parsed.data.productName,
      mxikCode: parsed.data.mxikCode ? parsed.data.mxikCode : null,
    });

    if (!existingFunnel.product_id) {
      const { error: linkErr } = await db
        .from("funnels")
        .update({ product_id: product.id })
        .eq("id", existingFunnel.id)
        .eq("workspace_id", options.workspaceId);
      if (linkErr) throw linkErr;
    }

    failedStep = "offers";
    await applyFunnelOffersSync(offersStore, {
      workspaceId: options.workspaceId,
      funnelId: existingFunnel.id,
      plan: offersPlan,
    });
  } catch (midErr) {
    const errMsg = midErr instanceof Error ? midErr.message : String(midErr);
    try {
      await writeAdminAuditLog(db, {
        actorEmail,
        action: "funnel.settings_updated",
        entityType: "funnel",
        entityId: existingFunnel.id,
        workspaceId: options.workspaceId,
        before: beforeSettingsSnapshot,
        after: {
          partial: true,
          failedStep,
          error: errMsg,
          oldSlug,
          newSlug: nextSlug,
        },
      });
    } catch {
      // Asosiy xatoni yashirmaslik uchun
    }
    return {
      ok: false,
      code: "PARTIAL_FAILURE",
      error: `Sozlamalar qisman saqlandi (${failedStep} bosqichida xato): ${errMsg}`,
    };
  }

  // YOZISH 4: muvaffaqiyatli audit log
  await writeAdminAuditLog(db, {
    actorEmail,
    action: "funnel.settings_updated",
    entityType: "funnel",
    entityId: existingFunnel.id,
    workspaceId: options.workspaceId,
    before: beforeSettingsSnapshot,
    after: {
      slug: nextSlug,
      slugChanged,
      priceTiyin: writePlan.payload.price_tiyin,
      oldPriceTiyin: writePlan.payload.old_price_tiyin,
      deliveryFeeTiyin: writePlan.payload.delivery_fee_tiyin,
      abandonAfterSec: parsed.data.abandonAfterSec,
      offersUpdated: offersPlan.toUpdate.length,
      offersInserted: offersPlan.toInsert.length,
      offersDeleted: offersPlan.toDelete.length,
    },
  });

  return {
    ok: true,
    funnelId: existingFunnel.id,
    oldSlug,
    newSlug: nextSlug,
    updatedAt: savedUpdatedAt,
  };
}

function assertAllAssetUrlsExternalOrRoot(content: FunnelContent): string | null {
  for (const img of content.images) {
    if (!isExternalOrRootUrl(img)) {
      return `Rasm URL manzili noto'g'ri: ${img}`;
    }
  }
  if (content.videoUrl && !isExternalOrRootUrl(content.videoUrl)) {
    return `Video URL manzili noto'g'ri: ${content.videoUrl}`;
  }
  for (const review of content.reviews) {
    if (review.image && !isExternalOrRootUrl(review.image)) {
      return `Sharh rasm URL manzili noto'g'ri: ${review.image}`;
    }
  }
  return null;
}

export async function updateFunnelContent(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    funnelId: string;
    expectedUpdatedAt: string;
    rawContent: unknown;
  },
): Promise<
  | { ok: true; funnelId: string; slug: string; updatedAt: string }
  | MutationFailure
> {
  if (!options.expectedUpdatedAt.trim()) {
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  const parsedInput = funnelContentInputSchema.safeParse(options.rawContent);
  if (!parsedInput.success) {
    const { message, fieldErrors } = formatZodErrors(parsedInput.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const parsedStrict = funnelContentSchema.safeParse(parsedInput.data);
  if (!parsedStrict.success) {
    const { message, fieldErrors } = formatZodErrors(parsedStrict.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  const content = parsedStrict.data;
  const assetErr = assertAllAssetUrlsExternalOrRoot(content);
  if (assetErr) {
    return { ok: false, code: "VALIDATION", error: assetErr };
  }

  if (content.countdown.enabled && content.countdown.endsAt) {
    const d = new Date(content.countdown.endsAt);
    if (Number.isNaN(d.getTime())) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "Taymer tugash vaqti noto'g'ri",
        fieldErrors: { "countdown.endsAt": "Taymer tugash vaqti noto'g'ri" },
      };
    }
  }

  const { data: existing, error: loadErr } = await db
    .from("funnels")
    .select("id, workspace_id, slug, content")
    .eq("id", options.funnelId)
    .eq("workspace_id", options.workspaceId)
    .maybeSingle();

  if (loadErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Voronka mazmunini o'qishda xato: ${loadErr.message}`,
    };
  }
  if (!existing) {
    return { ok: false, code: "NOT_FOUND", error: "Voronka topilmadi" };
  }

  const beforeContent = parseFunnelContent(
    existing.content,
    content.headline,
    content.shopName,
  );
  const changedFields = computeChangedContentFields(beforeContent, content);

  const nowIso = new Date().toISOString();
  const { data: updatedRows, error: updErr } = await db
    .from("funnels")
    .update({
      content,
      updated_at: nowIso,
    })
    .eq("id", options.funnelId)
    .eq("workspace_id", options.workspaceId)
    .eq("updated_at", options.expectedUpdatedAt)
    .select("id, slug, updated_at");

  if (updErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Mazmunni saqlashda xato: ${updErr.message}`,
    };
  }
  if (!updatedRows || updatedRows.length === 0) {
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  const savedSlug = String(updatedRows[0].slug);
  const savedUpdatedAt = String(updatedRows[0].updated_at);

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "funnel.content_updated",
    entityType: "funnel",
    entityId: options.funnelId,
    workspaceId: options.workspaceId,
    before: null,
    after: {
      slug: savedSlug,
      changedFields,
    },
  });

  return {
    ok: true,
    funnelId: options.funnelId,
    slug: savedSlug,
    updatedAt: savedUpdatedAt,
  };
}

export async function changeFunnelStatus(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    funnelId: string;
    expectedUpdatedAt: string;
    nextStatus: string;
  },
): Promise<
  | {
      ok: true;
      funnelId: string;
      slug: string;
      status: FunnelStatus;
      updatedAt: string;
      warnings: string[];
    }
  | MutationFailure
> {
  if (!FUNNEL_STATUSES.includes(options.nextStatus as FunnelStatus)) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Noto'g'ri voronka holati",
    };
  }
  const nextStatus = options.nextStatus as FunnelStatus;

  if (!options.expectedUpdatedAt.trim()) {
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  const { data: funnel, error: fErr } = await db
    .from("funnels")
    .select("id, workspace_id, slug, status, updated_at, price_tiyin, payment_settings, content")
    .eq("id", options.funnelId)
    .eq("workspace_id", options.workspaceId)
    .maybeSingle();

  if (fErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Voronka holatini o'qishda xato: ${fErr.message}`,
    };
  }
  if (!funnel) {
    return { ok: false, code: "NOT_FOUND", error: "Voronka topilmadi" };
  }

  const slug = String(funnel.slug);
  const fromStatus = String(funnel.status) as FunnelStatus;
  if (fromStatus === nextStatus) {
    return {
      ok: true,
      funnelId: String(funnel.id),
      slug,
      status: fromStatus,
      updatedAt: String(funnel.updated_at),
      warnings: [],
    };
  }

  const warnings: string[] = [];
  if (nextStatus === "active") {
    const [{ data: ws }, { data: offers }, atmosConnected] = await Promise.all([
      db
        .from("workspaces")
        .select("id, name, telegram_chat_id")
        .eq("id", options.workspaceId)
        .maybeSingle(),
      db
        .from("funnel_offers")
        .select("id, is_default")
        .eq("workspace_id", options.workspaceId)
        .eq("funnel_id", options.funnelId),
      isAtmosConnected(db, options.workspaceId),
    ]);

    const rawContentObj =
      funnel.content && typeof funnel.content === "object"
        ? (funnel.content as Record<string, unknown>)
        : {};
    const contentParsed = funnelContentSchema.safeParse({
      shopName: ws?.name ? String(ws.name) : "Sellera",
      ...rawContentObj,
    });
    if (!contentParsed.success) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "Voronka mazmuni to'liq emas — sarlavhani to'ldiring",
      };
    }
    const content = contentParsed.data;
    const paymentSettings = parsePaymentSettings(funnel.payment_settings);
    const readiness = checkFunnelActivationReadiness({
      content,
      priceTiyin: String(funnel.price_tiyin ?? "0"),
      offers: (offers ?? []).map((o) => ({ is_default: Boolean(o.is_default) })),
      paymentSettings,
      atmosConnected,
      telegramConnected: Boolean(ws?.telegram_chat_id),
    });

    if (!readiness.ok) {
      return {
        ok: false,
        code: "VALIDATION",
        error: readiness.errors.join("; "),
      };
    }
    warnings.push(...readiness.warnings);
  }

  const nowIso = new Date().toISOString();
  const { data: updatedRows, error: updErr } = await db
    .from("funnels")
    .update({
      status: nextStatus,
      updated_at: nowIso,
    })
    .eq("id", options.funnelId)
    .eq("workspace_id", options.workspaceId)
    .eq("updated_at", options.expectedUpdatedAt)
    .select("id, slug, status, updated_at");

  if (updErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Voronka holatini saqlashda xato: ${updErr.message}`,
    };
  }
  if (!updatedRows || updatedRows.length === 0) {
    return { ok: false, code: "CONFLICT", error: CONFLICT_MESSAGE };
  }

  const savedUpdatedAt = String(updatedRows[0].updated_at);
  await writeAdminAuditLog(db, {
    actorEmail,
    action: "funnel.status_changed",
    entityType: "funnel",
    entityId: options.funnelId,
    workspaceId: options.workspaceId,
    before: { status: fromStatus },
    after: { status: nextStatus, slug },
  });

  return {
    ok: true,
    funnelId: options.funnelId,
    slug,
    status: nextStatus,
    updatedAt: savedUpdatedAt,
    warnings,
  };
}

export async function regenerateTelegramCode(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
): Promise<
  | { ok: true; slug: string; connectCode: string; updatedAt: string }
  | MutationFailure
> {
  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, slug, telegram_connect_code")
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${wsErr.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }

  const nextCode = generateTelegramConnectCode();
  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await db
    .from("workspaces")
    .update({
      telegram_connect_code: nextCode,
      updated_at: nowIso,
    })
    .eq("id", workspaceId)
    .select("slug, updated_at")
    .single();

  if (updErr || !updated) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Telegram kodini yangilashda xato: ${updErr?.message ?? "noma'lum"}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "telegram.code_regenerated",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: { hadCode: Boolean(ws.telegram_connect_code) },
    after: { codeRegenerated: true },
  });

  return {
    ok: true,
    slug: String(updated.slug),
    connectCode: nextCode,
    updatedAt: String(updated.updated_at),
  };
}

export async function disconnectTelegramGroup(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
): Promise<
  | { ok: true; slug: string; connectCode: string; updatedAt: string }
  | MutationFailure
> {
  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, slug, telegram_chat_id")
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${wsErr.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }

  const nextCode = generateTelegramConnectCode();
  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await db
    .from("workspaces")
    .update({
      telegram_chat_id: null,
      telegram_connect_code: nextCode,
      updated_at: nowIso,
    })
    .eq("id", workspaceId)
    .select("slug, updated_at")
    .single();

  if (updErr || !updated) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Telegram guruhini uzishda xato: ${updErr?.message ?? "noma'lum"}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "telegram.disconnected",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: { connected: ws.telegram_chat_id !== null },
    after: { connected: false, codeRegenerated: true },
  });

  return {
    ok: true,
    slug: String(updated.slug),
    connectCode: nextCode,
    updatedAt: String(updated.updated_at),
  };
}

export async function enqueueTelegramTestMessage(
  db: SupabaseClient,
  actorEmail: string,
  workspaceId: string,
  nowMs = Date.now(),
): Promise<{ ok: true; dedupeKey: string } | MutationFailure> {
  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, telegram_chat_id")
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Do'konni o'qishda xato: ${wsErr.message}`,
    };
  }
  if (!ws) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }
  if (ws.telegram_chat_id === null || ws.telegram_chat_id === undefined) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Avval Telegram guruhni ulang",
    };
  }

  const minuteBucket = Math.floor(nowMs / 60_000);
  const dedupeKey = `tg:test:${workspaceId}:${minuteBucket}`;

  const { error: outboxErr } = await db
    .from("outbox")
    .upsert(
      {
        workspace_id: workspaceId,
        topic: "telegram.send",
        order_id: null,
        payload: { kind: "test" },
        dedupe_key: dedupeKey,
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    );

  if (outboxErr) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: `Test xabarini navbatga qo'yishda xato: ${outboxErr.message}`,
    };
  }

  await writeAdminAuditLog(db, {
    actorEmail,
    action: "telegram.test_enqueued",
    entityType: "workspace",
    entityId: workspaceId,
    workspaceId,
    before: null,
    after: { dedupeKey },
  });

  return { ok: true, dedupeKey };
}

function redactSecretFromError(message: string, secret: string): string {
  const trimmed = secret.trim();
  const masked =
    trimmed.length > 0 ? message.split(trimmed).join("[REDACTED]") : message;
  return sanitizeAdminError(masked) ?? "Meta sozlamalarini saqlashda xato";
}

export async function saveSellerMetaIntegration(
  db: SupabaseClient,
  actorEmail: string,
  options: {
    workspaceId: string;
    input: MetaConnectFormInput;
    supabaseUrl?: string;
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

  const [{ data: ws, error: wsErr }, { data: funnels, error: fErr }, { data: existingInt, error: intErr }] =
    await Promise.all([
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
    return {
      ok: false,
      code: "VALIDATION",
      error: redactSecretFromError(rawMsg, parsed.data.capiToken),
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

export type AdminFulfillmentActionType = "ship" | "deliver" | "return";

const adminFulfillmentInputSchema = z.object({
  workspaceId: z.string().uuid(),
  orderId: z.string().uuid(),
  action: z.enum(["ship", "deliver", "return"]),
});

export async function applyAdminFulfillmentAction(
  db: SupabaseClient,
  input: {
    workspaceId: string;
    orderId: string;
    action: AdminFulfillmentActionType;
    adminEmail: string;
  },
): Promise<
  | {
      ok: true;
      changed: boolean;
      fromStatus: string | null;
      toStatus: string | null;
      paymentStatus: string | null;
    }
  | MutationFailure
> {
  const parsed = adminFulfillmentInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Buyurtma yoki amal parametrlari noto'g'ri",
    };
  }

  const { workspaceId, orderId, action } = parsed.data;
  const { data, error } = await db.rpc("apply_fulfillment_action", {
    p_workspace_id: workspaceId,
    p_order_id: orderId,
    p_action: action,
    p_actor: `admin:${input.adminEmail}`,
    p_actor_tg_id: null,
    p_update_id: null,
  });

  if (error) {
    if (error.message.includes("PAYMENT_IN_PROGRESS")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Onlayn to'lov jarayonida — avval to'lov yakunlanishini kuting",
      };
    }
    if (error.message.includes("PRICE_MISMATCH")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Buyurtma summasi mos emas — bazani tekshiring (PRICE_MISMATCH)",
      };
    }
    if (error.message.includes("ORDER_NOT_FOUND")) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Buyurtma topilmadi",
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: sanitizeAdminError(error.message) ?? "Noma'lum xato",
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const changed = Boolean(row?.changed);
  const fromStatus = row?.from_status ? String(row.from_status) : null;
  const toStatus = row?.to_status ? String(row.to_status) : null;
  const paymentStatus = row?.payment_status ? String(row.payment_status) : null;

  if (changed) {
    await writeAdminAuditLog(db, {
      actorEmail: input.adminEmail,
      action: `order.fulfillment.${action}`,
      entityType: "order",
      entityId: orderId,
      workspaceId,
      before: { fulfillment_status: fromStatus },
      after: {
        fulfillment_status: toStatus,
        payment_status: paymentStatus,
      },
    });
  }

  return {
    ok: true,
    changed,
    fromStatus,
    toStatus,
    paymentStatus,
  };
}

const orderAddressInputSchema = z.object({
  workspaceId: z.string().uuid(),
  orderId: z.string().uuid(),
  region: z.string().trim().min(1, "Viloyatni tanlang").max(120),
  district: z.string().trim().min(1, "Tumanni tanlang").max(120),
  address: z
    .string()
    .trim()
    .max(500, "Ko'cha/uy 500 belgidan oshmasin")
    .optional()
    .nullable(),
  comment: z
    .string()
    .trim()
    .max(500, "Izoh 500 belgidan oshmasin")
    .optional()
    .nullable(),
});

export async function updateOrderAddress(
  db: SupabaseClient,
  input: {
    workspaceId: string;
    orderId: string;
    region: string;
    district: string;
    address?: string | null;
    comment?: string | null;
    expectedUpdatedAt: string;
    adminEmail: string;
  },
): Promise<
  | {
      ok: true;
      changed: boolean;
      fields: OrderAddressField[];
      updatedAt: string;
    }
  | MutationFailure
> {
  if (
    typeof input.expectedUpdatedAt !== "string" ||
    !input.expectedUpdatedAt.trim()
  ) {
    return {
      ok: false,
      code: "CONFLICT",
      error: "Buyurtma o'zgargan, sahifani yangilang",
    };
  }
  const rawExpectedUpdatedAt = input.expectedUpdatedAt;

  const parsed = orderAddressInputSchema.safeParse({
    workspaceId: input.workspaceId,
    orderId: input.orderId,
    region: input.region,
    district: input.district,
    address: input.address,
    comment: input.comment,
  });
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return { ok: false, code: "VALIDATION", error: message, fieldErrors };
  }

  if (!isValidRegionDistrict(parsed.data.region, parsed.data.district)) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "Viloyat yoki tuman ro'yxatga mos emas",
      fieldErrors: { district: "Viloyat yoki tuman ro'yxatga mos emas" },
    };
  }

  const normalizedAddress = parsed.data.address
    ? parsed.data.address
    : null;
  const normalizedComment = parsed.data.comment
    ? parsed.data.comment
    : null;

  const { data, error } = await db.rpc("update_order_address", {
    p_workspace_id: parsed.data.workspaceId,
    p_order_id: parsed.data.orderId,
    p_region: parsed.data.region,
    p_district: parsed.data.district,
    p_address: normalizedAddress,
    p_comment: normalizedComment,
    p_expected_updated_at: rawExpectedUpdatedAt,
    p_actor: `admin:${input.adminEmail}`,
  });

  if (error) {
    if (error.message.includes("STALE_ORDER")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Buyurtma o'zgargan, sahifani yangilang",
      };
    }
    if (error.message.includes("ORDER_NOT_FOUND")) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Buyurtma topilmadi",
      };
    }
    if (error.message.includes("CUSTOMER_ERASED")) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "O'chirilgan mijoz buyurtmasini tahrirlab bo'lmaydi",
      };
    }
    if (error.message.includes("INVALID_TRANSITION")) {
      return {
        ok: false,
        code: "CONFLICT",
        error: "Bu holatdagi buyurtma manzilini tahrirlab bo'lmaydi",
      };
    }
    if (error.message.includes("INVALID_ADDRESS")) {
      return {
        ok: false,
        code: "VALIDATION",
        error: "Manzil ma'lumotlari noto'g'ri",
      };
    }
    return {
      ok: false,
      code: "DB_ERROR",
      error: sanitizeAdminError(error.message) ?? "Noma'lum xato",
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const changed = Boolean(row?.changed);
  const fields =
    extractAllowedAddressFields({ fields: row?.changed_fields }) ?? [];
  const updatedAt = row?.updated_at
    ? String(row.updated_at)
    : rawExpectedUpdatedAt;

  if (changed) {
    await writeAdminAuditLog(db, {
      actorEmail: input.adminEmail,
      action: "order.address.update",
      entityType: "order",
      entityId: parsed.data.orderId,
      workspaceId: parsed.data.workspaceId,
      before: null,
      after: { fields },
    });
  }

  return {
    ok: true,
    changed,
    fields,
    updatedAt,
  };
}
