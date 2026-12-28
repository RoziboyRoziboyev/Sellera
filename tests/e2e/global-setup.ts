import { request, type FullConfig } from "@playwright/test";

/**
 * Bir testda ketma-ket ochiladigan yo'l (xaridor oqimi) va har bo'limdan bittadan sahifa.
 * Hamma manzil ataylab yo'q: `next dev` to'liq isitilganda 6 GB dan ortiq xotira oladi.
 */
const WARMUP_ROUTES = [
  "/shop/test",
  "/shop/test/checkout?t=warmup",
  "/shop/test/result?t=warmup",
  "/api/v1/visits",
  "/api/v1/orders",
  "/api/v1/orders/warmup/checkout-opened",
  "/api/v1/orders/warmup/pay",
  "/api/v1/orders/warmup/status",
  "/api/e2e/abandon",
  "/api/cron/warmup",
  "/admin/orders/1001",
  "/kabinet/buyurtmalar/1001",
];

/**
 * `next dev` har bir manzilni birinchi so'rovda kompilyatsiya qiladi: birinchisi 10–15 s oladi.
 * Bu vaqt testning 30 s chegarasidan ketmasligi uchun testlardan oldin sarflanadi.
 * Javob kodi muhim emas: 404 yoki 405 da ham kod kompilyatsiya bo'ladi.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const context = await request.newContext({
    baseURL: config.projects[0]?.use.baseURL,
    extraHTTPHeaders: { cookie: "sellera_e2e_admin=1; sellera_e2e_seller=1" },
    timeout: 120_000,
  });
  for (const route of WARMUP_ROUTES) {
    await context.get(route, { maxRedirects: 0 });
  }
  await context.dispose();
}
