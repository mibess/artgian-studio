import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getDb } from "../db";
import { coupons, orderItems, orders } from "../db/schema";
import { runShippingLabelAction } from "../lib/order-shipping-label";
import { calculateProviderCartShipping, createAndPurchaseShippingLabel } from "../lib/shipping";

vi.mock("../lib/shipping", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/shipping")>(),
  calculateProviderCartShipping: vi.fn(),
  createAndPurchaseShippingLabel: vi.fn(),
}));

const now = "2026-12-03T12:00:00.000Z";
const sedex = {
  serviceId: "2", serviceName: "SEDEX", companyId: "1", companyName: "Correios",
  deliveryTimeDays: 2, priceCents: 1450, volumes: [{ height: 5, width: 12, length: 20, weight: 0.3 }],
};
let directory: string;
let db: Awaited<ReturnType<typeof getDb>>;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "artgian-order-label-"));
  vi.stubEnv("DATABASE_URL", `file:${directory}/test.db`);
  vi.stubEnv("TURSO_DATABASE_URL", "");
  vi.stubEnv("TURSO_AUTH_TOKEN", "");
  db = await getDb();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(calculateProviderCartShipping).mockResolvedValue([sedex]);
  vi.mocked(createAndPurchaseShippingLabel).mockResolvedValue("etiqueta-teste");
  await db.delete(orders);
  await db.delete(coupons);
});

async function paidOrder(couponKind: "shipping" | "fixed" | null, shippingCents = 1700) {
  const discountCents = couponKind === "shipping" ? shippingCents : couponKind === "fixed" ? 1700 : 0;
  if (couponKind) {
    await db.insert(coupons).values({
      id: "cupom", code: "CUPOM", source: "admin", kind: couponKind, value: couponKind === "shipping" ? 20000 : 1700,
      redeemedCents: couponKind === "shipping" ? discountCents : 0, allocatedUses: 1, createdAt: now, updatedAt: now,
    });
  }
  await db.insert(orders).values({
    id: "pedido", status: "paid", customerName: "Cliente Teste", customerEmail: "teste@example.com",
    customerPhone: "11999999999", customerDocument: "52998224725", postalCode: "01001000",
    streetAddress: "Praça da Sé", addressNumber: "10", neighborhood: "Sé", city: "São Paulo", state: "SP",
    shippingProvider: "super_frete", shippingServiceId: sedex.serviceId, shippingServiceName: sedex.serviceName,
    subtotalCents: 5000, shippingCents, totalCents: 5000 + shippingCents - discountCents,
    couponKind, couponId: couponKind ? "cupom" : null, couponRedeemedAt: couponKind ? now : null, discountCents,
  });
  await db.insert(orderItems).values({
    orderId: "pedido", productId: "produto", productName: "Produto", color: "Preto", quantity: 1, unitPriceCents: 5000,
    shippingPackageSnapshot: JSON.stringify({ weightKg: 0.3, heightCm: 5, widthCm: 12, lengthCm: 20 }),
  });
}

it("compra a etiqueta mais barata do frete coberto pelo cupom sem alterar o valor do pedido nem o saldo", async () => {
  await paidOrder("shipping");
  expect(await runShippingLabelAction("pedido", "create")).toMatchObject({ ok: true });
  expect(createAndPurchaseShippingLabel).toHaveBeenCalledWith("super_frete", expect.objectContaining({
    orderId: "pedido", serviceId: sedex.serviceId, volumes: sedex.volumes,
  }));
  const [order] = await db.select().from(orders).where(eq(orders.id, "pedido"));
  expect(order).toMatchObject({ shippingLabelId: "etiqueta-teste", shippingCents: 1700, discountCents: 1700, totalCents: 5000 });
  const [campaign] = await db.select().from(coupons).where(eq(coupons.id, "cupom"));
  expect(campaign).toMatchObject({ value: 20000, reservedCents: 0, redeemedCents: 1700 });
});

it.each(["fixed", null] as const)("exige a cotação original do frete pago pelo cliente (cupom %s)", async (kind) => {
  await paidOrder(kind);
  expect(await runShippingLabelAction("pedido", "create")).toMatchObject({ ok: false });
  expect(await runShippingLabelAction("pedido", "create", { confirmedPriceCents: sedex.priceCents })).toMatchObject({ ok: false });
  expect(createAndPurchaseShippingLabel).not.toHaveBeenCalled();
});

it("preserva a modalidade do pedido mesmo quando outra opção é mais barata", async () => {
  await paidOrder("shipping");
  vi.mocked(calculateProviderCartShipping).mockResolvedValue([{ ...sedex, serviceId: "1", serviceName: "PAC" }]);
  expect(await runShippingLabelAction("pedido", "create")).toMatchObject({ ok: false, message: expect.stringContaining("modalidade") });
  expect(createAndPurchaseShippingLabel).not.toHaveBeenCalled();
});

it("pede confirmação de cada aumento do frete e mantém o desconto do pedido após a compra", async () => {
  await paidOrder("shipping", 1435);
  expect(await runShippingLabelAction("pedido", "create")).toMatchObject({ ok: false, confirmationPriceCents: 1450 });
  vi.mocked(calculateProviderCartShipping).mockResolvedValue([{ ...sedex, priceCents: 1460 }]);
  expect(await runShippingLabelAction("pedido", "create", { confirmedPriceCents: 1450 }))
    .toMatchObject({ ok: false, confirmationPriceCents: 1460 });
  expect(createAndPurchaseShippingLabel).not.toHaveBeenCalled();
  expect(await runShippingLabelAction("pedido", "create", { confirmedPriceCents: 1460 })).toMatchObject({ ok: true });
  expect(createAndPurchaseShippingLabel).toHaveBeenCalledTimes(1);
  const [order] = await db.select().from(orders).where(eq(orders.id, "pedido"));
  const [campaign] = await db.select().from(coupons).where(eq(coupons.id, "cupom"));
  expect(order).toMatchObject({ shippingLabelId: "etiqueta-teste", shippingCents: 1435, discountCents: 1435, totalCents: 5000 });
  expect(campaign).toMatchObject({ reservedCents: 0, redeemedCents: 1435 });
});

it("compra quando o custo cai para um valor abaixo do teto confirmado", async () => {
  await paidOrder("shipping");
  vi.mocked(calculateProviderCartShipping).mockResolvedValue([{ ...sedex, priceCents: 1850 }]);
  expect(await runShippingLabelAction("pedido", "create")).toMatchObject({ ok: false, confirmationPriceCents: 1850 });
  vi.mocked(calculateProviderCartShipping).mockResolvedValue([{ ...sedex, priceCents: 1800 }]);
  expect(await runShippingLabelAction("pedido", "create", { confirmedPriceCents: 1850 })).toMatchObject({ ok: true });
  expect(createAndPurchaseShippingLabel).toHaveBeenCalledTimes(1);
});
