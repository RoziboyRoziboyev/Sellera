import { expect, test } from "@playwright/test";

test("bosh sahifa ochiladi va o'zbek tilida", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "uz");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Reklamadan kelgan har bir lid — sotuvga",
  );
});
