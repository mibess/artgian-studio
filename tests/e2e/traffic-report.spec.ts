import { createClient } from "@libsql/client";
import { expect, test } from "@playwright/test";
import { loginAdmin } from "./admin-login";

test.use({ storageState: { cookies: [], origins: [] } });

test("a consented ChatGPT product visit reaches the protected origins report", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("artgian:recess-notice:2026", "seen"));
  await page.route("https://www.googletagmanager.com/**", route => route.abort());
  await page.goto("/admin/origens");
  await expect(page).toHaveURL(/\/admin\/login\?/);
  await page.goto("/porta-incenso-samurai?utm_source=chatgpt.com");
  const saved = page.waitForResponse(response =>
    response.url().endsWith("/api/analytics/visits") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Permitir estatísticas" }).click();
  const response = await saved;
  expect(response.status()).toBe(204);
  expect(response.request().postDataJSON()).toMatchObject({ source: "chatgpt" });
  await page.reload();

  const db = createClient({ url: process.env.E2E_DATABASE_URL! });
  try {
    const { rows } = await db.execute("SELECT count(*) AS visits FROM traffic_visits WHERE source='chatgpt' AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')");
    const count = Number(rows[0].visits);
    expect(count).toBeGreaterThan(0);
    await loginAdmin(page);
    await page.getByRole("link", { name: "Origens de tráfego", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Origens de tráfego" })).toBeVisible();
    await page.getByRole("link", { name: "Últimos 7 dias" }).click();
    await expect(page.getByRole("row", { name: /^ChatGPT / }).getByRole("cell").first()).toHaveText(String(count));
  } finally {
    db.close();
  }
});
