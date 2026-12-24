import { expect, test } from "@playwright/test";

test.describe("Seller connections & address edit (M29 PR-A + M30 PR-A)", () => {
  test("390px mobile layout has no horizontal scroll on /kabinet/ulanishlar and renders all 5 cards", async ({
    context,
    page,
    baseURL,
  }) => {
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies([
      {
        name: "sellera_e2e_seller",
        value: "1",
        domain: url.hostname,
        path: "/",
      },
    ]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/kabinet/ulanishlar");

    await expect(
      page.getByRole("heading", { name: "Ulanishlar" }),
    ).toBeVisible();
    await expect(page.getByText("Telegram guruh", { exact: true })).toBeVisible();
    // Yig'ilgan qatorlar: maydonlar faqat ochilganda ko'rinadi
    await expect(page.getByLabel("Webhook manzili (HTTPS)")).toBeHidden();
    for (const title of [
      "Facebook reklama (Pixel)",
      "Facebook formasi",
      "Reklama havolasi",
      "Oson Pochta",
      "O'z CRM'ingiz",
    ]) {
      await page.locator("summary").filter({ hasText: title }).click();
    }
    await expect(page.getByRole("button", { name: "Manzil olish" })).toBeEnabled();
    await expect(page.getByLabel("Webhook manzili (HTTPS)")).toBeVisible();
    await expect(page.getByLabel("API kalit")).toBeVisible();
    await expect(
      page.getByLabel("1 dona mahsulot og'irligi (gramm)"),
    ).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });

  test("order #1001 opens address edit form and shipped #1002 has no edit button", async ({
    context,
    page,
    baseURL,
  }) => {
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies([
      {
        name: "sellera_e2e_seller",
        value: "1",
        domain: url.hostname,
        path: "/",
      },
    ]);

    await page.goto("/kabinet/buyurtmalar/1001");
    await expect(page.getByText("Yetkazish manzili")).toBeVisible();
    const editBtn = page.getByRole("button", { name: "Manzilni kiritish" });
    await expect(editBtn).toBeVisible();
    await editBtn.click();
    await expect(page.getByRole("button", { name: "Saqlash", exact: true })).toBeVisible();

    await page.goto("/kabinet/buyurtmalar/1002");
    await expect(page.getByText("Buyurtma #1002")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Manzilni kiritish" }),
    ).toHaveCount(0);
  });
});
