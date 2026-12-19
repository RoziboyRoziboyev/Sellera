import { expect, test } from "@playwright/test";

test.describe("M24 — Operator konteksti (mijoz tarixi va bekor qilish sabablari)", () => {
  test("admin sees customer history block on /admin/orders/1001 and cancel reasons card on /admin/pilot", async ({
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

    // 1) /admin/orders/1001 -> Mijoz tarixi bloki
    await page.goto("/admin/orders/1001");
    await expect(page.getByText("Mijoz tarixi (shu do'konda)")).toBeVisible();
    await expect(page.getByText("Avval: 3 ta")).toBeVisible();
    await expect(page.getByText(/Avval qaytarish bo'lgan/)).toBeVisible();
    await expect(page.getByText(/Ochiq buyurtmasi bor: 1 ta/)).toBeVisible();

    // 2) /admin/pilot?seller=test -> Bekor qilish sabablari kartasi
    await page.goto("/admin/pilot?seller=test");
    await expect(page.getByText("Bekor qilish sabablari")).toBeVisible();
    await expect(page.getByText("Shu davrda kelgan lidlardan")).toBeVisible();
    await expect(page.getByText("Javob bermadi")).toBeVisible();
    await expect(page.getByText("Qimmat")).toBeVisible();
    await expect(page.getByText("Sabab ko'rsatilmagan")).toBeVisible();
  });
});
