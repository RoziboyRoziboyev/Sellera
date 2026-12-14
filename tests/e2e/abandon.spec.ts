import { expect, test } from "@playwright/test";

test.describe("M6 — Abandon cron & late COD recovery", () => {
  test("abandons stale lead after time shift, then allows late COD placement", async ({
    page,
    request,
  }) => {
    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Abandon Test");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("905554433");
    await expect(phoneInput).toHaveValue("+998 90 555 44 33");
    const checkoutOpenedPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/checkout-opened") && res.request().method() === "POST",
    );
    await page.locator('#order-form button[type="submit"]').click();

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    await checkoutOpenedPromise;
    const token = new URL(page.url()).searchParams.get("t");
    expect(token).toBeTruthy();

    // Fixture vaqtini 4 daqiqa (240 s) oldinga suramiz
    const shiftRes = await request.post("/api/e2e/abandon", {
      data: { orderToken: token, shiftSeconds: 240 },
    });
    expect(shiftRes.ok()).toBe(true);

    // Cron abandon ni CRON_SECRET bilan chaqiramiz
    const cronSecret = process.env.CRON_SECRET ?? "e2e-cron-secret-test";
    const cronRes = await request.post("/api/cron/abandon", {
      headers: { authorization: `Bearer ${cronSecret}` },
    });
    expect(cronRes.status()).toBe(200);
    const cronJson = (await cronRes.json()) as {
      ok: boolean;
      data: { abandoned: number };
    };
    expect(cronJson.ok).toBe(true);
    expect(cronJson.data.abandoned).toBeGreaterThanOrEqual(1);

    // Status API da abandoned ko'rinishi kerak
    const statusRes = await request.get(`/api/v1/orders/${token}/status`);
    expect(statusRes.status()).toBe(200);
    const statusJson = (await statusRes.json()) as {
      ok: boolean;
      data: { stage: string };
    };
    expect(statusJson.data.stage).toBe("abandoned");

    // Xaridor qaytib kelib COD rasmiylashtirsa -> placed
    await page.getByTestId("region-select").click();
    await page.getByRole("option", { name: "Toshkent shahri" }).click();
    await page.getByTestId("district-select").click();
    await page.getByRole("option", { name: "Chilonzor tumani" }).click();
    await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();

    await page.waitForURL(/\/shop\/test\/result\?t=.+/);
    await expect(page.getByRole("heading", { name: /Rahmat, #\d+!/ })).toBeVisible();
  });
});
