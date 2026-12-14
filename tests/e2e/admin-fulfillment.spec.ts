import { expect, test } from "@playwright/test";

test.describe("M16 — Admin order fulfillment & Pilot COD yakuni", () => {
  test("shows state-appropriate buttons with confirmation dialog on /admin/orders/[number] and COD yakuni on /admin/pilot", async ({
    context,
    page,
    baseURL,
  }) => {
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies([
      {
        name: "sellera_e2e_admin",
        value: "1",
        domain: url.hostname,
        path: "/",
      },
    ]);

    // 1) Confirmed order -> Jo'natildi button + dialog
    await page.goto("/admin/orders/1001");
    const shipBtn = page.getByRole("button", { name: /Jo'natildi/ });
    await expect(shipBtn).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Yetkazildi/ }),
    ).not.toBeVisible();

    await shipBtn.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Bekor qilish" }).click();
    await expect(page.getByRole("dialog")).not.toBeVisible();

    // 2) Shipped order -> Yetkazildi, pul olindi + Purchase warning + Qaytdi
    await page.goto("/admin/orders/1002");
    const deliverBtn = page.getByRole("button", {
      name: /Yetkazildi, pul olindi/,
    });
    await expect(deliverBtn).toBeVisible();
    await expect(page.getByRole("button", { name: /Qaytdi/ })).toBeVisible();
    await expect(
      page.getByText("Meta'ga Purchase yuboriladi, ortga qaytarib bo'lmaydi"),
    ).toBeVisible();

    await deliverBtn.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("button", { name: "Tasdiqlayman" })).toBeVisible();

    // 3) Delivered order -> no fulfillment action buttons
    await page.goto("/admin/orders/1003");
    await expect(page.getByText("Buyurtma #1003")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Jo'natildi|Yetkazildi|Qaytdi/ }),
    ).not.toBeVisible();

    // 4) /admin/pilot -> COD yakuni card
    await page.goto("/admin/pilot?seller=test");
    await expect(page.getByText("COD yakuni")).toBeVisible();
    await expect(page.getByText("Vykup %")).toBeVisible();
    await expect(page.getByText("75%")).toBeVisible();
  });
});
