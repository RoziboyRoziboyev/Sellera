import { expect, test } from "@playwright/test";

test.describe("M4 — Telegram fast-path after() on lead & COD", () => {
  test("triggers sendMessage on lead creation and editMessageText on COD order", async ({
    page,
    request,
  }) => {
    await page.goto("/shop/test?utm_source=fb&utm_campaign=Watch_M4");
    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    await page.getByLabel("Ismingiz").fill("Alisher <script>alert(1)</script>");
    const phoneInput = page.getByLabel("Telefon raqamingiz");
    await phoneInput.fill("903456789");
    await expect(phoneInput).toHaveValue("+998 90 345 67 89");

    const orderResPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/orders") && res.request().method() === "POST",
    );
    await page.locator('#order-form button[type="submit"]').click();
    const orderRes = await orderResPromise;
    expect(orderRes.status()).toBe(201);
    const orderJson = (await orderRes.json()) as {
      data: { orderToken: string };
    };
    const token = orderJson.data.orderToken;

    await page.waitForURL(/\/shop\/test\/checkout\?t=.+/);

    // after() orqali Telegram sendMessage bajarilganini tekshiramiz
    await expect
      .poll(async () => {
        const res = await request.get(`/api/e2e/telegram?orderToken=${token}`);
        if (!res.ok()) return 0;
        const json = (await res.json()) as { calls: unknown[] };
        return json.calls.length;
      })
      .toBeGreaterThanOrEqual(1);

    const leadCallsRes = await request.get(`/api/e2e/telegram?orderToken=${token}`);
    const leadCallsJson = (await leadCallsRes.json()) as {
      calls: Array<{ method: string; text: string }>;
    };
    expect(leadCallsJson.calls[0]?.method).toBe("sendMessage");
    expect(leadCallsJson.calls[0]?.text).toContain("🟡 Yangi lid");
    expect(leadCallsJson.calls[0]?.text).toContain(
      "Alisher &lt;script&gt;alert(1)&lt;/script&gt;",
    );
    expect(leadCallsJson.calls[0]?.text).not.toContain("<script>");

    // COD tasdiqlash -> editMessageText chaqirilishi kerak
    await page.getByTestId("region-select").click();
    await page.getByRole("option", { name: "Toshkent shahri" }).click();
    await page.getByTestId("district-select").click();
    await page.getByRole("option", { name: "Chilonzor tumani" }).click();
    await page.getByLabel("Ko'cha, uy, xonadon").fill("Bunyodkor 10");

    await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();
    await page.waitForURL(/\/shop\/test\/result\?t=.+/);

    await expect
      .poll(async () => {
        const res = await request.get(`/api/e2e/telegram?orderToken=${token}`);
        const json = (await res.json()) as { calls: unknown[] };
        return json.calls.length;
      })
      .toBeGreaterThanOrEqual(2);

    const codCallsRes = await request.get(`/api/e2e/telegram?orderToken=${token}`);
    const codCallsJson = (await codCallsRes.json()) as {
      calls: Array<{ method: string; text: string }>;
    };
    expect(codCallsJson.calls[1]?.method).toBe("editMessageText");
    expect(codCallsJson.calls[1]?.text).toContain("📦 COD buyurtma");
    expect(codCallsJson.calls[1]?.text).toContain("Toshkent shahri, Chilonzor tumani");
  });
});
