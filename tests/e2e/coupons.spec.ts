import { loginAdmin } from "./admin-login";
import { createClient } from "@libsql/client";
import { expect, test } from "@playwright/test";

test("admin creates, edits, searches and deletes a coupon", async ({
  page,
}) => {
  const code = `E2E_TEST-${Date.now()}`;
  await loginAdmin(page);
  await page.goto("/admin/descontos");
  const newCoupon = page.getByText("Novo cupom", { exact: true });
  await newCoupon.click();
  const create = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Criar cupom" }) });
  const codeField = create.getByLabel("Código", { exact: true });
  const kind = create.getByLabel("Tipo de desconto");
  const percent = create.getByLabel("Percentual (%)", { exact: true });
  const fixed = create.getByLabel("Valor fixo (R$)", { exact: true });
  const useLimit = create.getByLabel("Limite total de usos");

  await codeField.fill("E2E?TEST");
  expect(
    await codeField.evaluate((input: HTMLInputElement) => input.validity.patternMismatch),
  ).toBe(true);
  await codeField.fill(code);
  await kind.selectOption({ label: "Valor fixo" });
  await expect(percent).toBeHidden();
  await fixed.fill("20.50");
  expect(
    await fixed.evaluate((input: HTMLInputElement) => input.validity.valid),
  ).toBe(true);
  await kind.selectOption({ label: "Percentual" });
  await percent.fill("20.50");
  expect(
    await percent.evaluate((input: HTMLInputElement) => input.validity.stepMismatch),
  ).toBe(true);
  await percent.fill("20");
  await expect(useLimit).toBeHidden();
  await create.getByLabel("Vários usos", { exact: true }).check();
  await useLimit.fill("5");
  await create.getByRole("button", { name: "Criar cupom" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Cupom salvo" }),
  ).toBeVisible();

  const search = page.getByLabel("Buscar código");
  await search.fill(code);
  await page.getByLabel("Origem").selectOption("admin");
  const status = page.getByLabel("Situação");
  await status.selectOption("inactive");
  await page.getByRole("button", { name: "Filtrar", exact: true }).click();
  await expect(page.getByText("Nenhum cupom corresponde aos filtros")).toBeVisible();
  await status.selectOption("active");
  await page.getByRole("button", { name: "Filtrar", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  const row = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: code, exact: true }) });
  await expect(row).toContainText("20%");
  await expect(row).toContainText("0 / 5 usos");
  await row.getByText("Editar cupom", { exact: true }).click();
  await row.getByLabel("Percentual (%)", { exact: true }).fill("30");
  await row.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(row).toContainText("30%");
  await expect(page).toHaveURL((url) =>
    url.searchParams.get("q") === code &&
    url.searchParams.get("source") === "admin" &&
    url.searchParams.get("status") === "active");
  await expect(search).toHaveValue(code);

  await page.setViewportSize({ width: 390, height: 844 });
  if (!(await codeField.isVisible())) {
    await newCoupon.click();
  }
  await codeField.fill(code);
  await percent.fill("45");
  await create.getByRole("button", { name: "Criar cupom" }).click();
  await expect(create.getByRole("alert")).toContainText(
    "Já existe um cupom com este código.",
  );
  await expect(codeField).toHaveValue(code);
  await expect(percent).toHaveValue("45");
  await expect(row).toContainText("30%");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await create.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(codeField).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Descontos", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/coupons-admin-mobile.png",
    fullPage: true,
  });
  await row.getByText("Excluir cupom", { exact: true }).click();
  await row
    .getByRole("button", { name: `Confirmar exclusão de ${code}` })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Cupom excluído" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: code, exact: true }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Limpar filtros" }).first().click();
  await expect(search).toHaveValue("");
  await expect(status).toHaveValue("");
});

test("authenticated customer applies and removes a real coupon in checkout", async ({
  page,
}) => {
  await loginAdmin(page);
  const origin = "http://127.0.0.1:3108";
  const stamp = Date.now();
  const email = `coupon-${stamp}@example.com`;
  const code = `CHECKOUT-${stamp}`;
  const registration = await page.request.post("/api/auth/sign-up/email", {
    headers: { origin },
    data: { name: "Cliente Cupom", email, password: "CouponTest!12345" },
  });
  expect(registration.ok()).toBe(true);
  const client = createClient({ url: process.env.E2E_DATABASE_URL! });
  await client.execute({
    sql: "update store_user set email_verified = 1 where email = ?",
    args: [email],
  });
  const login = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin },
    data: { email, password: "CouponTest!12345" },
  });
  expect(login.ok()).toBe(true);
  const created = await page.request.post("/api/admin/coupons", {
    headers: { origin },
    form: {
      action: "create",
      code,
      kind: "percent",
      value: "20",
      active: "on",
      minSubtotal: "0",
      expiresAt: "2099-01-01T10:00",
    },
  });
  expect(created.ok()).toBe(true);
  await page.goto(
    "/comprar?produto=organizador-arco&cor=rosa-marfim&quantidade=2",
  );
  await page.getByLabel("Código do cupom").fill(code.toLowerCase());
  await page.getByRole("button", { name: "Aplicar cupom" }).click();
  const couponStatus = page.getByRole("status").filter({ hasText: `Cupom ${code} aplicado` });
  await expect(couponStatus).toContainText("21,96");
  await expect(couponStatus).not.toContainText("Válido até");
  await expect(page.locator("aside")).toContainText(`Desconto · ${code}`);
  await expect(page.getByRole("link", { name: "Ver meus pedidos", exact: true })).toHaveCount(0);
  const usage = await client.execute({
    sql: "select allocated_uses from coupons where code = ?",
    args: [code],
  });
  expect(usage.rows[0].allocated_uses).toBe(0);
  await page.screenshot({
    path: "test-results/coupons-checkout.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Remover cupom" }).click();
  await expect(page.locator("aside")).not.toContainText("Desconto ·");
  await page.getByLabel("Código do cupom").fill("INEXISTENTE");
  await page.getByRole("button", { name: "Aplicar cupom" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText(
    "inválido",
  );
  await expect(page.getByRole("link", { name: "Ver meus pedidos", exact: true })).toHaveCount(0);
  await page.request.post("/api/admin/coupons", {
    headers: { origin },
    form: {
      action: "delete",
      id: String(
        (
          await client.execute({
            sql: "select id from coupons where code = ?",
            args: [code],
          })
        ).rows[0].id,
      ),
    },
  });
  client.close();
});
