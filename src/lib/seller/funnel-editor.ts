import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomInt } from "node:crypto";
import { z } from "zod";
import {
  tashkentLocalInputToUtcIso,
  type FunnelSettingsInput,
} from "@/lib/admin/validation";
import {
  buildPublicStorageUrl,
  FUNNEL_MEDIA_BUCKET,
  funnelContentInputSchema,
} from "@/lib/funnel/content-assets";
import { getFunnelForEdit, type FunnelEditData } from "@/lib/funnel/edit-queries";
import {
  changeFunnelStatus,
  createFunnelWithProduct,
  updateFunnelContent,
  updateFunnelSettings,
} from "@/lib/funnel/mutations";
import {
  EMPTY_SELLER_INFO,
  isSellerInfoComplete,
  readSellerInfo,
  sellerInfoSchema,
  type SellerInfo,
} from "@/lib/funnel/schema";
import {
  formatZodErrors,
  type MutationFailure,
} from "@/lib/integrations/mutation-types";
import { slugifyName, withSlugSuffix } from "@/lib/signup/slug";
import { editorErrorText } from "./editor-fields";
import { tSeller } from "./i18n";

/** Sotuvchi formasi. `workspaceId` va tekshirilgan sharh belgisi bu yerda ATAYLAB yo'q. */
export const sellerFunnelFormSchema = z.object({
  funnelId: z.string().uuid(),
  expectedUpdatedAt: z.string().min(1),
  confirmOpenPriceChange: z.boolean().optional().default(false),
  productName: z.string().trim().min(2).max(120),
  mxikCode: z.string().trim().max(25).default(""),
  slug: z.string().trim().max(50),
  deliveryFeeSoum: z.number().int().min(0),
  oldPriceSoum: z.number().int().positive().nullable(),
  offers: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(60),
        quantity: z.number().int().min(1).max(100),
        priceSoum: z.number().int().positive(),
        badge: z.string().trim().max(40).default(""),
        isDefault: z.boolean(),
      }),
    )
    .min(1)
    .max(10),
  payment: z.object({
    cod: z.boolean(),
    atmos: z.boolean(),
    prepay: z.boolean(),
    prepayAmountSoum: z.number().int().min(0),
    onlineIncentivePercent: z.number().int().min(0).max(50),
  }),
  headline: z.string().trim().min(1).max(200),
  subheadline: z.string().trim().max(500),
  ctaText: z.string().trim().min(1).max(40),
  deliveryInfo: z.string().trim().max(300),
  images: z.array(z.string().trim().max(1000)).max(12),
  videoUrl: z.string().trim().max(1000),
  countdownEnabled: z.boolean(),
  countdownEndsAtLocal: z.string().max(30),
  stockBadgeEnabled: z.boolean(),
  benefits: z
    .array(z.object({ title: z.string().max(120), text: z.string().max(400) }))
    .max(12),
  reviews: z
    .array(
      z.object({
        name: z.string().max(80),
        text: z.string().max(1000),
        rating: z.number().int().min(1).max(5).nullable(),
      }),
    )
    .max(20),
  faq: z.array(z.object({ q: z.string().max(300), a: z.string().max(1000) })).max(20),
  seller: z.object({
    legalName: z.string(),
    phone: z.string(),
    address: z.string(),
    email: z.string(),
    returnPolicy: z.string(),
  }),
});

export type SellerFunnelForm = z.input<typeof sellerFunnelFormSchema>;

export type SellerFunnelNeed = "image" | "seller" | "other";

const SECTION_BY_FIELD: Record<
  string,
  "product" | "offers" | "images" | "texts" | "benefits" | "reviews" | "faq" | "sellerInfo"
> = {
  productName: "product",
  slug: "product",
  deliveryFeeSoum: "product",
  oldPriceSoum: "offers",
  offers: "offers",
  images: "images",
  headline: "texts",
  subheadline: "texts",
  ctaText: "texts",
  deliveryInfo: "texts",
  benefits: "benefits",
  reviews: "reviews",
  faq: "faq",
  seller: "sellerInfo",
};

/** Yoqishdan oldin nima yetishmaydi. Rekvizitlar faqat sotuvchi tomonda majburiy. */
export function getFunnelNeeds(funnel: FunnelEditData): SellerFunnelNeed[] {
  const needs: SellerFunnelNeed[] = [];
  if (funnel.content.images.length === 0) needs.push("image");
  if (!isSellerInfoComplete(funnel.content.seller)) needs.push("seller");
  if (needs.length === 0 && !funnel.activationReadiness.ok) needs.push("other");
  return needs;
}

const OWN_IMAGE_PATH = /^[a-z0-9-]+\/[a-f0-9]+\.(jpg|jpeg|png|webp)$/;

/** Shu do'konning rasm papkasi. Boshqa manzildagi rasm qabul qilinmaydi. */
export function sellerMediaPrefix(workspaceSlug: string): string | null {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  return supabaseUrl
    ? buildPublicStorageUrl(supabaseUrl, FUNNEL_MEDIA_BUCKET, `${workspaceSlug}/`)
    : null;
}

const NOT_FOUND: MutationFailure = {
  ok: false,
  code: "NOT_FOUND",
  error: "Sahifa topilmadi",
};

function invalid(error: string, fieldErrors?: Record<string, string>): MutationFailure {
  return { ok: false, code: "VALIDATION", error, ...(fieldErrors ? { fieldErrors } : {}) };
}

async function loadById(
  db: SupabaseClient,
  workspaceId: string,
  funnelId: string,
): Promise<FunnelEditData | null> {
  const { data, error } = await db
    .from("funnels")
    .select("slug")
    .eq("id", funnelId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return getFunnelForEdit(String(data.slug), { workspaceId, db });
}

const newFunnelSchema = z.object({
  productName: z.string().trim().min(2).max(120),
  priceSoum: z.number().int().positive(),
  deliveryFeeSoum: z.number().int().min(0),
});

/** Oxirgi to'liq rekvizitlar; birinchi sahifada ro'yxatdan o'tgan telefon va email. */
async function suggestSellerInfo(
  db: SupabaseClient,
  actor: { email: string; workspaceId: string },
): Promise<SellerInfo> {
  const [pages, shop] = await Promise.all([
    db
      .from("funnels")
      .select("content")
      .eq("workspace_id", actor.workspaceId)
      .order("created_at", { ascending: false })
      .limit(20),
    db.from("workspaces").select("owner_phone").eq("id", actor.workspaceId).maybeSingle(),
  ]);
  const known = (pages.data ?? [])
    .map((page) => readSellerInfo(page.content))
    .find(isSellerInfoComplete);
  if (known) return known;
  const start = sellerInfoSchema.safeParse({
    phone: shop.data?.owner_phone ? String(shop.data.owner_phone) : "",
    email: actor.email,
  });
  return start.success ? start.data : EMPTY_SELLER_INFO;
}

export async function createSellerFunnel(
  db: SupabaseClient,
  actor: { email: string; workspaceId: string },
  rawInput: unknown,
): Promise<{ ok: true; slug: string } | MutationFailure> {
  const parsed = newFunnelSchema.safeParse(rawInput);
  if (!parsed.success) return invalid("Mahsulot nomi va narxini to'g'ri yozing");
  const { productName, priceSoum, deliveryFeeSoum } = parsed.data;

  const sellerInfo = await suggestSellerInfo(db, actor);
  const baseSlug = slugifyName(productName, "mahsulot");
  let slug = baseSlug;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const result = await createFunnelWithProduct(db, actor.email, {
      workspaceId: actor.workspaceId,
      sellerInfo,
      input: {
        productName,
        mxikCode: "",
        slug,
        priceSoum,
        oldPriceSoum: null,
        deliveryFeeSoum,
        abandonAfterSec: 180,
        codEnabled: true,
        atmosEnabled: false,
        prepayEnabled: false,
        prepayAmountSoum: 0,
        onlineIncentivePercent: 0,
        offers: [
          {
            title: tSeller("seller.editor.offers.unit", { count: 1 }),
            quantity: 1,
            priceSoum,
            badge: "",
            isDefault: true,
          },
        ],
      },
    });
    if (result.ok) return { ok: true, slug: result.slug };
    if (result.code !== "CONFLICT") return result;
    slug = withSlugSuffix(baseSlug, () => randomInt(1_000_000));
  }
  return { ok: false, code: "CONFLICT", error: "Boshqa nom bilan urinib ko'ring" };
}

export async function saveSellerFunnel(
  db: SupabaseClient,
  actor: { email: string; workspaceId: string; workspaceSlug: string },
  rawInput: unknown,
): Promise<
  | { ok: true; oldSlug: string; slug: string; updatedAt: string; needs: SellerFunnelNeed[] }
  | MutationFailure
> {
  const parsed = sellerFunnelFormSchema.safeParse(rawInput, { error: editorErrorText });
  if (!parsed.success) {
    const { fieldErrors } = formatZodErrors(parsed.error.issues);
    const section = SECTION_BY_FIELD[String(parsed.error.issues[0]?.path[0])] ?? "extra";
    return invalid(
      `"${tSeller(`seller.editor.${section}.title`)}" bo'limida xato yoki bo'sh maydon bor`,
      fieldErrors,
    );
  }
  const form = parsed.data;
  const current = await loadById(db, actor.workspaceId, form.funnelId);
  if (!current) return NOT_FOUND;

  const mediaPrefix = sellerMediaPrefix(actor.workspaceSlug);
  const knownImages = new Set(current.content.images);
  const isOwnImage = (url: string) =>
    knownImages.has(url) ||
    Boolean(
      mediaPrefix &&
        url.startsWith(mediaPrefix) &&
        OWN_IMAGE_PATH.test(url.slice(mediaPrefix.length)),
    );
  if (!form.images.every(isOwnImage)) {
    return invalid(tSeller("seller.editor.errors.image"));
  }
  if (form.videoUrl && !/^https:\/\//.test(form.videoUrl) && form.videoUrl !== current.content.videoUrl) {
    return invalid("Video havolasi https:// bilan boshlansin", { videoUrl: "https:// kerak" });
  }

  let endsAt: string | null = null;
  if (form.countdownEnabled) {
    try {
      endsAt = tashkentLocalInputToUtcIso(form.countdownEndsAtLocal);
    } catch {
      return invalid("Taymer tugash vaqtini tanlang", {
        countdownEndsAtLocal: "Vaqtni tanlang",
      });
    }
  }

  const sellerInfo = sellerInfoSchema.safeParse({
    ...form.seller,
    email: form.seller.email.trim(),
  });
  if (!sellerInfo.success) {
    const issue = sellerInfo.error.issues[0];
    return invalid(issue.message, { [`seller.${String(issue.path[0])}`]: issue.message });
  }

  // "Tasdiqlangan xaridor" belgisini faqat asoschi qo'yadi: eskisi matni o'zgarmagan bo'lsa qoladi
  const reviews = form.reviews.map((review) => {
    const before = current.content.reviews.find(
      (r) => r.name === review.name.trim() && r.text === review.text.trim(),
    );
    return { ...review, image: before?.image ?? null, verified: before?.verified ?? false };
  });

  const rawContent = {
    shopName: current.content.shopName,
    headline: form.headline,
    subheadline: form.subheadline,
    images: form.images,
    videoUrl: form.videoUrl || null,
    countdown: { enabled: form.countdownEnabled, endsAt },
    stockBadge: { enabled: form.stockBadgeEnabled },
    benefits: form.benefits,
    reviews,
    faq: form.faq,
    ctaText: form.ctaText,
    deliveryInfo: form.deliveryInfo,
    privacyUrl: current.content.privacyUrl,
    seller: sellerInfo.data,
  };
  // Mazmun xatosi narx saqlangandan KEYIN chiqmasin: avval ikkalasi ham tekshiriladi
  const contentCheck = funnelContentInputSchema.safeParse(rawContent, { error: editorErrorText });
  if (!contentCheck.success) {
    const { fieldErrors } = formatZodErrors(contentCheck.error.issues);
    return invalid("Afzallik, sharh va savollarda bo'sh maydon qolmasin", fieldErrors);
  }

  // Sahifa tepasidagi narx alohida so'ralmaydi: eng kichik paket narxi (ikki narx bir-biriga zid bo'lmasin)
  const cheapestPack = form.offers.reduce((a, b) => (b.quantity < a.quantity ? b : a));
  const settings: FunnelSettingsInput = {
    productName: form.productName,
    mxikCode: form.mxikCode,
    slug: current.status === "draft" ? form.slug : current.slug,
    priceSoum: cheapestPack.priceSoum,
    oldPriceSoum: form.oldPriceSoum,
    deliveryFeeSoum: form.deliveryFeeSoum,
    abandonAfterSec: current.abandonAfterSec,
    // Atmos ulanmagan do'konda onlayn to'lov maydonlari ko'rinmaydi va o'zgarmaydi
    codEnabled: current.atmosConnected ? form.payment.cod : true,
    atmosEnabled: current.atmosConnected ? form.payment.atmos : false,
    prepayEnabled: current.atmosConnected ? form.payment.prepay : current.prepayEnabled,
    prepayAmountSoum: current.atmosConnected
      ? form.payment.prepayAmountSoum
      : current.prepayAmountSoum,
    onlineIncentivePercent: current.atmosConnected
      ? form.payment.onlineIncentivePercent
      : current.onlineIncentivePercent,
    offers: form.offers,
  };

  const saved = await updateFunnelSettings(db, actor.email, {
    workspaceId: actor.workspaceId,
    funnelId: form.funnelId,
    expectedUpdatedAt: form.expectedUpdatedAt,
    input: settings,
    confirmOpenPriceChange: form.confirmOpenPriceChange,
  });
  if (!saved.ok) return saved;

  const content = await updateFunnelContent(db, actor.email, {
    workspaceId: actor.workspaceId,
    funnelId: form.funnelId,
    expectedUpdatedAt: saved.updatedAt,
    rawContent,
  });
  if (!content.ok) return content;

  const fresh = await loadById(db, actor.workspaceId, form.funnelId);
  return {
    ok: true,
    oldSlug: saved.oldSlug,
    slug: saved.newSlug,
    updatedAt: content.updatedAt,
    needs: fresh ? getFunnelNeeds(fresh) : [],
  };
}

export async function setSellerFunnelActive(
  db: SupabaseClient,
  actor: { email: string; workspaceId: string; workspaceSlug: string },
  rawInput: unknown,
): Promise<
  { ok: true; slug: string; status: "active" | "paused"; updatedAt: string } | MutationFailure
> {
  const parsed = z
    .object({
      funnelId: z.string().uuid(),
      expectedUpdatedAt: z.string().min(1),
      active: z.boolean(),
    })
    .safeParse(rawInput);
  if (!parsed.success) return invalid("Noto'g'ri so'rov");
  const { funnelId, expectedUpdatedAt, active } = parsed.data;

  if (active) {
    const current = await loadById(db, actor.workspaceId, funnelId);
    if (!current) return NOT_FOUND;
    const needs = getFunnelNeeds(current);
    if (needs.length > 0) {
      return invalid(needs.map((need) => tSeller(`seller.editor.need.${need}`)).join(". "));
    }
  }

  const status = active ? ("active" as const) : ("paused" as const);
  const result = await changeFunnelStatus(db, actor.email, {
    workspaceId: actor.workspaceId,
    funnelId,
    expectedUpdatedAt,
    nextStatus: status,
  });
  if (!result.ok) return result;

  if (active) {
    // Asoschi yangi sahifadan xabardor bo'lsin (har sahifa uchun bir marta). Xatosi yoqishni buzmaydi.
    const { error } = await db.from("outbox").upsert(
      {
        workspace_id: actor.workspaceId,
        topic: "telegram.send",
        payload: {
          kind: "ops_alert",
          alert: "seller_page_live",
          shop_slug: actor.workspaceSlug,
          funnel_slug: result.slug,
        },
        dedupe_key: `ops:page:${funnelId}`,
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    );
    if (error) console.error("[seller:page-live] outbox xatosi:", error.code);
  }
  return { ok: true, slug: result.slug, status, updatedAt: result.updatedAt };
}

export interface SellerStartSteps {
  product: boolean;
  seller: boolean;
  activate: boolean;
  /** Kamida bitta buyurtma tushgan (o'zi sinab ko'rgani ham hisob). */
  order: boolean;
  telegram: boolean;
  /** Ro'yxatdagi bosqichlar shu sahifani ochadi. */
  funnelSlug: string | null;
  /** Yoqilgan sahifa: sinov buyurtmasi shu yerda beriladi. */
  activeSlug: string | null;
}

/** Yangi do'kon uchun qadamlar. Sahifa yoqilib, birinchi buyurtma tushgach null: ro'yxat ko'rinmaydi. */
export async function getSellerStartSteps(
  db: SupabaseClient,
  workspaceId: string,
  telegramConnected: boolean,
): Promise<SellerStartSteps | null> {
  const [pages, orders] = await Promise.all([
    db
      .from("funnels")
      .select("slug, status, content")
      .eq("workspace_id", workspaceId)
      .neq("status", "archived")
      .order("created_at", { ascending: true }),
    db.from("orders").select("id").eq("workspace_id", workspaceId).limit(1),
  ]);
  if (pages.error) throw new Error(pages.error.message);
  if (orders.error) throw new Error(orders.error.message);
  const funnels = pages.data ?? [];
  const active = funnels.find((f) => f.status === "active");
  const steps: SellerStartSteps = {
    product: funnels.length > 0,
    seller: funnels.some((f) => isSellerInfoComplete(readSellerInfo(f.content))),
    activate: Boolean(active),
    order: (orders.data ?? []).length > 0,
    telegram: telegramConnected,
    funnelSlug: funnels[0] ? String(funnels[0].slug) : null,
    activeSlug: active ? String(active.slug) : null,
  };
  // Ishlab turgan do'konni bezovta qilmaymiz
  return steps.activate && steps.order ? null : steps;
}
