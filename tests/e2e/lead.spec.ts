import { expect, test } from "@playwright/test";

test.describe("M2 — Lead creation (/shop/[slug] -> checkout)", () => {
  test("submits lead form and navigates to checkout", async ({ page }) => {
    await page.goto("/shop/test?utm_source=fb&utm_campaign=Watch_Dec");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Alisher Karimov");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("901234567");
    await expect(phoneInput).toHaveValue("+998 90 123 45 67");

    const orderResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/orders") && res.request().method() === "POST",
    );

    await page.locator('#order-form button[type="submit"]').click();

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
    await expect(page.getByText("Yetkazganda to'lash")).toBeVisible();
  });

  test("rapid 5x submit sends only 1 order request", async ({ page }) => {
    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    let orderPostCount = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/orders") && req.method() === "POST") {
        orderPostCount += 1;
      }
    });

    await page.getByLabel("Ismingiz").fill("Dilshod");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("912345678");
    await expect(phoneInput).toHaveValue("+998 91 234 56 78");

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
