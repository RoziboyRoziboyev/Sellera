import { expect, test } from "@playwright/test";

test.describe("M7 — Meta Pixel Purchase on result page", () => {
  test("fires fbq Purchase once with eventID on paid order and skips reload duplicate", async ({
    page,
    request,
  }) => {
    await page.route("https://connect.facebook.net/**", (route) => route.abort());
    await page.addInitScript(() => {
      const w = window as unknown as {
        __fbqCalls?: unknown[][];
        fbq?: (...args: unknown[]) => void;
      };
      w.__fbqCalls = [];
      w.fbq = (...args: unknown[]) => {
        w.__fbqCalls?.push(args);
      };
    });

    await page.goto("/shop/test-atmos");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Pixel Paid");
    await page.getByLabel("Telefon raqamingiz").fill("901112244");
    await page.locator('#order-form button[type="submit"]').click();

    await page.waitForURL(/\/shop\/test-atmos\/checkout\?t=.+/);
    await page.getByTestId("method-card-atmos_full").click();
    await page.getByRole("button", { name: "To'lovga o'tish" }).click();

    await page.waitForURL(/\/shop\/test-atmos\/result\?t=.+/);
    const currentUrl = new URL(page.url());
    const invoice = Number(currentUrl.searchParams.get("invoice"));
    const txn = currentUrl.searchParams.get("txn");

    const cbRes = await request.post("/api/e2e/atmos", {
      data: {
        action: "mock_callback",
        invoice,
        transaction_id: txn,
        amount: 35820000,
      },
    });
    expect(cbRes.ok()).toBe(true);

    await expect(
      page.getByRole("heading", { name: /Rahmat, #\d+!/ }),
    ).toBeVisible({ timeout: 10_000 });

    const callsAfterPaid = await page.evaluate(() => {
      const w = window as unknown as { __fbqCalls?: unknown[][] };
      return (w.__fbqCalls ?? []).filter(
        (args) => args[0] === "track" && args[1] === "Purchase",
      );
    });
    expect(callsAfterPaid).toHaveLength(1);
    expect(callsAfterPaid[0]?.[2]).toEqual({
      value: 358200,
      currency: "UZS",
      content_ids: ["33333333-3333-4333-8333-333333333333"],
      content_type: "product",
    });
    expect(callsAfterPaid[0]?.[3]).toEqual({
      eventID: expect.stringMatching(/:Purchase$/),
    });

    // Qayta yuklashda Purchase ikkinchi marta yuborilmasligi kerak
    await page.reload();
    await expect(
      page.getByRole("heading", { name: /Rahmat, #\d+!/ }),
    ).toBeVisible();

    const callsAfterReload = await page.evaluate(() => {
      const w = window as unknown as { __fbqCalls?: unknown[][] };
      return (w.__fbqCalls ?? []).filter(
        (args) => args[0] === "track" && args[1] === "Purchase",
      );
    });
    expect(callsAfterReload).toHaveLength(0);
  });

  test("does NOT fire Purchase pixel for COD order", async ({ page }) => {
    await page.route("https://connect.facebook.net/**", (route) => route.abort());
    await page.addInitScript(() => {
      const w = window as unknown as {
        __fbqCalls?: unknown[][];
        fbq?: (...args: unknown[]) => void;
      };
      w.__fbqCalls = [];
      w.fbq = (...args: unknown[]) => {
        w.__fbqCalls?.push(args);
      };
    });

    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Pixel COD");
    await page.getByLabel("Telefon raqamingiz").fill("902223344");
    await page.locator('#order-form button[type="submit"]').click();

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    await page.getByTestId("region-select").click();
    await page.getByRole("option", { name: "Toshkent shahri" }).click();
    await page.getByTestId("district-select").click();
    await page.getByRole("option", { name: "Chilonzor tumani" }).click();
    await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();

    await page.waitForURL(/\/shop\/test\/result\?t=.+/);
    await expect(
      page.getByRole("heading", { name: /Rahmat, #\d+!/ }),
    ).toBeVisible();

    const purchaseCalls = await page.evaluate(() => {
      const w = window as unknown as { __fbqCalls?: unknown[][] };
      return (w.__fbqCalls ?? []).filter(
        (args) => args[0] === "track" && args[1] === "Purchase",
      );
    });
    expect(purchaseCalls).toHaveLength(0);
  });

  test("fires ViewContent and Lead in USD when workspace uses USD currency config", async ({
    page,
  }) => {
    await page.route("https://connect.facebook.net/**", (route) => route.abort());
    await page.addInitScript(() => {
      const w = window as unknown as {
        __fbqCalls?: unknown[][];
        fbq?: (...args: unknown[]) => void;
      };
      w.__fbqCalls = [];
      w.fbq = (...args: unknown[]) => {
        w.__fbqCalls?.push(args);
      };
    });

    await page.goto("/shop/test-usd");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    const viewContentCalls = await page.evaluate(() => {
      const w = window as unknown as { __fbqCalls?: unknown[][] };
      return (w.__fbqCalls ?? []).filter(
        (args) => args[0] === "track" && args[1] === "ViewContent",
      );
    });
    expect(viewContentCalls).toHaveLength(1);
    expect(viewContentCalls[0]?.[2]).toEqual({
      content_name: "Test mahsulot",
      content_ids: ["33333333-3333-4333-8333-333333333333"],
      content_type: "product",
      value: 15.92,
      currency: "USD",
    });

    // Lead ham USD valyutasida (default paket 398 000 / 12 500 = 31.84 USD) ketadi
    await page.getByLabel("Ismingiz").fill("USD Pixel");
    await page.getByLabel("Telefon raqamingiz").fill("903334455");
    await page.locator('#order-form button[type="submit"]').click();
    await page.waitForURL(/\/shop\/test-usd\/checkout\?t=.+/);

    const leadCalls = await page.evaluate(() => {
      const w = window as unknown as { __fbqCalls?: unknown[][] };
      return (w.__fbqCalls ?? []).filter(
        (args) => args[0] === "track" && args[1] === "Lead",
      );
    });
    expect(leadCalls).toHaveLength(1);
    expect(leadCalls[0]?.[2]).toEqual({
      value: 31.84,
      currency: "USD",
    });
    expect(leadCalls[0]?.[3]).toEqual({
      eventID: expect.stringMatching(/:Lead$/),
    });
  });
});
