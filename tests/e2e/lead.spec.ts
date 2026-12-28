import { expect, test } from "./test";

test.describe("M2 — Lead creation (/shop/[slug] -> checkout)", () => {
  test("submits lead form and navigates to checkout", async ({ page }) => {
    await page.goto("/shop/test?utm_source=fb&utm_campaign=Watch_Dec");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Alisher Karimov");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("901234567");
    await expect(phoneInput).toHaveValue("+998 90 123 45 67");

    const orderResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/orders") && res.request().method() === "POST",
    );

    await page.locator('#order-form button[type="submit"]').click();

    const orderRes = await orderResponsePromise;
    expect(orderRes.status()).toBe(201);
    const orderJson = (await orderRes.json()) as {
      ok: boolean;
      data?: { orderToken?: string; orderNumber?: number; eventId?: string };
    };
    expect(orderJson.ok).toBe(true);
    expect(orderJson.data?.orderToken).toBeTruthy();
    expect(orderJson.data?.eventId).toMatch(/:Lead$/);

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    await expect(
      page.getByRole("heading", { name: "Qayerga yetkazamiz?" }),
    ).toBeVisible();
    await expect(page.getByText("Yetkazganda to'lash")).toBeVisible();
  });

  test("skript ulanmasdan bosilsa raqam manzilga tushmaydi, keyin lid yuboriladi", async ({
    page,
  }) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      await released;
      await route.continue();
    });
    await page.goto("/shop/test", { waitUntil: "commit" });
    await page.getByLabel("Ismingiz").fill("Erta Bosgan");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("+998 93 111 22 33");
    const submitButton = page.locator('#order-form button[type="submit"]');
    await expect(submitButton).toBeDisabled();
    await phoneInput.press("Enter");
    await expect(page).toHaveURL(/\/shop\/test$/);

    release();
    await expect(submitButton).toBeEnabled();
    await expect(page.getByLabel("Ismingiz")).toHaveValue("Erta Bosgan");
    await expect(phoneInput).toHaveValue("+998 93 111 22 33");
    await submitButton.click();
    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
  });

  test("rapid 5x submit sends only 1 order request", async ({ page }) => {
    await page.goto("/shop/test");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    let orderPostCount = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/orders") && req.method() === "POST") {
        orderPostCount += 1;
      }
    });

    await page.getByLabel("Ismingiz").fill("Dilshod");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("912345678");
    await expect(phoneInput).toHaveValue("+998 91 234 56 78");

    const submitButton = page.locator('#order-form button[type="submit"]');
    await submitButton.evaluate((btn) => {
      for (let i = 0; i < 5; i += 1) {
        (btn as HTMLButtonElement).click();
      }
    });

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);
    expect(orderPostCount).toBe(1);
  });

  test("lazy-loads Turnstile on CTA click and waits for delayed token on submit", async ({
    page,
  }) => {
    let turnstileScriptRequests = 0;
    await page.route(
      "https://challenges.cloudflare.com/turnstile/v0/api.js*",
      async (route) => {
        turnstileScriptRequests += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/javascript",
          body: `
            window.turnstile = {
              render: function (_el, opts) {
                // Tokenni vaqt emas, testning o'zi beradi: aks holda sekin mashinada u bosishdan oldin kelib qoladi
                window.__giveTurnstileToken = function () {
                  opts.callback("e2e-turnstile-token-ok");
                };
                return "w-1";
              },
              reset: function () {},
              remove: function () {}
            };
          `,
        });
      },
    );

    await page.goto("/shop/test-turnstile");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    // (a) Sahifa ochilganda Turnstile skripti so'ralmaydi
    expect(turnstileScriptRequests).toBe(0);

    // (b) StickyBottomCta bosilganda Turnstile skripti yuklanadi
    await page.getByTestId("sticky-cta-button").click();
    await expect.poll(() => turnstileScriptRequests).toBe(1);

    // (c) Token hali yetib kelmasdan yuborish bosilsa, "Tekshirilmoqda..." holatida kutib keyin yuboradi
    await page.getByLabel("Ismingiz").fill("Turnstile User");
    await page.getByLabel("Telefon raqamingiz").fill("901119988");

    let capturedTurnstileToken: string | undefined;
    const orderPromise = page.waitForResponse(async (res) => {
      if (
        res.url().includes("/api/v1/orders") &&
        res.request().method() === "POST"
      ) {
        const body = JSON.parse(res.request().postData() ?? "{}") as {
          turnstileToken?: string;
        };
        capturedTurnstileToken = body.turnstileToken;
        return true;
      }
      return false;
    });

    const submitBtn = page.locator('#order-form button[type="submit"]');
    await submitBtn.click();
    await expect(submitBtn).toContainText("Tekshirilmoqda...");
    await page.waitForFunction(() => "__giveTurnstileToken" in window);
    await page.evaluate(() =>
      (window as unknown as { __giveTurnstileToken: () => void }).__giveTurnstileToken(),
    );

    const orderRes = await orderPromise;
    expect(orderRes.status()).toBe(201);
    expect(capturedTurnstileToken).toBe("e2e-turnstile-token-ok");
    await page.waitForURL(/\/shop\/test-turnstile\/checkout\?t=.+/);
  });

  for (const mode of ["blocked", "silent"] as const) {
    test(`Turnstile ${mode}: lead is still sent without token`, async ({
      page,
    }) => {
      await page.route(
        "https://challenges.cloudflare.com/turnstile/v0/api.js*",
        (route) =>
          mode === "blocked"
            ? route.abort()
            : route.fulfill({
                status: 200,
                contentType: "application/javascript",
                // Vidjet chiziladi, lekin hech qachon token bermaydi
                body: `window.turnstile = { render: function () { return "w-1"; }, reset: function () {}, remove: function () {} };`,
              }),
      );
      await page.goto("/shop/test-turnstile");
      await expect(page.locator("#order-form")).toHaveAttribute(
        "data-hydrated",
        "true",
      );
      await page.getByLabel("Ismingiz").fill("Token Yoq");
      await page
        .getByLabel("Telefon raqamingiz")
        .fill(mode === "blocked" ? "901119977" : "901119966");

      const requestPromise = page.waitForRequest(
        (req) =>
          req.url().includes("/api/v1/orders") && req.method() === "POST",
      );
      await page.locator('#order-form button[type="submit"]').click();
      const body = JSON.parse((await requestPromise).postData() ?? "{}");
      expect(body.turnstileToken).toBeUndefined();
      await page.waitForURL(/\/shop\/test-turnstile\/checkout\?t=.+/);
    });
  }
});
