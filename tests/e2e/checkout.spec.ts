import { expect, test } from "@playwright/test";

test.describe("M3 — Checkout and COD (/shop/[slug]/checkout -> result)", () => {
  test("completes full COD flow from landing -> checkout -> result", async ({
    page,
  }) => {
    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Sardorbek");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("909876543");
    await expect(phoneInput).toHaveValue("+998 90 987 65 43");
    await page.locator('#order-form button[type="submit"]').click();

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);

    // Ulanmagan usullar ko'rinmaydi: xaridor faqat manzilni tanlaydi
    await expect(page.getByRole("heading", { name: "Qayerga yetkazamiz?" })).toBeVisible();
    await expect(page.getByTestId("method-card-atmos_full")).toHaveCount(0);
    await expect(page.getByTestId("method-card-atmos_prepay")).toHaveCount(0);
    await expect(page.getByTestId("method-card-cod")).toBeVisible();

    // Viloyat -> Tuman kaskad tanlovi
    await page.getByTestId("region-select").click();
    await page.getByRole("option", { name: "Toshkent shahri" }).click();

    await page.getByTestId("district-select").click();
    await page.getByRole("option", { name: "Chilonzor tumani" }).click();

    await expect(page.getByLabel("Ko'cha, uy, xonadon")).toHaveCount(0);
    await expect(page.getByLabel("Izoh (ixtiyoriy)")).toHaveCount(0);

    const payResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/pay") && res.request().method() === "POST",
    );

    await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();

    const payRes = await payResponsePromise;
    expect(payRes.status()).toBe(200);
    expect(await payRes.json()).toEqual({ ok: true, data: { placed: true } });

    await page.waitForURL(/\/shop\/test\/result\?t=.+/);
    await expect(page.getByRole("heading", { name: /Rahmat, #\d+!/ })).toBeVisible();
    await expect(
      page.getByText("Toshkent shahri, Chilonzor tumani"),
    ).toBeVisible();
    await expect(page.getByText("Mahsulotni olganda pulini to'laysiz.")).toBeVisible();
  });
});
