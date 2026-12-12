/**
 * Pilot sotuvchi uchun workspace + mahsulot + voronka + 3 ta paket yaratadi.
 *
 * Ishlatish:
 *   npm run seed:pilot -- --shop "TechMarket" --shop-slug techmarket \
 *     --product "Ultra Watch 9" --slug watch --price 199000 --old-price 350000 \
 *     --offer2 349000 --offer3 398000 --pixel 1234567890
 *
 * Narxlar so'mda beriladi, bazaga tiyinda yoziladi.
 * Takroriy ishga tushirish xavfsiz: workspace slug va voronka slug bo'yicha mavjudini yangilaydi.
 */
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createClient } from "@supabase/supabase-js";
import {
  applyFunnelOffersSync,
  assertFunnelOwnership,
  buildFunnelWritePlan,
  parseMetaCurrencyEnv,
  planFunnelOffersSync,
  syncAtmosIntegration,
  syncMetaCapiIntegration,
  upsertPilotProduct,
  type DesiredFunnelOffer,
  type ExistingFunnelRef,
  type FunnelOffersSyncPlan,
  type FunnelOffersSyncStore,
} from "../src/lib/funnel/seed-helpers";
import {
  createSupabaseAtmosStore,
  createSupabaseMetaCapiStore,
} from "../src/lib/funnel/supabase-integration-store";
import { fromSoum } from "../src/lib/money";

const { values } = parseArgs({
  options: {
    shop: { type: "string" },
    "shop-slug": { type: "string" },
    product: { type: "string" },
    slug: { type: "string" },
    price: { type: "string" },
    "old-price": { type: "string" },
    offer2: { type: "string" },
    offer3: { type: "string" },
    delivery: { type: "string", default: "0" },
    prepay: { type: "string", default: "50000" },
    discount: { type: "string", default: "10" },
    pixel: { type: "string" },
    mxik: { type: "string" },
    activate: { type: "boolean", default: true },
    prod: { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});

function required(name: keyof typeof values): string {
  const value = values[name];
  if (typeof value !== "string" || !value.trim()) {
    console.error(`--${name} majburiy`);
    process.exit(1);
  }
  return value.trim();
}

const shopName = required("shop");
const shopSlug = required("shop-slug");
const productName = required("product");
const funnelSlug = required("slug");
const price = fromSoum(required("price"));
const oldPrice = values["old-price"] ? fromSoum(values["old-price"]) : null;
const offer2 = values.offer2 ? fromSoum(values.offer2) : null;
const offer3 = values.offer3 ? fromSoum(values.offer3) : null;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY muhit o'zgaruvchilari kerak");
  process.exit(1);
}
const supabaseUrl = url;
const db = createClient(supabaseUrl, key, { auth: { persistSession: false } });

function isProductionTarget(rawUrl: string, prodFlag: boolean): boolean {
  if (prodFlag || process.env.npm_lifecycle_event === "onboard:seller") {
    return true;
  }
  try {
    const { hostname } = new URL(rawUrl);
    return hostname !== "localhost" && hostname !== "127.0.0.1";
  } catch {
    return true;
  }
}

async function confirmProductionIfNeeded(): Promise<void> {
  if (!isProductionTarget(supabaseUrl, Boolean(values.prod)) || values.yes) {
    return;
  }
  console.log("⚠️  DIQQAT: Masofaviy / production bazasiga sotuvchi ulanmoqda!");
  console.log(`   Workspace: ${shopName} (${shopSlug})`);
  console.log(`   Voronka:   ${funnelSlug}`);
  console.log(`   Supabase:  ${supabaseUrl}`);
  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question('Davom etish uchun "ha" deb yozing: ');
    if (answer.trim().toLowerCase() !== "ha") {
      console.log("Bekor qilindi.");
      process.exit(1);
    }
  } finally {
    rl.close();
  }
}

async function main() {
  // Muhitdagi Meta valyuta/kurs xatosini tasdiq va DB yozishlardan oldin tekshiramiz
  if (
    process.env.META_CAPI_TOKEN?.trim() ||
    process.env.META_CURRENCY?.trim() ||
    process.env.META_USD_RATE_UZS?.trim()
  ) {
    parseMetaCurrencyEnv(process.env);
  }

  const desiredOffers: DesiredFunnelOffer[] = [
    {
      title: "1 dona",
      quantity: 1,
      price_tiyin: price.toString(),
      badge: null,
      is_default: !offer3,
      sort: 0,
    },
    ...(offer2
      ? [
          {
            title: "2 dona",
            quantity: 2,
            price_tiyin: offer2.toString(),
            badge: null,
            is_default: false,
            sort: 1,
          },
        ]
      : []),
    ...(offer3
      ? [
          {
            title: "2 + 1 sovg'a",
            quantity: 3,
            price_tiyin: offer3.toString(),
            badge: "Eng mashhur",
            is_default: true,
            sort: 2,
          },
        ]
      : []),
  ];

  const offersStore: FunnelOffersSyncStore = {
    async listOffers(workspaceId, funnelId) {
      const { data, error } = await db
        .from("funnel_offers")
        .select("id, title, quantity, price_tiyin, badge, is_default, sort")
        .eq("workspace_id", workspaceId)
        .eq("funnel_id", funnelId);
      if (error) throw error;
      return (data ?? []).map((row) => ({
        id: String(row.id),
        title: String(row.title),
        quantity: Number(row.quantity),
        price_tiyin: String(row.price_tiyin),
        badge: row.badge ? String(row.badge) : null,
        is_default: Boolean(row.is_default),
        sort: Number(row.sort),
      }));
    },
    async countOrdersForOffer(workspaceId, offerId) {
      const { count, error } = await db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("offer_id", offerId);
      if (error) throw error;
      return count ?? 0;
    },
    async countOpenOrdersForOffer(workspaceId, offerId) {
      const { count, error } = await db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("offer_id", offerId)
        .eq("payment_status", "unpaid")
        .neq("stage", "abandoned")
        .neq("fulfillment_status", "cancelled");
      if (error) throw error;
      return count ?? 0;
    },
    async updateOffer(workspaceId, offerId, patch) {
      const { error } = await db
        .from("funnel_offers")
        .update(patch)
        .eq("id", offerId)
        .eq("workspace_id", workspaceId);
      if (error) throw error;
    },
    async insertOffer(workspaceId, funnelId, offer) {
      const { error } = await db.from("funnel_offers").insert({
        ...offer,
        workspace_id: workspaceId,
        funnel_id: funnelId,
      });
      if (error) throw error;
    },
    async deleteOffer(workspaceId, offerId) {
      const { error } = await db
        .from("funnel_offers")
        .delete()
        .eq("id", offerId)
        .eq("workspace_id", workspaceId);
      if (error) throw error;
    },
  };

  // 1. Pre-flight: workspace, voronka egasi va paketlar sinxronizatsiya rejasi (hech narsa yozishdan oldin)
  const envMetaPixelId = process.env.META_PIXEL_ID?.trim() || null;
  const metaPixelId = values.pixel?.trim() || envMetaPixelId;
  const { data: existingWs } = await db
    .from("workspaces")
    .select("id, telegram_chat_id, telegram_connect_code")
    .eq("slug", shopSlug)
    .maybeSingle();
  const { data: rawExistingFunnel } = await db
    .from("funnels")
    .select("id, workspace_id, product_id")
    .eq("slug", funnelSlug)
    .maybeSingle();
  const existingFunnel: ExistingFunnelRef | null = rawExistingFunnel
    ? {
        id: String(rawExistingFunnel.id),
        workspace_id: String(rawExistingFunnel.workspace_id),
        product_id: rawExistingFunnel.product_id
          ? String(rawExistingFunnel.product_id)
          : null,
      }
    : null;
  assertFunnelOwnership(existingFunnel, existingWs?.id ?? null, funnelSlug);

  const offersPlan: FunnelOffersSyncPlan = existingFunnel
    ? await planFunnelOffersSync(offersStore, {
        workspaceId: existingFunnel.workspace_id,
        funnelId: existingFunnel.id,
        desiredOffers,
      })
    : {
        toUpdate: [],
        toInsert: desiredOffers,
        toDelete: [],
        warnings: [],
      };

  for (const warning of offersPlan.warnings) {
    console.warn(warning);
  }

  await confirmProductionIfNeeded();

  const wsPayload = {
    name: shopName,
    slug: shopSlug,
    ...(metaPixelId !== null
      ? { meta_pixel_id: metaPixelId }
      : existingWs
        ? {}
        : { meta_pixel_id: null }),
    ...(!existingWs || (!existingWs.telegram_chat_id && !existingWs.telegram_connect_code)
      ? { telegram_connect_code: randomBytes(9).toString("base64url") }
      : {}),
  };
  const ws = existingWs
    ? (
        await db
          .from("workspaces")
          .update(wsPayload)
          .eq("id", existingWs.id)
          .select("id, telegram_chat_id, telegram_connect_code")
          .single()
      ).data
    : (
        await db
          .from("workspaces")
          .insert(wsPayload)
          .select("id, telegram_chat_id, telegram_connect_code")
          .single()
      ).data;
  if (!ws) throw new Error("Workspace yaratilmadi");

  // 2. Mahsulotni yaratish/yangilash (voronka mavjud bo'lsa product_id qayta ishlatiladi)
  const product = await upsertPilotProduct(
    {
      async updateProduct(productId, workspaceId, patch) {
        const { data, error } = await db
          .from("products")
          .update(patch)
          .eq("id", productId)
          .eq("workspace_id", workspaceId)
          .select("id")
          .single();
        if (error || !data) {
          throw error ?? new Error("Mahsulot yangilanmadi");
        }
        return { id: String(data.id) };
      },
      async insertProduct(inputRow) {
        const { data, error } = await db
          .from("products")
          .insert(inputRow)
          .select("id")
          .single();
        if (error || !data) {
          throw error ?? new Error("Mahsulot yaratilmadi");
        }
        return { id: String(data.id) };
      },
    },
    {
      workspaceId: ws.id,
      existingProductId: existingFunnel?.product_id ?? null,
      name: productName,
      mxikCode: values.mxik ?? null,
    },
  );

  // 3. Voronka (mavjud bo'lsa content saqlab qolinadi)
  const defaultContent = {
    shopName,
    headline: productName,
    subheadline: "Butun O'zbekiston bo'ylab yetkazish",
    images: [],
    videoUrl: null,
    countdown: { enabled: false, endsAt: null },
    stockBadge: { enabled: false },
    benefits: [
      { title: "Ko'rib to'lash", text: "Kuryerdan olib, tekshirib keyin to'lashingiz mumkin" },
      { title: "Onlayn to'lasangiz chegirma", text: "Uzcard, Humo, Visa, Mastercard" },
    ],
    reviews: [],
    faq: [],
    ctaText: "Buyurtma berish",
    deliveryInfo: "",
    privacyUrl: "/maxfiylik",
  };
  const paymentSettings = {
    methods: ["atmos", "cod"],
    prepay: { enabled: true, type: "fixed", value: Number(fromSoum(values.prepay!)) },
    online_incentive: { type: "percent", value: Number(values.discount) },
  };

  const funnelPlan = buildFunnelWritePlan({
    existingFunnel,
    workspaceId: ws.id,
    productId: product.id,
    slug: funnelSlug,
    status: values.activate ? "active" : "draft",
    priceTiyin: price.toString(),
    oldPriceTiyin: oldPrice?.toString() ?? null,
    deliveryFeeTiyin: fromSoum(values.delivery!).toString(),
    paymentSettings,
    defaultContent,
  });

  const funnel =
    funnelPlan.mode === "update"
      ? (
          await db
            .from("funnels")
            .update(funnelPlan.payload)
            .eq("id", funnelPlan.funnelId)
            .eq("workspace_id", ws.id)
            .select("id")
            .single()
        ).data
      : (
          await db
            .from("funnels")
            .insert(funnelPlan.payload)
            .select("id")
            .single()
        ).data;
  if (!funnel) throw new Error("Voronka yaratilmadi");

  // 4. Paketlar (mavjudlari quantity bo'yicha joyida yangilanadi)
  await applyFunnelOffersSync(offersStore, {
    workspaceId: ws.id,
    funnelId: funnel.id,
    plan: offersPlan,
  });

  // 5. Ixtiyoriy Atmos integratsiyasi (.env.local dagi kalitlar Vault'ga yoziladi/yangilanadi)
  const atmosResult = await syncAtmosIntegration(
    createSupabaseAtmosStore(db),
    { workspaceId: ws.id, env: process.env },
  );

  // 6. Ixtiyoriy Meta CAPI integratsiyasi va valyuta sozlamasi
  const metaResult = await syncMetaCapiIntegration(
    createSupabaseMetaCapiStore(db),
    { workspaceId: ws.id, env: process.env },
  );

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const bot = process.env.TELEGRAM_BOT_USERNAME;
  console.log("✅ Tayyor");
  console.log(`   Voronka:   ${site}/shop/${funnelSlug}`);
  console.log(`   Workspace: ${ws.id}`);
  if (funnelPlan.mode === "update") {
    console.log("   Mazmun saqlab qolindi (funnel:content bilan yangilang)");
  }
  if (atmosResult.mode === "connected") {
    const atmosAction =
      atmosResult.secretAction === "updated"
        ? "sir va config yangilandi"
        : "ulandi (sirlar Vault'da)";
    console.log(`   Atmos integratsiyasi: ${atmosAction}`);
  }
  if (metaPixelId) {
    console.log(`   Meta Pixel ID: ${metaPixelId}`);
  }
  if (metaResult.mode !== "skipped") {
    const rateInfo =
      metaResult.config.currency === "USD"
        ? `USD (1 USD = ${metaResult.config.usd_rate_uzs} so'm)`
        : "UZS";
    const modeNote =
      metaResult.mode === "connected_with_token"
        ? metaResult.secretAction === "updated"
          ? "token va config yangilandi"
          : "ulandi (token Vault'da)"
        : "faqat config yangilandi (token o'zgarmadi)";
    console.log(`   Meta CAPI: ${modeNote}, valyuta=${rateInfo}`);
  }
  if (ws.telegram_chat_id) {
    console.log(`   Telegram guruh ulangan (chat_id: ${ws.telegram_chat_id})`);
  } else if (ws.telegram_connect_code) {
    const connectLink = bot
      ? `https://t.me/${bot}?startgroup=${ws.telegram_connect_code}`
      : `https://t.me/<TELEGRAM_BOT_USERNAME>?startgroup=${ws.telegram_connect_code}`;
    console.log(`   Telegram ulash kodi: ${ws.telegram_connect_code}`);
    console.log(`   Telegram guruhni ulash: ${connectLink}`);
  }
  console.log("");
  console.log("Keyingi qadamlar:");
  if (!ws.telegram_chat_id) {
    console.log("  1. Yuqoridagi Telegram guruhni ulash havolasini ochib, botni sotuvchi guruhiga qo'shing.");
  }
  console.log(`  2. ${site}/shop/${funnelSlug} sahifasini ochib, test buyurtma (COD) yuboring.`);
  console.log("  3. Telegram guruhga xabar kelishini va tugmalar ishlashini tekshiring.");
}

main().catch((error) => {
  console.error("❌", error);
  process.exit(1);
});
