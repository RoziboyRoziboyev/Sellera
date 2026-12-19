import { expect, test, type APIResponse, type Response } from "@playwright/test";

const EXPECTED_BASE = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  "x-frame-options": "DENY",
} as const;

function headerCountMap(headersArray: { name: string; value: string }[]) {
  const counts = new Map<string, string[]>();
  for (const h of headersArray) {
    const key = h.name.toLowerCase();
    const list = counts.get(key) ?? [];
    list.push(h.value);
    counts.set(key, list);
  }
  return counts;
}

function parseDirectives(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    out.set(tokens[0]!, tokens.slice(1));
  }
  return out;
}

function isOriginAllowed(origin: string, sources: string[] | undefined): boolean {
  if (!sources) return false;
  return sources.includes(origin);
}

async function assertCommonHeaders(response: Response | APIResponse) {
  const counts = headerCountMap(await response.headersArray());
  for (const [key, expectedValue] of Object.entries(EXPECTED_BASE)) {
    const values = counts.get(key) ?? [];
    expect(values, `${key} should appear exactly once`).toHaveLength(1);
    expect(values[0]).toBe(expectedValue);
  }
  // E2E localhost HTTP muhitida VERCEL_ENV bo'lmaydi: HSTS yuborilmaydi
  expect(counts.get("strict-transport-security")).toBeUndefined();
  return counts;
}

test.describe("M23 — Security headers & CSP", () => {
  test("returns expected single-valued headers for public, private, and api routes", async ({
    page,
    request,
  }) => {
    for (const route of ["/shop/test", "/shop/test-turnstile"]) {
      const res = await page.goto(route);
      expect(res).not.toBeNull();
      const counts = await assertCommonHeaders(res!);
      const cspValues = counts.get("content-security-policy") ?? [];
      expect(cspValues).toHaveLength(1);
      const csp = cspValues[0]!;
      expect(csp).toContain("https://connect.facebook.net");
      expect(csp).toContain("https://challenges.cloudflare.com");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).not.toContain("vercel.live");
      expect(csp).not.toContain("upgrade-insecure-requests");
    }

    for (const route of ["/admin/login", "/kabinet/login"]) {
      const res = await page.goto(route);
      expect(res).not.toBeNull();
      const counts = await assertCommonHeaders(res!);
      const cspValues = counts.get("content-security-policy") ?? [];
      expect(cspValues).toHaveLength(1);
      const csp = cspValues[0]!;
      expect(csp).not.toContain("facebook");
      expect(csp).not.toContain("cloudflare");
      expect(csp).toContain("frame-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).not.toContain("upgrade-insecure-requests");
      expect(counts.get("x-robots-tag")).toEqual(["noindex, nofollow"]);
      const cacheControl = counts.get("cache-control") ?? [];
      expect(cacheControl).toHaveLength(1);
      expect(cacheControl[0]).toMatch(/no-store/);
    }

    const apiRes = await request.get("/api/health");
    const apiCounts = await assertCommonHeaders(apiRes);
    expect(apiCounts.get("content-security-policy")).toBeUndefined();
  });

  test("landing with Pixel + Turnstile, checkout, and logins have 0 CSP violations", async ({
    page,
  }) => {
    const cspConsoleErrors: string[] = [];
    const externalRequests: { url: string; resourceType: string; origin: string }[] = [];

    page.on("console", (msg) => {
      const text = msg.text();
      if (/Content Security Policy|Refused to/i.test(text)) {
        cspConsoleErrors.push(text);
      }
    });

    await page.addInitScript(() => {
      const w = window as unknown as { __cspViolations?: string[] };
      w.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        w.__cspViolations?.push(
          `${event.violatedDirective}: ${event.blockedURI}`,
        );
      });
    });

    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
        return;
      }
      externalRequests.push({
        url: req.url(),
        resourceType: req.resourceType(),
        origin: url.origin,
      });
    });

    // Offline/CI uchun tashqi skript va beaconlarni stub qilamiz; Chrome CSP'ni route'dan oldin tekshiradi.
    await page.route("https://connect.facebook.net/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: "window.fbq = window.fbq || function () {};",
      });
    });
    await page.route("https://www.facebook.com/**", async (route) => {
      await route.fulfill({ status: 204, body: "" });
    });
    await page.route(
      "https://challenges.cloudflare.com/turnstile/v0/api.js*",
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/javascript",
          body: `
            window.turnstile = {
              render: function (_el, opts) {
                setTimeout(function () {
                  opts.callback("e2e-csp-turnstile-token");
                }, 50);
                return "w-csp";
              },
              reset: function () {},
              remove: function () {}
            };
          `,
        });
      },
    );

    const landingRes = await page.goto("/shop/test-turnstile");
    expect(landingRes).not.toBeNull();
    const landingCsp = parseDirectives(
      landingRes!.headers()["content-security-policy"] ?? "",
    );

    await expect(page.locator("#order-form")).toHaveAttribute(
      "data-hydrated",
      "true",
    );

    // Sticky CTA → Turnstile skripti yuklanadi
    await page.getByTestId("sticky-cta-button").click();
    await expect
      .poll(() =>
        externalRequests.some((r) => r.origin === "https://challenges.cloudflare.com"),
      )
      .toBe(true);

    // Lid yuborish → checkout sahifasi (InitiateCheckout)
    await page.getByLabel("Ismingiz").fill("CSP Tester");
    await page.getByLabel("Telefon raqamingiz").fill("907778899");
    await page.locator('#order-form button[type="submit"]').click();
    await page.waitForURL(/\/shop\/test-turnstile\/checkout\?t=.+/);
    await expect(
      page.getByRole("heading", { name: "To'lov usulini tanlang" }),
    ).toBeVisible();

    const shopViolations = await page.evaluate(() => {
      const w = window as unknown as { __cspViolations?: string[] };
      return w.__cspViolations ?? [];
    });
    expect(shopViolations).toEqual([]);

    // Kuzatilgan barcha tashqi so'rovlar landing CSP direktivalariga mosligini tekshiramiz
    for (const req of externalRequests) {
      if (req.resourceType === "script") {
        expect(
          isOriginAllowed(req.origin, landingCsp.get("script-src")),
          `script-src must allow ${req.url}`,
        ).toBe(true);
      } else if (req.resourceType === "image") {
        expect(
          isOriginAllowed(req.origin, landingCsp.get("img-src")),
          `img-src must allow ${req.url}`,
        ).toBe(true);
      } else if (req.resourceType === "document") {
        expect(
          isOriginAllowed(req.origin, landingCsp.get("frame-src")),
          `frame-src must allow ${req.url}`,
        ).toBe(true);
      } else {
        expect(
          isOriginAllowed(req.origin, landingCsp.get("connect-src")),
          `connect-src must allow ${req.url}`,
        ).toBe(true);
      }
    }

    // Login sahifalarida ham CSP buzilishi 0 bo'lishi shart
    for (const loginPath of ["/admin/login", "/kabinet/login"]) {
      await page.goto(loginPath);
      const loginViolations = await page.evaluate(() => {
        const w = window as unknown as { __cspViolations?: string[] };
        return w.__cspViolations ?? [];
      });
      expect(loginViolations, loginPath).toEqual([]);
    }

    expect(cspConsoleErrors).toEqual([]);
  });
});
