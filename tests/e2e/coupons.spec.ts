import { loginAdmin } from "./admin-login";
import { createClient } from "@libsql/client";
import { expect, test, type Page } from "@playwright/test";

test("admin creates a shared shipping budget in the shipping tab", async ({ page }) => {
  const code = `FRETE-${Date.now()}`;
  await loginAdmin(page);
  await page.goto("/admin/descontos");
  await page.getByRole("link", { name: "Cupons de frete" }).click();
  await page.getByRole("button", { name: "Novo cupom de frete" }).click();
  const form = page.getByRole("dialog", { name: "Novo cupom de frete" });
  await form.getByLabel("Código", { exact: true }).fill(code);
  await form.getByLabel("Orçamento total do cupom (R$)").fill("200");
  await form.getByRole("button", { name: "Criar cupom" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Cupom salvo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cupons de frete" })).toHaveAttribute("aria-current", "page");
  const row = page.getByRole("article").filter({ has: page.getByRole("heading", { name: code }) });
  await expect(row).toContainText(/200,00\s*disponível/);
  await expect(row).toContainText("Reservado");
  await expect(row).toContainText("Utilizado");
  await page.getByRole("link", { name: "Cupons de produtos" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("link", { name: "Cupons de frete" }).click();
  await row.getByRole("button", { name: "Excluir cupom" }).click();
  await page.getByRole("button", { name: `Confirmar exclusão de ${code}` }).click();
  await expect(row).toHaveCount(0);
});

test("admin creates, edits, searches and deletes a coupon", async ({
  page,
}) => {
  const code = `ATELIE_VERAO-${Date.now().toString(36).toUpperCase()}`;
  await loginAdmin(page);
  await page.goto("/admin/descontos");
  const newCoupon = page.getByRole("button", { name: "Novo cupom", exact: true });
  await newCoupon.focus();
  await page.keyboard.press("Enter");
  const create = page.getByRole("dialog", { name: "Novo cupom", exact: true });
  await expect(create.getByRole("group", { name: "Uso e condições" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(create).toBeHidden();
  await expect(newCoupon).toBeFocused();
  await newCoupon.click();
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

  const allCoupons = page.getByRole("link", { name: "Todos os cupons", exact: true });
  const manualCoupons = page.getByRole("link", { name: "Manuais", exact: true });
  const gameCoupons = page.getByRole("link", { name: "Do jogo", exact: true });
  const client = createClient({ url: process.env.E2E_DATABASE_URL! });
  const rewardId = crypto.randomUUID();
  const rewardCode = `GAME-${rewardId.split("-")[0].toUpperCase()}`;
  const createdAt = Date.now() - 35 * 60_000;
  try {
    await client.execute({
      sql: `insert into coupons (id, code, source, kind, value, max_uses, min_subtotal_cents,
        expires_at, created_at, updated_at) values (?, ?, 'game', 'percent', 10, 1, 10000, ?, ?, ?)`,
      args: [
        rewardId, rewardCode, new Date(createdAt + 30 * 60_000).toISOString(),
        new Date(createdAt).toISOString(), new Date(createdAt).toISOString(),
      ],
    });
    await page.goto("/admin/descontos");
    await expect(allCoupons).toHaveAttribute("aria-current", "page");
    const reward = page.getByRole("article").filter({
      has: page.getByRole("heading", { name: rewardCode, exact: true }),
    });
    await expect(reward).toContainText("Expirado");
    await expect(reward).toContainText("10%");
    await expect(page.getByRole("heading", { name: code, exact: true })).toBeVisible();
    const desktop = page.viewportSize()!;
    await page.screenshot({ path: "test-results/coupons-admin-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("navigation", { name: "Menu administrativo" })).not.toBeInViewport();
    await page.screenshot({ path: "test-results/coupons-admin-mobile.png", fullPage: true, animations: "disabled" });
    await page.setViewportSize(desktop);

    await gameCoupons.click();
    await expect(gameCoupons).toHaveAttribute("aria-current", "page");
    await expect(reward).toBeVisible();
    await expect(page.getByRole("heading", { name: code, exact: true })).toHaveCount(0);
  } finally {
    await client.execute({ sql: "delete from coupons where id = ?", args: [rewardId] });
    client.close();
  }
  await manualCoupons.click();
  await expect(manualCoupons).toHaveAttribute("aria-current", "page");
  const search = page.getByLabel("Buscar código");
  await search.fill(code);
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
  await row.getByRole("button", { name: "Editar cupom", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Editar cupom", exact: true });
  await expect(edit.getByLabel("Código", { exact: true })).toHaveValue(code);
  await page.screenshot({ path: "test-results/coupons-admin-editor-desktop.png" });
  await edit.getByLabel("Percentual (%)", { exact: true }).fill("30");
  await edit.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("30%");
  await expect(page).toHaveURL((url) =>
    url.searchParams.get("q") === code &&
    url.searchParams.get("source") === "admin" &&
    url.searchParams.get("status") === "active");
  await expect(search).toHaveValue(code);

  await page.setViewportSize({ width: 390, height: 844 });
  await newCoupon.click();
  await expect(create).toBeVisible();
  await page.screenshot({ path: "test-results/coupons-admin-editor-mobile.png" });
  await codeField.fill(code);
  await percent.fill("45");
  await create.getByRole("button", { name: "Criar cupom" }).click();
  await expect(create.getByRole("alert")).toContainText(
    "Já existe um cupom com este código.",
  );
  await expect(codeField).toHaveValue(code);
  await expect(percent).toHaveValue("45");
  expect(
    await create.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(create).toBeHidden();
  await expect(newCoupon).toBeFocused();
  await newCoupon.click();
  await expect(codeField).toHaveValue(code);
  await expect(percent).toHaveValue("45");
  await create.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(row).toContainText("30%");
  await expect(
    page.getByRole("heading", { name: "Descontos", exact: true }),
  ).toBeVisible();
  await row.getByRole("button", { name: "Excluir cupom", exact: true }).click();
  await page.getByRole("dialog")
    .getByRole("button", { name: `Confirmar exclusão de ${code}` })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Cupom excluído" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: code, exact: true }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Limpar filtros" }).first().click();
  await expect(allCoupons).toHaveAttribute("aria-current", "page");
  await expect(search).toHaveValue("");
  await expect(status).toHaveValue("");
});

const origin = "http://127.0.0.1:3108";
async function loginCustomer(page: Page) {
  const email = `coupon-${crypto.randomUUID()}@example.com`;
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
  return client;
}

test("shipping coupon revalidates when the selected service or postal code changes", async ({ page }) => {
  const client = await loginCustomer(page);
  client.close();
  await page.route("**/api/shipping/quote", route => {
    const { postalCode } = route.request().postDataJSON();
    const pacPrice = postalCode === "01001000" ? 1500 : 1700;
    const options = [
      { serviceId: "1", serviceName: "PAC", priceCents: pacPrice },
      { serviceId: "2", serviceName: "SEDEX", priceCents: 2500 },
    ].map(option => ({ ...option, companyName: "Correios", deliveryTimeDays: 4 }));
    return route.fulfill({ json: { postalCode, options } });
  });
  await page.route("**/api/coupons/validate", route => {
    const { code, shippingPriceCents } = route.request().postDataJSON();
    if (!shippingPriceCents) return route.fulfill({ status: 400, json: { kind: "shipping", error: "Escolha a entrega." } });
    if (shippingPriceCents > 2000) return route.fulfill({ status: 409, json: { kind: "shipping", error: "Saldo insuficiente para a entrega." } });
    return route.fulfill({ json: { kind: "shipping", code, subtotalCents: 10980, discountCents: shippingPriceCents, expiresAt: null } });
  });
  await page.goto("/comprar?produto=organizador-arco&cor=rosa-marfim&quantidade=2");
  await page.getByLabel("Código do cupom").fill("FRETEGRATIS1");
  await page.getByRole("button", { name: "Aplicar cupom" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Escolha a entrega" })).toBeVisible();
  await page.getByLabel("CEP", { exact: true }).fill("01001-000");
  const coupon = page.getByRole("status").filter({ hasText: "Frete grátis com o cupom FRETEGRATIS1" });
  await expect(coupon).toContainText("15,00");
  const total = page.locator("aside").getByText("Total", { exact: true }).locator("..");
  await expect(total).toContainText("109,80");
  await page.getByRole("radio", { name: /SEDEX/ }).check();
  await expect(page.getByRole("alert").filter({ hasText: "Saldo insuficiente" })).toBeVisible();
  await expect(coupon).toHaveCount(0);
  await expect(total).toContainText("134,80");
  await page.getByLabel("CEP", { exact: true }).fill("01310-100");
  await expect(coupon).toContainText("17,00");
  await expect(total).toContainText("109,80");
});

test("authenticated customer applies and removes a real coupon in checkout", async ({
  page,
}) => {
  await loginAdmin(page);
  const client = await loginCustomer(page);
  const code = `CHECKOUT-${Date.now()}`;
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
