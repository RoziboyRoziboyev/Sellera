import { expect, test } from "@playwright/test";

test.describe("M2 — Lead creation (/shop/[slug] -> checkout)", () => {
  test("submits lead form and navigates to checkout placeholder", async ({
    page,
  }) => {
    await page.goto("/shop/test?utm_source=fb&utm_campaign=Watch_Dec");

    await page.getByLabel("Ismingiz").fill("Alisher Karimov");
    await page.getByLabel("Telefon raqamingiz").fill("901234567");

    const orderResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/orders") && res.request().method() === "POST",
    );

    await page.getByRole("button", { name: "Buyurtma berish" }).click();

    const orderRes = await orderResponsePromise;
    expect(orderRes.status()).toBe(201);
    const orderJson = (await orderRes.json()) as {
      ok: boolean;
      data?: { orderToken?: string; orderNumber?: number; eventId?: string };
    };
    expect(orderJson.ok).toBe(true);
    expect(orderJson.data?.orderToken).toBeTruthy();
    expect(orderJson.data?.eventId).toMatch(/:Lead$/);

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    await expect(
      page.getByRole("heading", { name: "To'lov usulini tanlang" }),
    ).toBeVisible();
    await expect(page.getByText("Tez orada")).toBeVisible();
  });

  test("rapid 5x submit sends only 1 order request", async ({ page }) => {
    await page.goto("/shop/test");

    let orderPostCount = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/orders") && req.method() === "POST") {
        orderPostCount += 1;
      }
    });

    await page.getByLabel("Ismingiz").fill("Dilshod");
    await page.getByLabel("Telefon raqamingiz").fill("912345678");

    const submitButton = page.locator('#order-form button[type="submit"]');
    await submitButton.evaluate((btn) => {
      for (let i = 0; i < 5; i += 1) {
        (btn as HTMLButtonElement).click();
      }
    });

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    expect(orderPostCount).toBe(1);
  });
});
