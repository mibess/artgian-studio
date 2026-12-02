import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 700 } });

test("shows the recess notice once, including on a direct storefront visit", async ({ page, context }) => {
  await page.goto("/produtos");
  const notice = page.getByRole("dialog", { name: "Aviso de recesso" });
  await expect(notice).toBeVisible();
  const image = notice.getByRole("img", { name: /23 de dezembro a 3 de janeiro/ });
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  await expect(image).toBeInViewport({ ratio: 1 });
  await notice.getByRole("button", { name: "Fechar aviso de recesso" }).click();
  await expect(notice).toBeHidden();

  await page.reload();
  await page.getByRole("button", { name: "Abrir menu" }).click();
  await expect(notice).toBeHidden();

  const nextVisit = await context.newPage();
  await nextVisit.goto("/");
  await nextVisit.getByRole("button", { name: "Abrir menu" }).click();
  await expect(nextVisit.getByRole("dialog", { name: "Aviso de recesso" })).toBeHidden();
});
