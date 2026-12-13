/**
 * Voronka mazmunini (matn + rasmlar) pilots/<slug>/ papkasidan Supabase Storage va funnels.content ga yuklaydi.
 *
 * Ishlatish:
 *   npm run funnel:content -- --dir pilots/<slug>
 *   npm run funnel:content -- --dir pilots/<slug> --dry-run
 *   npm run funnel:content:prod -- --dir pilots/<slug> --prod
 *
 * Faqat funnels.content ustunini yangilaydi; narx, paketlar, workspace va Telegram sozlamalariga tegmaydi.
 */
import fs from "node:fs";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { ZodError } from "zod";
import {
  buildPublicStorageUrl,
  buildStorageObjectPath,
  collectAndValidateLocalAssets,
  ensureFunnelMediaBucket,
  formatZodError,
  FUNNEL_MEDIA_BUCKET,
  funnelPackSchema,
  replaceContentAssetPaths,
} from "../src/lib/funnel/content-assets";

const { values } = parseArgs({
  options: {
    dir: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    prod: { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});

function isProductionTarget(rawUrl: string, prodFlag: boolean): boolean {
  if (prodFlag || process.env.npm_lifecycle_event === "funnel:content:prod") {
    return true;
  }
  try {
    const { hostname } = new URL(rawUrl);
    return hostname !== "localhost" && hostname !== "127.0.0.1";
  } catch {
    return true;
  }
}

async function confirmProductionIfNeeded(
  supabaseUrl: string,
  workspaceSlug: string,
  funnelSlug: string,
): Promise<void> {
  if (!isProductionTarget(supabaseUrl, Boolean(values.prod)) || values.yes) {
    return;
  }

  console.log("⚠️  DIQQAT: Masofaviy / production bazasi va Storage yangilanmoqda!");
  console.log(`   Workspace: ${workspaceSlug}`);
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
  const dirArg = values.dir?.trim();
  if (!dirArg) {
    console.error("--dir majburiy. Masalan: --dir pilots/namuna");
    process.exit(1);
  }

  const baseDir = path.resolve(dirArg);
  const jsonPath = path.join(baseDir, "funnel.json");
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`funnel.json topilmadi: ${jsonPath}`);
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  } catch (err) {
    throw new Error(
      `funnel.json JSON formati noto'g'ri: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let pack;
  try {
    pack = funnelPackSchema.parse(rawJson);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new Error(`funnel.json tekshiruvi xatosi:\n  ${formatZodError(err)}`);
    }
    throw err;
  }

  // Barcha lokal rasmlarni fayl tizimida tekshirish (hajm, kengaytma, path traversal, sha256)
  const localAssets = collectAndValidateLocalAssets(baseDir, pack.content);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY muhit o'zgaruvchilari kerak",
    );
  }

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  // Voronkani slug bo'yicha topish va uning workspace_id si orqali workspace slug'ini olish
  const { data: funnel, error: funnelErr } = await db
    .from("funnels")
    .select("id, workspace_id, slug")
    .eq("slug", pack.funnelSlug)
    .maybeSingle();

  if (funnelErr) {
    throw new Error(`Voronkani o'qishda xato: ${funnelErr.message}`);
  }
  if (!funnel) {
    throw new Error(
      `Voronka topilmadi: "${pack.funnelSlug}". Avval onboard:seller (yoki seed:pilot) ni ishga tushiring.`,
    );
  }

  const { data: workspace, error: wsErr } = await db
    .from("workspaces")
    .select("id, slug")
    .eq("id", funnel.workspace_id)
    .single();

  if (wsErr || !workspace) {
    throw new Error(
      `Voronka egasi workspace (${funnel.workspace_id}) topilmadi: ${wsErr?.message ?? "bo'sh"}`,
    );
  }

  const workspaceSlug = String(workspace.slug);
  const urlByLocalRef: Record<string, string> = {};
  const uploadPlan = localAssets.map((asset) => {
    const objectPath = buildStorageObjectPath(
      workspaceSlug,
      pack.funnelSlug,
      asset.sha256Prefix,
      asset.ext,
    );
    const publicUrl = buildPublicStorageUrl(
      supabaseUrl,
      FUNNEL_MEDIA_BUCKET,
      objectPath,
    );
    urlByLocalRef[asset.localRef] = publicUrl;
    return { ...asset, objectPath, publicUrl };
  });

  const nextContent = replaceContentAssetPaths(pack.content, urlByLocalRef);

  if (values["dry-run"]) {
    console.log("🔎 Rejim: DRY-RUN (Storage va bazaga hech narsa yozilmaydi)");
    console.log(`   Workspace: ${workspaceSlug}`);
    console.log(`   Voronka:   ${pack.funnelSlug}`);
    console.log(`   Sarlavha:  ${nextContent.headline}`);
    console.log(
      `   Bo'limlar: ${nextContent.benefits.length} afzallik, ${nextContent.reviews.length} sharh, ${nextContent.faq.length} FAQ`,
    );
    if (uploadPlan.length === 0) {
      console.log("   Yuklanadigan lokal rasmlar: yo'q");
    } else {
      console.log(`   Yuklanadigan lokal rasmlar (${uploadPlan.length} ta):`);
      for (const item of uploadPlan) {
        const kb = Math.round(item.sizeBytes / 1024);
        console.log(
          `     - ${item.localRef} (${kb} KB, ${item.mimeType}) -> ${FUNNEL_MEDIA_BUCKET}/${item.objectPath}`,
        );
      }
    }
    return;
  }

  await confirmProductionIfNeeded(supabaseUrl, workspaceSlug, pack.funnelSlug);

  if (uploadPlan.length > 0) {
    await ensureFunnelMediaBucket(db.storage);

    const uploadedPaths = new Set<string>();
    for (const item of uploadPlan) {
      if (uploadedPaths.has(item.objectPath)) continue;
      const { error: uploadErr } = await db.storage
        .from(FUNNEL_MEDIA_BUCKET)
        .upload(item.objectPath, item.buffer, {
          contentType: item.mimeType,
          upsert: true,
        });
      if (uploadErr) {
        throw new Error(
          `Rasm yuklashda xato (${item.localRef}): ${uploadErr.message}`,
        );
      }
      uploadedPaths.add(item.objectPath);
    }
  }

  const { error: updateErr } = await db
    .from("funnels")
    .update({
      content: nextContent,
      updated_at: new Date().toISOString(),
    })
    .eq("id", funnel.id)
    .eq("workspace_id", funnel.workspace_id);

  if (updateErr) {
    throw new Error(`funnels.content yangilashda xato: ${updateErr.message}`);
  }

  const site = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://sellera.uz"
  ).replace(/\/+$/, "");

  console.log("✅ Voronka mazmuni yangilandi");
  console.log(`   Workspace: ${workspaceSlug}`);
  console.log(`   Voronka:   ${site}/shop/${pack.funnelSlug}`);
  console.log(`   Rasmlar:   ${uploadPlan.length} ta lokal fayl yuklandi`);
  console.log(
    "   Eslatma:   Landing 60 soniya keshlanadi — o'zgarishlar 1 daqiqagacha ko'rinadi.",
  );
}

main().catch((err) => {
  console.error("❌", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
