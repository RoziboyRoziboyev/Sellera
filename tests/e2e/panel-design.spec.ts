import { expect, test } from "./test";

test.describe("M28 — panel dizayni", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies(
      ["sellera_e2e_admin", "sellera_e2e_seller"].map((name) => ({
        name,
        value: "1",
        domain: url.hostname,
        path: "/",
      })),
    );
  });

  for (const [path, funnelTitle] of [["/admin", "Voronka"], ["/kabinet", "Xaridor qayerda to'xtayapti"]] as const) {
    test(`${path}: grafik va voronka ko'rinadi, telefonda yon tomonga siljimaydi`, async ({
      page,
    }) => {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Kunlik lidlar" })).toBeVisible();
      await expect(page.getByRole("img", { name: /Lid/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: funnelTitle, exact: true })).toBeVisible();
      const details = page.getByTestId("daily-details");
      const day = details.getByRole("combobox");
      await expect(day).toBeVisible();
      const initial = await day.inputValue();
      await day.selectOption({ index: 1 });
      await expect(day).not.toHaveValue(initial);
      await expect(details.locator("dd")).toHaveCount(2);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
