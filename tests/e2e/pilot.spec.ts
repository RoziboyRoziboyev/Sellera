import { expect, test } from "@playwright/test";

test.describe("M14 — Pilot o'lchovlari (/admin/pilot)", () => {
  test("unauthenticated visitor is redirected to /admin/login", async ({
    page,
  }) => {
    await page.goto("/admin/pilot");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("authenticated admin sees criteria card and lost order link", async ({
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

    await page.goto("/admin/pilot");
    await expect(page.getByText("Pilot mezonlari")).toBeVisible();
    await expect(page.getByText("Yo'qolgan lid", { exact: true })).toBeVisible();
    await expect(page.getByText("Operator orqali COD")).toBeVisible();
    await expect(
      page.locator("div").filter({ hasText: /^Operator orqali COD2$/ }).first(),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "#1042" })).toHaveAttribute(
      "href",
      "/admin/orders/1042",
    );
  });
});
