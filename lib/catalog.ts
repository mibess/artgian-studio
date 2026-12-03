export type ShippingPackage = {
  widthCm: number;
  heightCm: number;
  lengthCm: number;
  weightKg: number;
};
export const PERSONALIZATION_MODES = ["standard", "personalized"] as const;
export type PersonalizationMode = (typeof PERSONALIZATION_MODES)[number];
export type ProductKit = {
  /** Number of pieces in one packaged kit. */
  quantity: number;
  priceCents: number;
  shippingPackage: ShippingPackage;
  personalized?: { priceCents: number; shippingPackage?: ShippingPackage };
};
export function getKitPrices(kit: ProductKit) {
  return kit.personalized ? [kit.priceCents, kit.personalized.priceCents] : [kit.priceCents];
}
export function getKitOffer(kit: ProductKit, mode: PersonalizationMode = "standard") {
  const offer = mode === "personalized" ? kit.personalized : undefined;
  return {
    priceCents: offer?.priceCents ?? kit.priceCents,
    shippingPackage: offer?.shippingPackage ?? kit.shippingPackage,
  };
}
export type ProductFulfillment = {
  readyToShip: boolean;
  /** Maximum business days between payment confirmation and dispatch. */
  preparationDays: number;
};
export type ProductTechnicalDetail = {
  label: string;
  value: string;
};
export type ProductVariant = {
  key: string;
  name: string;
  swatches: string[];
  image: string;
  priceCents: number | null;
};
export type ProductPresentation = {
  template:
    | "standard"
    | "kit-dia-dos-pais"
    | "bandeja-aurora"
    | "organizador-arco"
    | "porta-palhetas-solo"
    | "porta-incenso-samurai"
    | "suporte-pocket";
  accent: string;
  background: string;
  imageAspect?: "square";
  copy: Record<string, { label: string; value: string }>;
  media: { src: string; alt: string }[];
  features: string[][];
  specifications: string[][];
  contactUrl: string;
  sections: { title: string; text: string; image: string }[];
};
export type Storefront = {
  slug: string;
  listed: boolean;
  featured: boolean;
  purchasable: boolean;
  variants: ProductVariant[];
  kits?: ProductKit[];
  shippingPackage: ShippingPackage | null;
  fulfillment?: ProductFulfillment | null;
  technicalDetails?: ProductTechnicalDetail[];
  personalization: {
    enabled: boolean;
    required: boolean;
    maxLength: number;
    label: string;
    kitOptions?: { standardLabel: string; personalizedLabel: string } | null;
  };
  presentation: ProductPresentation;
  seoTitle: string;
  seoDescription: string;
};
export type Product = {
  id: string;
  recordId: string;
  name: string;
  category: string;
  description: string;
  href: string;
  image: string;
  alt: string;
  unitPriceCents: number;
  basePriceCents: number | null;
  priceFromCents: number | null;
  pricingType: string;
  active: boolean;
  productionTime: string | null;
  fulfillment?: ProductFulfillment | null;
  technicalDetails?: ProductTechnicalDetail[];
  variants: ProductVariant[];
  kits?: ProductKit[];
  shippingPackage: ShippingPackage | null;
  customizable: boolean;
  personalization: Storefront["personalization"];
  listed: boolean;
  featured: boolean;
  purchasable: boolean;
  presentation: ProductPresentation;
  seoTitle: string;
  seoDescription: string;
  minimumQuantity: number;
  maximumQuantity: number;
};
export type ProductCatalog = Record<string, Product>;
export type ProductId = string;
export function isProductId(value: string, catalog: ProductCatalog): boolean {
  return Object.hasOwn(catalog, value);
}
export function getPersonalizationRules(product: Product, mode?: PersonalizationMode) {
  if (mode) return { acceptsText: mode === "personalized", requiresText: mode === "personalized" };
  return { acceptsText: product.customizable, requiresText: product.personalization.required };
}
export function getProductSelection(
  input: {
    productId?: string;
    color?: string;
    quantity?: number | string;
    kitQuantity?: number;
    personalizationMode?: PersonalizationMode;
    personalization?: string;
  },
  catalog: ProductCatalog,
) {
  const product =
    input.productId && Object.hasOwn(catalog, input.productId)
      ? catalog[input.productId]
      : null;
  if (
    !product ||
    !product.active ||
    !product.purchasable ||
    product.pricingType !== "fixed"
  )
    return null;
  const parsedQuantity = Number(input.quantity ?? product.minimumQuantity);
  if (
    !Number.isInteger(parsedQuantity) ||
    parsedQuantity < product.minimumQuantity ||
    parsedQuantity > product.maximumQuantity
  )
    return null;
  const variant = product.variants.find(
    (v) => v.key === (input.color?.trim() || product.variants[0]?.key),
  );
  if (!variant) return null;
  const kit = product.kits?.find((option) => option.quantity === input.kitQuantity);
  if (!kit && (product.kits?.length || input.kitQuantity !== undefined)) return null;
  if (!kit && product.basePriceCents === null) return null;
  const options = product.personalization.kitOptions;
  const mode = input.personalizationMode;
  if (options) {
    if (!kit?.personalized || (mode !== "standard" && mode !== "personalized")) return null;
  } else if (mode !== undefined) return null;

  const text = input.personalization?.trim() || "";
  const { acceptsText, requiresText } = getPersonalizationRules(product, mode);
  if ((!acceptsText && text) || (requiresText && !text) || text.length > product.personalization.maxLength) return null;
  const offer = kit && getKitOffer(kit, mode);
  const unitPriceCents = offer?.priceCents ?? variant.priceCents ?? product.basePriceCents;
  if (unitPriceCents === null) return null;
  return {
    productId: product.id,
    product: {
      ...product,
      unitPriceCents,
      shippingPackage: offer?.shippingPackage ?? product.shippingPackage,
      image: variant.image || product.image,
    },
    quantity: parsedQuantity,
    kitQuantity: kit?.quantity,
    personalizationMode: mode,
    personalizationModeLabel: mode === "personalized" ? options?.personalizedLabel : options?.standardLabel,
    color: variant.name,
    colorKey: variant.key,
    personalization: text || null,
    subtotalCents: unitPriceCents * parsedQuantity,
  };
}
export function formatBrl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}
