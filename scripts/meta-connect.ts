/**
 * Mavjud sotuvchi workspace'iga Meta Pixel + CAPI ni xavfsiz ulaydi / yangilaydi.
 * Mahsulot, voronka, paketlar, Telegram va Atmos'ga tegmaydi.
 *
 * Ishlatish:
 *   npm run meta:connect -- --shop-slug namuna --dry-run
 *   npm run meta:connect -- --shop-slug namuna
 */
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createClient } from "@supabase/supabase-js";
import { runMetaConnect } from "../src/lib/funnel/meta-connect";
import { createSupabaseMetaConnectStore } from "../src/lib/funnel/supabase-integration-store";

const { values } = parseArgs({
  options: {
    "shop-slug": { type: "string" },
    "dry-run": { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});

const rawSlug = values["shop-slug"];
if (typeof rawSlug !== "string" || !rawSlug.trim()) {
  console.error("--shop-slug majburiy (masalan: --shop-slug namuna)");
  process.exit(1);
}
const shopSlug = rawSlug.trim();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
  console.error(
    "NEXT_PUBLIC_SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY muhit o'zgaruvchilari kerak",
  );
  process.exit(1);
}

function isProductionTarget(rawUrl: string): boolean {
  if (process.env.npm_lifecycle_event === "meta:connect") {
    return true;
  }
  try {
    const { hostname } = new URL(rawUrl);
    return hostname !== "localhost" && hostname !== "127.0.0.1";
  } catch {
    return true;
  }
}

async function confirmPrompt(): Promise<boolean> {
  console.log("⚠️  DIQQAT: Masofaviy / production bazasiga Meta sozlamalari yozilmoqda!");
  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question('Davom etish uchun "ha" deb yozing: ');
    return answer.trim().toLowerCase() === "ha";
  } finally {
    rl.close();
  }
}

async function main() {
  const db = createClient(supabaseUrl!, serviceKey!, {
    auth: { persistSession: false },
  });
  const store = createSupabaseMetaConnectStore(db);

  await runMetaConnect(store, {
    shopSlug,
    env: process.env,
    supabaseUrl: supabaseUrl!,
    dryRun: Boolean(values["dry-run"]),
    yes: Boolean(values.yes),
    confirm: isProductionTarget(supabaseUrl!) ? confirmPrompt : undefined,
  });
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("❌", message);
  process.exit(1);
});
