import { expect, test } from "@playwright/test";

test.describe("M27 — Order address card (/admin/orders/[number])", () => {
  test("allows opening edit form on placed+confirmed order and clears district on region change; hides edit on shipped", async ({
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

    // 1) #1001 (placed + confirmed): edit button visible, form opens, region change resets district
    await page.goto("/admin/orders/1001");
    await expect(page.getByText("Yetkazish manzili")).toBeVisible();
    const editBtn = page.getByRole("button", { name: "Tahrirlash" });
    await expect(editBtn).toBeVisible();

    await editBtn.click();
    const regionSelect = page.locator("#order-address-region");
    const districtSelect = page.locator("#order-address-district");
    await expect(regionSelect).toHaveValue("Toshkent shahri");
    await expect(districtSelect).toHaveValue("Chilonzor tumani");

    await regionSelect.selectOption("Samarqand viloyati");
    await expect(districtSelect).toHaveValue("");
    await districtSelect.selectOption("Urgut tumani");
    await expect(districtSelect).toHaveValue("Urgut tumani");

    await page.getByRole("button", { name: "Bekor" }).click();
    await expect(regionSelect).not.toBeVisible();

    // 2) #1002 (placed + shipped): read-only, no edit button
    await page.goto("/admin/orders/1002");
    await expect(page.getByText("Yetkazish manzili")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Tahrirlash" }),
    ).not.toBeVisible();
  });
});
