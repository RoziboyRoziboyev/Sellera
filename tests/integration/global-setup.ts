import { appEnv, APP_URL, SERVICE_KEY, STACK_URL } from "./env";
import { createShop } from "./helpers";

/**
 * Ilova va soxta server aynan shu mahalliy bazaga ulanganini isbotlaydi: bazaga yangi do'kon yoziladi
 * va ikkalasidan o'qiladi. Portda boshqa (masalan, production bazasiga ulangan) server tursa, hech bir
 * test ishga tushmaydi. Tekshiruvning o'zi faqat o'qiydi.
 */
export default async function globalSetup(): Promise<void> {
  const shop = createShop();
  const page = await fetch(`${APP_URL}/shop/${shop.slug}`);
  if (!page.ok || !(await page.text()).includes(shop.slug)) {
    throw new Error(`${APP_URL} dagi server sinov bazasiga ulanmagan. Uni to'xtatib, qayta yurgizing.`);
  }
  const rows = (await (
    await fetch(`${STACK_URL}/rest/v1/workspaces?select=id&id=eq.${shop.id}`, {
      headers: { apikey: appEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${SERVICE_KEY}` },
    })
  ).json()) as { id: string }[];
  if (rows.length !== 1) throw new Error(`${STACK_URL} dagi server sinov bazasiga ulanmagan.`);
}
