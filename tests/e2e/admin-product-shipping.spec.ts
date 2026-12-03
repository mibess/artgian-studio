import { expect, test } from "@playwright/test";
import { loginAdmin } from "./admin-login";

test("admin salva medidas de frete com vírgula e ponto", async ({ page }) => {
  const name = `Embalagem decimal ${Date.now()}`;
  await loginAdmin(page);
  await page.goto("/admin/produtos");
  await page.getByRole("button", { name: "+ Novo produto", exact: true }).click();
  await page.getByLabel("Nome", { exact: true }).fill(name);
  await page.getByLabel("Criar página na loja").check();
  await page.getByLabel("Endereço do produto").fill(name.toLowerCase().replaceAll(" ", "-"));
  await page.getByLabel("Embalagem de envio cadastrada").check();

  const length = page.getByLabel("Comprimento (cm)", { exact: true });
  const height = page.getByLabel("Altura (cm)", { exact: true });
  const weight = page.getByLabel("Peso total (kg)", { exact: true });
  await length.clear();
  await length.pressSequentially("12,");
  await expect(length).toHaveValue("12,");
  await length.pressSequentially("5");
  await weight.clear();
  await weight.pressSequentially("0.");
  await expect(weight).toHaveValue("0.");
  await weight.pressSequentially("35");

  const save = page.getByRole("button", { name: "Salvar produto" });
  await height.clear();
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Altura (cm)" })).toBeVisible();
  await height.fill("4,2");
  await page.getByRole("tab", { name: "Página e imagens" }).click();
  await page.getByRole("button", { name: "Adicionar imagem", exact: true }).click();
  await page.getByLabel("Imagem 1 (URL)", { exact: true }).fill("/kit-natalino-trico-capa.png");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo" })).toBeVisible();

  await page.reload();
  await page.getByRole("button").filter({ hasText: name }).click();
  await expect(length).toHaveValue("12,5");
  await expect(height).toHaveValue("4,2");
  await expect(weight).toHaveValue("0,35");
  await expect(page.getByLabel("Largura (cm)", { exact: true })).toHaveValue("1");
});

test("admin cadastra, edita e remove kits com preços e embalagens próprios", async ({ page }) => {
  const name = `Chaveiro em kits ${Date.now()}`;
  await loginAdmin(page);
  await page.goto("/admin/produtos");
  await page.getByRole("button", { name: "+ Novo produto" }).click();
  await page.getByLabel("Nome", { exact: true }).fill(name);
  await page.getByLabel("Tipo de preço").selectOption("fixed");
  await page.getByLabel("Criar página na loja").check();
  await page.getByLabel("Endereço do produto").fill(name.toLowerCase().replaceAll(" ", "-"));
  await page.getByRole("tab", { name: "Página e imagens" }).click();
  await page.getByRole("button", { name: "Adicionar imagem", exact: true }).click();
  await page.getByLabel("Imagem 1 (URL)", { exact: true }).fill("/kit-natalino-trico-capa.png");
  await page.getByRole("tab", { name: "Dados e venda" }).click();

  const add = page.getByRole("button", { name: "Adicionar kit" });
  const save = page.getByRole("button", { name: "Salvar produto" });
  const saved = page.getByRole("status").filter({ hasText: "Produto salvo" });
  const first = page.getByRole("group", { name: "Kit 1", exact: true });
  const second = page.getByRole("group", { name: "Kit 2", exact: true });
  await add.click();
  await first.getByLabel("Peças por kit").fill("20");
  await first.getByLabel("Preço total do kit").fill("49,90");
  await first.getByLabel("Comprimento (cm)").fill("16");
  await first.getByLabel("Largura (cm)").fill("12");
  await first.getByLabel("Altura (cm)").fill("4");
  await first.getByLabel("Peso total (kg)").fill("0,35");
  await add.click();
  await second.getByLabel("Peças por kit").fill("20");
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Já existe um kit com 20 peças" })).toBeVisible();
  await second.getByLabel("Peças por kit").fill("30");
  await second.getByLabel("Preço total do kit").fill("72");
  await second.getByLabel("Comprimento (cm)").fill("18,5");
  await second.getByLabel("Largura (cm)").fill("14");
  await second.getByLabel("Altura (cm)").fill("6");
  await page.getByRole("tab", { name: "Variantes" }).click();
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Peso total (kg)” do kit de 30 peças" })).toBeVisible();
  await second.getByLabel("Peso total (kg)").fill("0.6");
  await save.click();
  await expect(saved).toBeVisible();

  await page.reload();
  await page.getByRole("button").filter({ hasText: name }).click();
  await expect(first.getByLabel("Peças por kit")).toHaveValue("20");
  await expect(first.getByLabel("Preço total do kit")).toHaveValue("49,90");
  await expect(first.getByLabel("Peso total (kg)")).toHaveValue("0,35");
  await expect(second.getByLabel("Comprimento (cm)")).toHaveValue("18,5");
  await expect(second.getByLabel("Peso total (kg)")).toHaveValue("0,6");

  await first.getByRole("button", { name: "Remover kit" }).click();
  await first.getByLabel("Peças por kit").fill("40");
  await first.getByLabel("Peso total (kg)").fill("0,8");
  await save.click();
  await expect(saved).toBeVisible();
  await page.reload();
  await page.getByRole("button").filter({ hasText: name }).click();
  await expect(second).toHaveCount(0);
  await expect(first.getByLabel("Peças por kit")).toHaveValue("40");
  await expect(first.getByLabel("Peso total (kg)")).toHaveValue("0,8");

  await first.getByRole("button", { name: "Remover kit" }).click();
  await page.getByLabel("Preço (R$)", { exact: true }).fill("5");
  await save.click();
  await expect(saved).toBeVisible();
  await page.reload();
  await page.getByRole("button").filter({ hasText: name }).click();
  await expect(first).toHaveCount(0);
  await expect(page.getByLabel("Embalagem de envio cadastrada")).toBeVisible();
});
