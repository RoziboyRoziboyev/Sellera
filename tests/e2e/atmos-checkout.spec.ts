import { expect, test } from "@playwright/test";

test.describe("M5 — Atmos checkout -> mock callback -> result", () => {
  test("completes atmos_full checkout with mock callback and polling on result", async ({
    page,
    request,
  }) => {
    await page.goto("/shop/test-atmos");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Sardor Atmos");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("907778899");
    await expect(phoneInput).toHaveValue("+998 90 777 88 99");
    await page.locator('#order-form button[type="submit"]').click();

    await page.waitForURL(/\/shop\/test-atmos\/checkout\?t=.+/);

    const fullCard = page.getByTestId("method-card-atmos_full");
    await expect(fullCard).toBeVisible();
    await expect(fullCard).not.toHaveAttribute("aria-disabled", "true");
    await fullCard.click();
    await expect(page.getByText("Hozir to'lanadi:").last()).toBeVisible();
    await expect(page.getByText("Yetkazganda to'lanadi:")).toHaveCount(0);

    await page.getByRole("button", { name: "To'lovga o'tish" }).click();

    await page.waitForURL(/\/shop\/test-atmos\/result\?t=.+/);
    await expect(
      page.getByRole("heading", { name: "To'lov tekshirilmoqda" }),
    ).toBeVisible();

    const currentUrl = new URL(page.url());
    const invoice = Number(currentUrl.searchParams.get("invoice"));
    const txn = currentUrl.searchParams.get("txn");
    expect(invoice).toBeGreaterThan(0);
    expect(txn).toBeTruthy();

    // Mock Atmos callback -> polling orqali Rahmat sahifasiga o'tishi kerak
    const cbRes = await request.post("/api/e2e/atmos", {
      data: {
        action: "mock_callback",
        invoice,
        transaction_id: txn,
        amount: 35820000,
      },
    });
    expect(cbRes.ok()).toBe(true);
    expect(await cbRes.json()).toEqual({ status: 1, message: "muvaffaqiyatli" });

    await expect(
      page.getByRole("heading", { name: /Rahmat, #\d+!/ }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      page.getByText("To'lovingiz muvaffaqiyatli qabul qilindi."),
    ).toBeVisible();
  });
});
