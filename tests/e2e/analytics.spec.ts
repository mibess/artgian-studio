import { expect, test, type Page } from "@playwright/test";

// Use a fresh consent choice for the analytics flows, including the upgrade from v1.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("artgian:recess-notice:2026", "seen"));
});

async function analyticsEvents(page: Page) {
  return page.evaluate(() =>
    (window.dataLayer || []).map((entry) => Array.from(entry as IArguments)).filter((entry) => entry[0] === "event"),
  );
}

test("analytics requires opt-in, sanitizes navigation and stops after revocation", async ({ page }) => {
  test.skip(!process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID, "Google Analytics requires a measurement ID");
  let scriptRequests = 0;
  await page.route("https://www.googletagmanager.com/gtag/js?*", async (route) => {
    scriptRequests++;
    await route.fulfill({ contentType: "application/javascript", body: "/* mocked Google tag */" });
  });
  await page.route("https://*.google-analytics.com/**", (route) => route.abort());
  await page.goto("/?email=private@example.com#private-name");
  await expect(page.getByRole("complementary", { name: "Preferências de cookies" })).toBeVisible();
  expect(scriptRequests).toBe(0);
  expect(await analyticsEvents(page)).toEqual([]);
  await page.getByRole("button", { name: "Apenas essenciais", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Preferências de cookies", exact: true })).toBeVisible();
  expect(scriptRequests).toBe(0);
  await page.getByRole("button", { name: "Preferências de cookies", exact: true }).click();
  await page.getByRole("button", { name: "Permitir estatísticas", exact: true }).click();
  await expect.poll(() => scriptRequests).toBe(1);
  await expect.poll(async () => (await analyticsEvents(page)).length).toBe(1);
  expect(JSON.stringify(await analyticsEvents(page))).not.toMatch(/private@example|private-name/);
  // The privacy policy uses Next Link, so this exercises a real SPA transition.
  await page.locator('a[href="/politica-de-privacidade"]').first().click();
  await expect(page).toHaveURL(/\/politica-de-privacidade$/);
  await expect.poll(async () => (await analyticsEvents(page)).length).toBe(2);
  await page.locator('a[href="https://wa.me/5516997432741"]').evaluate((link) => {
    link.addEventListener("click", (event) => event.preventDefault(), { once: true });
  });
  await page.locator('a[href="https://wa.me/5516997432741"]').click();
  await expect.poll(async () => (await analyticsEvents(page)).some((entry) => entry[1] === "contact_click")).toBe(true);
  expect(JSON.stringify(await analyticsEvents(page))).not.toContain("5516997432741");
  await page.getByRole("button", { name: "Preferências de cookies", exact: true }).click();
  await page.getByRole("button", { name: "Apenas essenciais", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preferências de cookies", exact: true })).toBeVisible();
  await expect.poll(() => analyticsEvents(page)).toEqual([]);
  expect(scriptRequests).toBe(1);
});

test("a tagged store visit is registered once and a second tab can revoke consent", async ({ page, context }) => {
  await context.route("https://www.googletagmanager.com/**", route => route.abort());
  await page.addInitScript(() => localStorage.setItem("artgian:analytics-consent:v1", "accepted"));
  const receipts: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/analytics/visits") receipts.push(request.postData()!);
  });
  await page.goto("/porta-incenso-samurai?utm_source=chatgpt.com&private=private-text");
  const allow = page.getByRole("button", { name: "Permitir estatísticas", exact: true });
  await expect(allow).toBeVisible();
  expect(receipts).toHaveLength(0);
  const registration = page.waitForResponse(response => new URL(response.url()).pathname === "/api/analytics/visits");
  await allow.click();
  const receipt = await registration;
  expect(receipt.ok()).toBe(true);
  expect(await receipt.request().headerValue("referer")).toBe(new URL(page.url()).origin + "/");
  expect(JSON.parse(receipts[0])).toEqual({ id: expect.stringMatching(/^[\da-f-]{36}$/), source: "chatgpt" });
  const visitKey = "artgian:traffic-visit:v1";
  await expect.poll(() => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? "null")?.recorded, visitKey)).toBe(true);
  await page.goto("/produtos");
  await expect(page.getByRole("button", { name: "Preferências de cookies" })).toBeVisible();
  expect(receipts).toHaveLength(1);

  const secondTab = await context.newPage();
  await secondTab.goto("/produtos");
  await secondTab.getByRole("button", { name: "Preferências de cookies" }).click();
  await secondTab.getByRole("button", { name: "Apenas essenciais" }).click();
  await expect.poll(() => page.evaluate(key => sessionStorage.getItem(key), visitKey)).toBeNull();
  expect(receipts).toHaveLength(1);
});

test("an opted-in visitor never loads Google on a private page", async ({ page }) => {
  test.skip(!process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID, "Google Analytics requires a measurement ID");
  let scriptRequests = 0;
  await page.route("https://www.googletagmanager.com/**", async (route) => {
    scriptRequests++;
    await route.abort();
  });
  await page.addInitScript(() => localStorage.setItem("artgian:analytics-consent:v2", "accepted"));
  await page.goto("/login?next=%2Fcomprar&email=private@example.com");
  await expect(page.getByLabel("E-mail", { exact: true })).toBeVisible();
  expect(scriptRequests).toBe(0);
  expect(await analyticsEvents(page)).toEqual([]);
});

test("an existing opt-in keeps cookie preferences closed throughout hydration", async ({ page }) => {
  await page.route("https://www.googletagmanager.com/**", (route) => route.abort());
  await page.addInitScript(() => {
    localStorage.setItem("artgian:analytics-consent:v2", "accepted");
    const selector = "[data-cookie-consent-panel]";
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && (node.matches(selector) || node.querySelector(selector))) {
            document.documentElement.setAttribute("data-cookie-panel-rendered", "");
          }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });

  await page.goto("/");
  const preferences = page.getByRole("button", { name: "Preferências de cookies", exact: true });
  await expect(preferences).toBeVisible();
  await expect(page.locator("[data-cookie-panel-rendered]")).toHaveCount(0);
  await preferences.click();
  await expect(page.getByRole("complementary", { name: "Preferências de cookies" })).toBeVisible();
});
