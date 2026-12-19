import { expect, test } from "@playwright/test";

test.describe("M22 — Ma'lumot gigiyenasi (/admin/health va /admin/privacy)", () => {
  test("unauthenticated visitor is redirected from /admin/privacy to /admin/login", async ({
    page,
  }) => {
    await page.goto("/admin/privacy");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("authenticated admin sees hygiene card on /admin/health", async ({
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
    await expect(page.getByText("Baza va tozalash")).toBeVisible();
    await expect(page.getByText("24.5 MB / 500 MB", { exact: true })).toBeVisible();
    await expect(page.getByText("Eng katta 8 ta jadval (public)")).toBeVisible();
    await expect(page.getByText("Oxirgi tozalash")).toBeVisible();
  });

  test("authenticated admin sees privacy erase flow and validates invalid phone without URL leak", async ({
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

    await page.goto("/admin/privacy");
    await expect(
      page.getByText("Xaridor ma'lumotini o'chirish"),
    ).toBeVisible();
    await expect(
      page.getByText(/Telegram guruhidagi eski xabarlar o'chmaydi/),
    ).toBeVisible();

    await page.getByLabel("Xaridor telefon raqami").fill("12345");
    await page.getByRole("button", { name: "Tekshirish" }).click();
    await expect(
      page.getByRole("alert").filter({
        hasText: "Iltimos, to'g'ri O'zbekiston mobil raqamini kiriting",
      }),
    ).toBeVisible();
    expect(page.url()).not.toContain("12345");
  });
});
