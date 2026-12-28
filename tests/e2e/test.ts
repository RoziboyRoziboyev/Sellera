import { test as base, type Page } from "@playwright/test";

export * from "@playwright/test";

/**
 * `goto` sahifa yuklanganda qaytadi, lekin React tugmalarga 50–200 ms keyin ulanadi.
 * Shu oraliqdagi bosish ba'zan izsiz yo'qoladi, shuning uchun ulanishni kutamiz.
 * React o'zi boshqaradigan har bir elementga `__reactProps$...` maydonini qo'yadi.
 */
async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    [...document.querySelectorAll("button, input, select, textarea")].every((el) =>
      Object.keys(el).some((key) => key.startsWith("__reactProps$")),
    ),
  );
}

export const test = base.extend({
  page: async ({ page }, provide) => {
    const goto = page.goto.bind(page);
    const reload = page.reload.bind(page);
    page.goto = async (url, options) => {
      const response = await goto(url, options);
      // "commit": test ulanishdan oldingi holatni ataylab tekshiradi
      if (options?.waitUntil !== "commit") await waitForHydration(page);
      return response;
    };
    page.reload = async (options) => {
      const response = await reload(options);
      await waitForHydration(page);
      return response;
    };
    await provide(page);
  },
});
