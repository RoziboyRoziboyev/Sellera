import { expect, test } from "@playwright/test";

test.describe("M36 — GAPI ovozli agenti panel kartasi", () => {
  test("GAPI agent card renders on /admin/sellers/test at 390px without horizontal overflow", async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies([
      {
        name: "sellera_e2e_admin",
        value: "1",
        domain: url.hostname,
        path: "/",
      },
    ]);

    await page.goto("/admin/sellers/test");
    const card = page.getByTestId("seller-gapi-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText("GAPI ovozli agenti");
    await expect(card).toContainText("+998 71 200 00 01");
    await expect(card).toContainText("Chilonzor 5-kvartal, 12-uy");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("landing formConsent renders on /shop/test at 390px without horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/shop/test");
    await expect(
      page.getByText("tasdiqlash uchun qo'ng'iroq qilinishi mumkin."),
    ).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  for (const [path, checks] of [
    ["/kabinet/ulanishlar", ["Mijozga kim qo'ng'iroq qiladi", "AI agent qo'ng'iroq qiladi", "+998 71 200 00 01"]],
    ["/kabinet/buyurtmalar/1001", ["🤖 Agent: xaridor rozi", "Suhbat matni", "Chilonzor 5-kvartal, 12-uy"]],
  ] as const) {
    test(`seller sees agent info on ${path} at 390px without horizontal overflow`, async ({
      context,
      page,
      baseURL,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const url = new URL(baseURL ?? "http://127.0.0.1:3000");
      await context.addCookies([
        { name: "sellera_e2e_seller", value: "1", domain: url.hostname, path: "/" },
      ]);
      await page.goto(path);
      for (const text of checks) await expect(page.getByText(text).first()).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
