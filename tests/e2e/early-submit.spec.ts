import { expect, test, type Page } from "./test";

/** Sahifa ko'rindi, lekin skriptlar hali kelmadi (sekin internet). */
async function openWithoutScripts(page: Page, url: string): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(url, { waitUntil: "commit" });
  return () => release();
}

for (const [url, api] of [
  ["/kabinet/login", "/api/kabinet/login"],
  ["/admin/login", "/api/admin/login"],
] as const) {
  test(`${url}: skript ulanmasdan yozilgan parol manzilga chiqmaydi va yo'qolmaydi`, async ({ page }) => {
    const release = await openWithoutScripts(page, url);
    await page.locator('input[name="email"]').fill("egasi@example.com");
    const password = page.locator('input[name="password"]');
    await password.fill("juda-maxfiy-parol");
    const submit = page.locator('form button[type="submit"]');
    await expect(submit).toBeDisabled();
    await password.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${url}$`));

    let sent: unknown;
    await page.route(`**${api}`, async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({ status: 401, json: { error: "Email yoki parol noto'g'ri" } });
    });
    release();
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByRole("alert").filter({ hasText: "noto'g'ri" })).toBeVisible();
    expect(sent).toEqual({ email: "egasi@example.com", password: "juda-maxfiy-parol" });
  });
}

test("Instagram ichki brauzeri: uzun fbclid, yopiq xotira, 87 kodi bilan buyurtma oxirigacha o'tadi", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 660 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; SM-A155F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 Instagram 400.0.0.0 Android",
  });
  await context.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new DOMException("yopiq", "SecurityError");
      },
    });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  const fbclid = "PAZXh0bgNhZW0".padEnd(400, "x");
  await page.goto(`/shop/test?utm_campaign=Dekabr&fb_ad_id=ad42&fbclid=${fbclid}`);
  await expect(page.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
  await page.getByLabel("Ismingiz").fill("Instagramdan Kelgan");
  await page.getByLabel("Telefon raqamingiz").fill("871234501");
  const order = page.waitForRequest((r) => r.url().endsWith("/api/v1/orders"));
  await page.locator('#order-form button[type="submit"]').tap();
  expect((await order).postDataJSON()).toMatchObject({
    phone: "998871234501",
    utm: { campaign: "Dekabr" },
    fb: { adId: "ad42", fbclid },
  });
  await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);

  await page.getByTestId("region-select").tap();
  await page.getByRole("option", { name: "Samarqand viloyati" }).tap();
  await page.getByTestId("district-select").tap();
  await page.getByRole("option").first().tap();
  await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).tap();
  await page.waitForURL(/\/shop\/test\/result\?t=.+/);
  await expect(page.getByRole("heading", { name: /Rahmat, #\d+!/ })).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});
