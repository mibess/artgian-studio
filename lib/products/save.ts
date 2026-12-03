import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../db";
import { auditLogs, catalogProducts } from "../../db/schema";
import { productInputSchema } from "./schema";
import { parseStorefront } from "./repository";
import { validateProductImages } from "./images";
import { McpHttpError } from "../mcp/http";
function isUniqueConflict(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth++) {
    if (/unique constraint|SQLITE_CONSTRAINT_UNIQUE/i.test(current.message) || ("code" in current && current.code === "SQLITE_CONSTRAINT_UNIQUE")) return true;
    current = current.cause;
  }
  return false;
}
export type ProductTransaction = Parameters<Parameters<Awaited<ReturnType<typeof getDb>>["transaction"]>[0]>[0];
export async function saveProduct(raw: string, actor = "admin", transaction?: ProductTransaction) {
  try {
    if (raw.length > 150_000)
      return Response.json(
        { error: "O cadastro excede o tamanho permitido." },
        { status: 413 },
      );
    const input = JSON.parse(raw);
    const idField = productInputSchema.shape.id.safeParse(input?.id);
    const db = transaction || await getDb();
    const [existing] = idField.success && idField.data
      ? await db.select().from(catalogProducts).where(eq(catalogProducts.id, idField.data)).limit(1)
      : [];
    const previous = parseStorefront(existing?.storefront || null);
    // Older clients omit fields introduced after their release. Merge before
    // validation so that kit-only products can still be saved without a base price.
    if (previous && input?.storefront && typeof input.storefront === "object") {
      for (const field of ["kits", "fulfillment", "technicalDetails"] as const) {
        if (input.storefront[field] === undefined) input.storefront[field] = previous[field];
      }
      const personalization = input.storefront.personalization;
      if (previous.personalization.kitOptions && personalization && typeof personalization === "object" && personalization.kitOptions === undefined) {
        personalization.kitOptions = previous.personalization.kitOptions;
        if (Array.isArray(input.storefront.kits)) {
          for (const kit of input.storefront.kits) {
            if (kit && typeof kit === "object" && kit.personalized === undefined)
              kit.personalized = previous.kits?.find(option => option.quantity === kit.quantity)?.personalized;
          }
        }
      }
    }
    const parsed = productInputSchema.safeParse(input);
    if (!parsed.success)
      return Response.json(
        { error: parsed.error.issues.map((i) => i.message).join(" ") },
        { status: 400 },
      );
    const p = parsed.data;
    await validateProductImages(p);
    if (p.id && !existing)
      return Response.json(
        { error: "Produto não encontrado." },
        { status: 404 },
      );
    if (previous && p.storefront?.slug !== previous.slug)
      return Response.json(
        { error: "O endereço de produtos existentes deve ser preservado." },
        { status: 400 },
      );
    if (p.storefront && !previous) {
      const all = await db
        .select({ storefront: catalogProducts.storefront })
        .from(catalogProducts);
      if (
        all.some(
          (row) => parseStorefront(row.storefront)?.slug === p.storefront!.slug,
        )
      )
        return Response.json(
          { error: "Este endereço já pertence a outro produto." },
          { status: 409 },
        );
    }
    const id = existing?.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const values = {
      name: p.name,
      category: p.category || null,
      description: p.description || null,
      active: p.active,
      pricingType: p.pricingType,
      basePriceCents: p.pricingType === "fixed" ? p.basePriceCents : null,
      priceFromCents: p.pricingType === "from" ? p.priceFromCents : null,
      productionTime: p.productionTime || null,
      minimumQuantity: p.minimumQuantity,
      maximumQuantity: p.maximumQuantity,
      aliases: JSON.stringify(p.aliases),
      materials: JSON.stringify(p.materials),
      availableSizes: JSON.stringify(p.availableSizes),
      verifiedClaims: JSON.stringify(p.verifiedClaims),
      notes: p.notes || null,
      storeId: existing?.storeId || p.storefront?.slug || null,
      storefront: p.storefront ? JSON.stringify(p.storefront) : null,
      images: p.storefront
        ? JSON.stringify(p.storefront.presentation.media.map((m) => m.src))
        : existing?.images || "[]",
      availableColors: p.storefront
        ? JSON.stringify(p.storefront.variants.map((v) => v.name))
        : JSON.stringify(p.availableColors),
      customizationOptions: p.storefront
        ? JSON.stringify(
            p.storefront.personalization.enabled
              ? [
                  `${p.storefront.personalization.label}: até ${p.storefront.personalization.maxLength} caracteres`,
                ]
              : [],
          )
        : JSON.stringify(p.customizationOptions),
      updatedAt: now,
    };
    const persist = async (tx: ProductTransaction) => {
      const rows = existing
        ? await tx
            .update(catalogProducts)
            .set({ ...values, version: sql`${catalogProducts.version}+1` })
            .where(
              and(
                eq(catalogProducts.id, id),
                eq(catalogProducts.version, p.version),
              ),
            )
            .returning({ version: catalogProducts.version })
        : await tx
            .insert(catalogProducts)
            .values({ id, ...values, version: 1, createdAt: now })
            .returning({ version: catalogProducts.version });
      if (!rows.length) return null;
      await tx.insert(auditLogs).values({
        id: crypto.randomUUID(),
        actor,
        action: existing ? "product_updated" : "product_created",
        entityType: "product",
        entityId: id,
        metadata: JSON.stringify({
          version: rows[0].version,
          fields: Object.keys(values),
          previousPriceCents: existing?.basePriceCents ?? null,
          priceCents: values.basePriceCents,
          active: p.active,
        }),
        createdAt: now,
      });
      return rows[0];
    };
    const saved = transaction ? await persist(transaction) : await (await getDb()).transaction(persist);
    if (!saved)
      return Response.json(
        {
          error:
            "Este produto foi alterado em outra aba. Recarregue antes de salvar.",
        },
        { status: 409 },
      );
    return Response.json({
      id,
      version: saved.version,
      message:
        "Produto salvo. Loja e atendimento já usam o cadastro atualizado.",
    });
  } catch (error) {
    if (error instanceof McpHttpError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError)
      return Response.json({ error: "Cadastro inválido." }, { status: 400 });
    if (isUniqueConflict(error))
      return Response.json(
        { error: "Já existe um produto com esse nome ou endereço." },
        { status: 409 },
      );
    console.error("Falha ao salvar produto", error instanceof Error ? error.name : "Erro interno");
    return Response.json(
      { error: "Não foi possível salvar o produto." },
      { status: 500 },
    );
  }
}
