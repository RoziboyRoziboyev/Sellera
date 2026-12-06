import { expect, test } from "@playwright/test";

test.describe("M9 — Production tayyorgarligi", () => {
  test("/api/health 200 va db=ok qaytaradi", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.db).toBe("ok");
    expect(typeof body.version).toBe("string");
    expect(typeof body.time).toBe("string");
  });

  test("/maxfiylik va /oferta sahifalari ochiladi va rekvizitlar ko'rinadi", async ({
    page,
  }) => {
    const privacyRes = await page.goto("/maxfiylik");
    expect(privacyRes?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { name: "Maxfiylik siyosati" }),
    ).toBeVisible();
    await expect(page.getByText("[to'ldirilmagan]").first()).toBeVisible();

    const offerRes = await page.goto("/oferta");
    expect(offerRes?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { name: /Ommaviy oferta/i }),
    ).toBeVisible();
    await expect(page.getByText("250 000 so'm / oy")).toBeVisible();
  });

  test("landing footer'dan /maxfiylik va /oferta havolalari ishlaydi", async ({
    page,
  }) => {
    await page.goto("/shop/test");

    await page
      .getByRole("contentinfo")
      .getByRole("link", { name: "Maxfiylik siyosati" })
      .click();
    await expect(page).toHaveURL(/\/maxfiylik$/);
    await expect(
      page.getByRole("heading", { name: "Maxfiylik siyosati" }),
    ).toBeVisible();

    await page.goto("/shop/test");
    await page
      .getByRole("contentinfo")
      .getByRole("link", { name: "Ommaviy oferta" })
      .click();
    await expect(page).toHaveURL(/\/oferta$/);
    await expect(
      page.getByRole("heading", { name: /Ommaviy oferta/i }),
    ).toBeVisible();
  });
});
