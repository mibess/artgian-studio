import { z } from "zod";
import { getProductSelection, PERSONALIZATION_MODES, type ProductCatalog } from "./catalog";

export const MAX_CART_ITEMS = 30;
export const MAX_ITEM_QUANTITY = 9;
export const personalizationModeSchema = z.enum(PERSONALIZATION_MODES);
const itemSchema = z.object({
  productId: z.string().max(80),
  color: z.string().max(40),
  quantity: z.number().int().min(1).max(MAX_ITEM_QUANTITY),
  kitQuantity: z.number().int().positive().optional(),
  personalizationMode: personalizationModeSchema.optional(),
  personalization: z.string().trim().min(1).max(200).nullable().optional(),
});
export type CartItem = z.infer<typeof itemSchema>;
export type CartSelection = NonNullable<ReturnType<typeof getProductSelection>>;

export function cartItemKey(item: CartItem) {
  return JSON.stringify([
    item.productId,
    item.color,
    item.personalization || null,
    item.kitQuantity ?? null,
    item.personalizationMode ?? null,
  ]);
}

export function cartProductName({ product, kitQuantity, personalizationModeLabel }: CartSelection) {
  return [
    product.name,
    kitQuantity && `Kit com ${kitQuantity} ${kitQuantity === 1 ? "unidade" : "unidades"}`,
    personalizationModeLabel,
  ].filter(Boolean).join(" · ");
}

/** Shared validation; prices and product details always come from the catalog. */
export function parseCart(
  value: unknown,
  catalog?: ProductCatalog,
): CartItem[] | null {
  const parsed = z.array(itemSchema).max(MAX_CART_ITEMS).safeParse(value);
  if (!parsed.success) return null;
  const items = new Map<string, CartItem>();
  for (const input of parsed.data) {
    const selection = catalog
      ? getProductSelection(
          {
            ...input,
            personalization: input.personalization ?? undefined,
          },
          catalog,
        )
      : {
          ...input,
          colorKey: input.color,
          personalization: input.personalization || null,
        };
    if (!selection) return null;
    const item = {
      productId: selection.productId,
      color: selection.colorKey,
      quantity: selection.quantity,
      kitQuantity: selection.kitQuantity,
      personalizationMode: selection.personalizationMode,
      personalization: selection.personalization,
    };
    const key = cartItemKey(item);
    item.quantity += items.get(key)?.quantity ?? 0;
    if (
      item.quantity >
      Math.min(
        MAX_ITEM_QUANTITY,
        catalog?.[item.productId]?.maximumQuantity ?? MAX_ITEM_QUANTITY,
      )
    )
      return null;
    items.set(key, item);
  }
  return [...items.values()];
}

export function cartSelections(
  items: CartItem[],
  catalog: ProductCatalog,
): CartSelection[] {
  return items.map(
    (item) =>
      getProductSelection(
        {
          ...item,
          personalization: item.personalization ?? undefined,
        },
        catalog,
      )!,
  );
}

export function addCartItem(
  items: CartItem[],
  item: CartItem,
  catalog: ProductCatalog,
): CartItem[] {
  const incoming = parseCart([item], catalog)?.[0];
  if (!incoming)
    throw new Error("Confira as opções do produto, a quantidade e a personalização.");
  const key = cartItemKey(incoming);
  const existing = items.find((entry) => cartItemKey(entry) === key);
  const maximum = Math.min(MAX_ITEM_QUANTITY, catalog[incoming.productId].maximumQuantity);
  if (existing && existing.quantity + incoming.quantity > maximum) {
    throw new Error(
      `Você pode adicionar até ${maximum} ${incoming.kitQuantity ? "kits" : "unidades"} da mesma opção e personalização.`,
    );
  }
  if (!existing && items.length >= MAX_CART_ITEMS)
    throw new Error("Seu carrinho atingiu o limite de 30 itens diferentes.");
  return existing
    ? items.map((entry) =>
        cartItemKey(entry) === key
          ? { ...entry, quantity: entry.quantity + incoming.quantity }
          : entry,
      )
    : [...items, incoming];
}

export function checkoutItems(
  payload: {
    items?: unknown;
    productId?: unknown;
    color?: unknown;
    quantity?: unknown;
    kitQuantity?: unknown;
    personalizationMode?: unknown;
    personalization?: unknown;
  },
  catalog: ProductCatalog,
) {
  if (payload.items !== undefined) return parseCart(payload.items, catalog);
  return parseCart(
    [
      {
        productId: payload.productId,
        color: payload.color,
        quantity: payload.quantity,
        kitQuantity: payload.kitQuantity,
        personalizationMode: payload.personalizationMode,
        personalization: payload.personalization || null,
      },
    ],
    catalog,
  );
}
