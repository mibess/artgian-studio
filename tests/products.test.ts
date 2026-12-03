vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getProductSelection } from "../lib/catalog";
import { parseCart } from "../lib/cart";
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp("/tmp/artgian-products-");
  process.env.DATABASE_URL = `file:${directory}/test.db`;
  process.env.COMMERCIAL_DEMO_MODE = "false";
  process.env.ADMIN_USERNAME = "artgian";
  process.env.ADMIN_PASSWORD = "product-test-password";
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});
async function record() {
  const { getProductRecords } = await import("../lib/products/repository");
  return (await getProductRecords()).find(
    (p) => p.storeId === "organizador-arco",
  )!;
}
async function input() {
  const p = await record();
  const { parseStorefront, parseStringList } = await import(
    "../lib/products/repository"
  );
  return {
    id: p.id,
    version: p.version,
    name: p.name,
    category: p.category || "",
    description: p.description || "",
    active: p.active,
    pricingType: p.pricingType,
    basePriceCents: p.basePriceCents,
    priceFromCents: p.priceFromCents,
    productionTime: p.productionTime || "",
    minimumQuantity: 1,
    maximumQuantity: 9,
    aliases: parseStringList(p.aliases),
    materials: [],
    availableColors: [],
    availableSizes: [],
    customizationOptions: [],
    verifiedClaims: [],
    notes: "",
    storefront: parseStorefront(p.storefront),
  };
}
async function save(
  value: unknown,
  authorized = true,
  origin = "https://shop.test",
) {
  const { POST } = await import("../app/api/admin/products/route");
  return POST(
    new Request("https://shop.test/api/admin/products", {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        ...(authorized
          ? {
              authorization: `Basic ${Buffer.from("artgian:product-test-password").toString("base64")}`,
            }
          : {}),
      },
      body: JSON.stringify(value),
    }),
  );
}
describe("single product catalog", () => {
  it("migrates all six store products and keeps historic public identities", async () => {
    const { getProductCatalog } = await import("../lib/products/repository");
    const c = await getProductCatalog();
    expect(Object.keys(c)).toHaveLength(6);
    expect(c["kit-dia-dos-pais"].href).toBe("/dia-dos-pais");
    expect(c["porta-incenso-samurai"].basePriceCents).toBe(1790);
    expect(c["porta-palhetas-solo"].personalization.maxLength).toBe(18);
  });
  it("updates store selection and conversation facts from the same saved record", async () => {
    const p = await input();
    p.basePriceCents = 6790;
    p.productionTime = "5 dias úteis";
    p.aliases = ["organizador com gavetas"];
    p.storefront!.variants[1].priceCents = 7290;
    expect((await save(p)).status).toBe(200);
    const {
      getProductCatalog,
      findConversationProduct,
      productConversationContext,
    } = await import("../lib/products/repository");
    const catalog = await getProductCatalog();
    expect(
      getProductSelection(
        { productId: "organizador-arco", color: "marrom-branco", quantity: 2 },
        catalog,
      )?.subtotalCents,
    ).toBe(14580);
    const row = await findConversationProduct(
      "Quanto custa o organizador com gavetas?",
    );
    expect(row?.id).toBe(p.id);
    const facts = productConversationContext(row!);
    expect(facts.basePriceCents).toBe(6790);
    expect(facts.variants?.[1].priceCents).toBe(7290);
    expect(facts.productionTime).toBe("5 dias úteis");
    expect(facts.url).toBe("/organizador-arco");
    expect((await save(p)).status).toBe(409);
  });
  it("rejects unauthorized writes, cross-origin requests and inconsistent sales rules", async () => {
    expect((await save(await input(), false)).status).toBe(401);
    expect((await save(await input(), true, "https://other.test")).status).toBe(
      403,
    );
    const p = await input();
    p.pricingType = "quote";
    expect((await save(p)).status).toBe(400);
    p.pricingType = "fixed";
    p.storefront!.variants.push({ ...p.storefront!.variants[0] });
    expect((await save(p)).status).toBe(400);
  });
  it("preserves URLs and handles archive in both checkout and conversation lookup", async () => {
    const p = await input();
    p.storefront!.slug = "changed-url";
    expect((await save(p)).status).toBe(400);
    p.storefront!.slug = "organizador-arco";
    p.active = false;
    expect((await save(p)).status).toBe(200);
    const {
      getProductCatalog,
      getPublicProductCatalog,
      findConversationProduct,
    } = await import("../lib/products/repository");
    expect(
      getProductSelection(
        { productId: "organizador-arco", quantity: 1 },
        await getProductCatalog(),
      ),
    ).toBeNull();
    expect(
      (await getPublicProductCatalog())["organizador-arco"],
    ).toBeUndefined();
    expect(await findConversationProduct("Organizador Arco")).toBeNull();
  });
  it("rejects invalid customization and merged quantities beyond product limits", async () => {
    const { getProductCatalog } = await import("../lib/products/repository");
    const catalog = await getProductCatalog();
    expect(
      getProductSelection(
        {
          productId: "porta-palhetas-solo",
          quantity: 1,
          personalization: "x".repeat(19),
        },
        catalog,
      ),
    ).toBeNull();
    expect(
      getProductSelection(
        { productId: "porta-palhetas-solo", quantity: 1 },
        catalog,
      ),
    ).toBeNull();
    catalog["suporte-pocket"].maximumQuantity = 3;
    expect(
      parseCart(
        [
          { productId: "suporte-pocket", color: "preto", quantity: 2 },
          { productId: "suporte-pocket", color: "preto", quantity: 2 },
        ],
        catalog,
      ),
    ).toBeNull();
  });
  it("returns no arbitrary product for an ambiguous comparison", async () => {
    const { findConversationProduct } = await import(
      "../lib/products/repository"
    );
    expect(
      await findConversationProduct("Bandeja Aurora ou Suporte Pocket?"),
    ).toBeNull();
  });
  it("records an audit trail without changing existing order snapshots", async () => {
    const { getDb } = await import("../db");
    const { auditLogs } = await import("../db/schema");
    const rows = await (await getDb())
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityType, "product"));
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => JSON.parse(row.metadata).version > 0)).toBe(
      true,
    );
  });
  it("keeps legacy availability unknown and validates confirmed dispatch promises", async () => {
    const { productFulfillmentSchema } = await import("../lib/products/schema");
    const { getProductCatalog } = await import("../lib/products/repository");
    expect((await getProductCatalog())["bandeja-aurora"].fulfillment).toBeNull();
    for (const value of [
      { readyToShip: false, preparationDays: 0 },
      { readyToShip: true, preparationDays: -1 },
      { readyToShip: true, preparationDays: 366 },
      { readyToShip: false, preparationDays: 1.5 },
      { readyToShip: true, preparationDays: null },
      { readyToShip: true, preparationDays: "2" },
      { readyToShip: "true", preparationDays: 2 },
    ]) expect(productFulfillmentSchema.safeParse(value).success).toBe(false);
    for (const value of [
      { readyToShip: true, preparationDays: 0 },
      { readyToShip: true, preparationDays: 2 },
      { readyToShip: false, preparationDays: 1 },
      { readyToShip: false, preparationDays: 365 },
    ]) expect(productFulfillmentSchema.safeParse(value).success).toBe(true);
    const p = await input();
    p.storefront!.fulfillment = { readyToShip: false, preparationDays: 0 };
    expect((await save(p)).status).toBe(400);
    expect((await record()).version).toBe(p.version);
  });
  it("shares confirmed preparation with the store and assistant, preserves omitted fields and allows explicit clearing", async () => {
    const { getProductCatalog, productConversationContext } = await import("../lib/products/repository");
    const p = await input();
    const fulfillment = { readyToShip: false, preparationDays: 5 };
    p.productionTime = "20 dias úteis (observação antiga)";
    p.storefront!.fulfillment = fulfillment;
    expect((await save(p)).status).toBe(200);
    expect((await getProductCatalog())["organizador-arco"].fulfillment).toEqual(fulfillment);
    expect(productConversationContext(await record()).fulfillment).toEqual(fulfillment);
    expect(productConversationContext(await record()).productionTime).toBe("Sob encomenda. Envio em até 5 dias úteis após a confirmação do pagamento. O prazo de transporte depende do CEP.");
    expect((await save(p)).status).toBe(409);

    const oldClient = await input();
    delete oldClient.storefront!.fulfillment;
    oldClient.description = "Descrição atualizada por um cliente anterior.";
    expect((await save(oldClient)).status).toBe(200);
    expect((await getProductCatalog())["organizador-arco"].fulfillment).toEqual(fulfillment);

    const clear = await input();
    clear.storefront!.fulfillment = null;
    expect((await save(clear)).status).toBe(200);
    expect((await getProductCatalog())["organizador-arco"].fulfillment).toBeNull();
    expect(productConversationContext(await record()).productionTime).toBe("20 dias úteis (observação antiga)");
  });
  it("keeps technical details separate and preserves them for older admin clients", async () => {
    const { getProductCatalog, productConversationContext } = await import("../lib/products/repository");
    const p = await input();
    const details = [{ label: "Dimensões", value: "11 cm de comprimento\n26 cm de altura" }];
    const specifications = p.storefront!.presentation.specifications;
    p.storefront!.technicalDetails = [{ label: " ", value: "26 cm" }];
    expect((await save(p)).status).toBe(400);

    p.description = "Um jeito de decorar o Natal.";
    p.storefront!.technicalDetails = details;
    expect((await save(p)).status).toBe(200);

    const oldClient = await input();
    delete oldClient.storefront!.technicalDetails;
    oldClient.description = "Um jeito de decorar e celebrar o Natal.";
    expect((await save(oldClient)).status).toBe(200);
    expect((await getProductCatalog())["organizador-arco"]).toMatchObject({
      description: oldClient.description,
      technicalDetails: details,
      presentation: { specifications },
    });
    expect(productConversationContext(await record()).technicalDetails).toEqual(details);

    const clear = await input();
    clear.storefront!.technicalDetails = [];
    expect((await save(clear)).status).toBe(200);
    expect((await getProductCatalog())["organizador-arco"].technicalDetails).toEqual([]);
  });
  it("saves complete kits and uses the selected kit price and packed weight", async () => {
    const { getProductCatalog } = await import("../lib/products/repository");
    const product = await input();
    const store = product.storefront!;
    const small = { quantity: 20, priceCents: 7300, shippingPackage: { widthCm: 15, heightCm: 5, lengthCm: 18, weightKg: 0.35 } };
    const large = { quantity: 30, priceCents: 10200, shippingPackage: { widthCm: 22, heightCm: 8, lengthCm: 25, weightKg: 0.6 } };
    product.active = true;
    product.basePriceCents = null;
    store.shippingPackage = null;
    for (const invalid of [
      small,
      { ...large, quantity: 1.5 },
      { ...large, priceCents: 0 },
      { ...large, shippingPackage: { ...large.shippingPackage, weightKg: 0 } },
    ]) {
      store.kits = [small, invalid];
      expect((await save(product)).status).toBe(400);
    }
    store.kits = [large, small];
    expect((await save(product)).status).toBe(200);
    const legacyEdit = await input();
    delete legacyEdit.storefront!.kits;
    expect((await save(legacyEdit)).status).toBe(200);
    const catalog = await getProductCatalog();
    expect(catalog[store.slug].kits).toEqual([small, large]);
    const selection = { productId: store.slug, color: store.variants[1].key, quantity: 2 };
    expect(getProductSelection(selection, catalog)).toBeNull();
    expect(getProductSelection({ ...selection, kitQuantity: 25 }, catalog)).toBeNull();
    expect(getProductSelection({ ...selection, kitQuantity: 30 }, catalog)).toMatchObject({
      quantity: 2, kitQuantity: 30, subtotalCents: 20400,
      product: { shippingPackage: large.shippingPackage, unitPriceCents: large.priceCents },
    });
    const clear = await input();
    clear.storefront!.kits = [];
    clear.basePriceCents = 1000;
    expect((await save(clear)).status).toBe(200);
    expect(getProductSelection({ ...selection, kitQuantity: 20 }, await getProductCatalog())).toBeNull();
  });
  it("requires a valid option and resolves kit price, package and mandatory text together", async () => {
    const { getProductCatalog, productConversationContext } = await import("../lib/products/repository");
    const product = await input();
    product.active = true;
    const store = product.storefront!;
    const package20 = { widthCm: 12, heightCm: 5, lengthCm: 16, weightKg: 0.2 };
    const personalizedPackage = { ...package20, heightCm: 7, weightKg: 0.3 };
    const kitOptions = { standardLabel: "GYM", personalizedLabel: "Personalizado" };
    store.personalization = { enabled: true, required: false, label: "Texto", maxLength: 8, kitOptions };
    const gym20 = { quantity: 20, priceCents: 10000, shippingPackage: package20 };
    const personalized20 = { ...gym20, personalized: { priceCents: 12000, shippingPackage: personalizedPackage } };
    const personalized30 = { ...gym20, quantity: 30, priceCents: 13500, personalized: { priceCents: 16500 } };

    store.kits = [gym20, personalized30];
    expect((await save(product)).status).toBe(400);
    store.kits = [personalized20, personalized30];
    expect((await save(product)).status).toBe(200);
    const catalog = await getProductCatalog();
    const selected = { productId: store.slug, quantity: 2, kitQuantity: 20 };
    expect(getProductSelection(selected, catalog)).toBeNull();
    expect(getProductSelection({ ...selected, personalization: "Ana" }, catalog)).toBeNull();
    expect(getProductSelection({ ...selected, personalizationMode: "standard" }, catalog)).toMatchObject({
      subtotalCents: 20000, personalization: null, personalizationModeLabel: "GYM",
      product: { shippingPackage: package20 },
    });
    expect(getProductSelection({ ...selected, personalizationMode: "standard", personalization: "Ana" }, catalog)).toBeNull();
    for (const personalization of [undefined, " ", "texto longo"]) {
      expect(getProductSelection({ ...selected, personalizationMode: "personalized", personalization }, catalog)).toBeNull();
    }
    const custom = { ...selected, personalizationMode: "personalized" as const, personalization: " Ana " };
    expect(getProductSelection(custom, catalog)).toMatchObject({
      subtotalCents: 24000, personalization: "Ana", personalizationModeLabel: "Personalizado",
      product: { shippingPackage: personalizedPackage },
    });
    expect(getProductSelection({ ...custom, kitQuantity: 30 }, catalog)).toMatchObject({
      subtotalCents: 33000, product: { shippingPackage: package20 },
    });
    expect(getProductSelection({ ...custom, productId: "suporte-pocket", kitQuantity: undefined }, catalog)).toBeNull();
    expect(productConversationContext(await record())).toMatchObject({
      kitOptions, kits: [{ quantity: 20, priceCents: 10000, personalizedPriceCents: 12000 }, { quantity: 30, priceCents: 13500, personalizedPriceCents: 16500 }],
    });
    const olderClient = await input();
    delete olderClient.storefront!.personalization.kitOptions;
    for (const kit of olderClient.storefront!.kits!) delete kit.personalized;
    expect((await save(olderClient)).status).toBe(200);
    const current = await input();
    expect(current.storefront!.personalization.kitOptions).toEqual(kitOptions);
    expect(current.storefront!.kits).toEqual([personalized20, personalized30]);
    current.storefront!.personalization.kitOptions = null;
    current.storefront!.kits = [gym20];
    expect((await save(current)).status).toBe(200);
    expect(getProductSelection(custom, await getProductCatalog())).toBeNull();
  });
});
