import { expect, test } from "@playwright/test";

test.describe("M15 — Ops ogohlantirish guruhi (/admin/health)", () => {
  test("unauthenticated visitor is redirected to /admin/login", async ({
    page,
  }) => {
    await page.goto("/admin/health");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("authenticated admin sees ops alert card and generate button", async ({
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

    await page.goto("/admin/health");
    await expect(
      page.getByText("Ogohlantirish guruhi (Sellera ops)"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Ulash kodi yaratish" }),
    ).toBeVisible();
    await expect(page.getByText("Zaxira nazorati")).toBeVisible();
    await expect(page.getByText("Tungi zaxira (DB Backup)")).toBeVisible();
    await expect(
      page.getByText("Haftalik tiklash mashqi (DB Restore Drill)"),
    ).toBeVisible();
  });
});
