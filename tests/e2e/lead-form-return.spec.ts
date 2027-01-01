import { expect, test } from "./test";

test.describe("Lid formasi: orqaga qaytish va klaviatura taklif qilgan raqam", () => {
  test("orqaga qaytganda tugma ochiq, tuzatilgan raqam yangi so'rov bo'lib ketadi", async ({
    page,
  }) => {
    const keys: string[] = [];
    const phones: string[] = [];
    page.on("request", (req) => {
      if (req.method() !== "POST" || !req.url().endsWith("/api/v1/orders")) return;
      const body = req.postDataJSON() as { idempotencyKey: string; phone: string };
      keys.push(body.idempotencyKey);
      phones.push(body.phone);
    });

    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );
    await page.getByLabel("Ismingiz").fill("Qaytgan Xaridor");
    const phone = page.getByLabel("Telefon raqamingiz");
    await phone.fill("945550141");
    const submit = page.locator('#order-form button[type="submit"]');
    await submit.click();
    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);

    await page.goBack();
    await expect(submit).toBeVisible();
    await expect(submit).toBeEnabled();

    await phone.fill("+998 94 555 01 42");
    await submit.click();
    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);

    expect(phones).toEqual(["998945550141", "998945550142"]);
    expect(new Set(keys).size).toBe(2);
  });

  test("orqaga qaytib boshqa paket tanlansa checkout yangi narxni ko'rsatadi", async ({ page }) => {
    await page.goto("/shop/test");
    await page.getByText("1 dona", { exact: true }).first().click();
    await page.getByLabel("Ismingiz").fill("Paket Almashtirgan");
    await page.getByLabel("Telefon raqamingiz").fill("945550147");
    const submit = page.locator('#order-form button[type="submit"]');
    await submit.click();
    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    const firstUrl = page.url();
    await expect(page.getByText("199 000 so'm").first()).toBeVisible();

    await page.goBack();
    await expect(submit).toBeEnabled();
    await page.getByText("2 dona", { exact: true }).first().click();
    await submit.click();
    await page.waitForURL(firstUrl);
    // Oldingi sahifa DOM'da yashirin qoladi (React Activity): faqat ko'rinib turgani tekshiriladi
    const shown = (text: string) => page.getByText(text).filter({ visible: true });
    await expect(page.getByRole("button", { name: "Buyurtmani tasdiqlash" })).toBeVisible();
    await expect(shown("349 000 so'm")).not.toHaveCount(0);
    await expect(shown("199 000 so'm")).toHaveCount(0);
  });

  test("COD tasdiqlangach orqaga qaytilsa checkout tugmasi qotmaydi", async ({
    page,
  }) => {
    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );
    await page.getByLabel("Ismingiz").fill("Qaytgan Xaridor");
    await page.getByLabel("Telefon raqamingiz").fill("945550143");
    await page.locator('#order-form button[type="submit"]').click();
    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    await page.getByTestId("region-select").click();
    await page.getByRole("option", { name: "Toshkent shahri" }).click();
    await page.getByTestId("district-select").click();
    await page.getByRole("option", { name: "Chilonzor tumani" }).click();
    await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();
    await page.waitForURL(/\/shop\/test\/result\?t=.+/);

    await page.goBack();
    await expect(page.getByText("Yuborilmoqda")).toHaveCount(0);
  });

  test("klaviatura to'liq raqamni qo'shsa oxiri kesilmaydi", async ({ page }) => {
    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );
    const phone = page.getByLabel("Telefon raqamingiz");
    await phone.pressSequentially("99");
    await phone.evaluate((el: HTMLInputElement) => {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      document.execCommand("insertText", false, "995042206");
    });
    await expect(phone).toHaveValue("+998 99 504 22 06");
  });
});

test("Pixel xatosi saqlangan lidni checkoutdan to'smaydi", async ({ page }) => {
  await page.goto("/shop/test");
  await page.evaluate(() => {
    Object.assign(window, { fbq: (_: string, name: string) => {
      if (name === "Lead") throw new Error("Pixel unavailable");
    } });
  });
  await page.getByLabel("Ismingiz").fill("Sinov");
  await page.getByLabel("Telefon raqamingiz").fill("945550149");
  await page.locator('#order-form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/shop\/test\/checkout\?t=.+/);
});

test("javob uzilsa kalit saqlanadi, raqam o'zgarsa yangilanadi", async ({ page }) => {
  const keys: string[] = [];
  await page.route("**/api/v1/orders", async (route) => {
    keys.push(route.request().postDataJSON().idempotencyKey);
    if (keys.length < 3) await route.abort("failed");
    else await route.continue();
  });
  await page.goto("/shop/test");
  await page.getByLabel("Ismingiz").fill("Sinov");
  const phone = page.getByLabel("Telefon raqamingiz");
  const submit = page.locator('#order-form button[type="submit"]');
  await phone.fill("945550151");
  await submit.click();
  await expect(page.locator('#order-form [role="alert"]')).toBeVisible();
  await submit.click();
  await expect.poll(() => keys.length).toBe(2);
  await expect(submit).toBeEnabled();
  await phone.fill("945550152");
  await submit.click();
  await expect(page).toHaveURL(/\/shop\/test\/checkout\?t=.+/);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[1]);
});
