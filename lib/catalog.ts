export type ShippingPackage = {
  widthCm: number;
  heightCm: number;
  lengthCm: number;
  weightKg: number;
};
export type ProductKit = {
  /** Number of pieces in one packaged kit. */
  quantity: number;
  priceCents: number;
  shippingPackage: ShippingPackage;
};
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
export function getProductSelection(
  input: {
    productId?: string;
    color?: string;
    quantity?: number | string;
    kitQuantity?: number;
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
  if (!product.customizable && input.personalization?.trim()) return null;
  const text = product.customizable ? input.personalization?.trim() || "" : "";
  if (
    product.customizable &&
    ((product.personalization.required && !text) ||
      text.length > product.personalization.maxLength)
  )
    return null;
  const unitPriceCents = kit?.priceCents ?? variant.priceCents ?? product.basePriceCents;
  if (unitPriceCents === null) return null;
  return {
    productId: product.id,
    product: {
      ...product,
      unitPriceCents,
      shippingPackage: kit?.shippingPackage ?? product.shippingPackage,
      image: variant.image || product.image,
    },
    quantity: parsedQuantity,
    kitQuantity: kit?.quantity,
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
