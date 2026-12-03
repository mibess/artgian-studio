"use client";
import { formatBrl, getKitOffer, type Product } from "../../lib/catalog";
import { useProductOptions } from "./ProductOptions";
export function ProductPrice({ product }: { product: Product }) {
  const { kit, variant, personalizationMode } = useProductOptions();
  if (product.pricingType === "quote") return <>Sob orçamento</>;
  if (product.pricingType === "from")
    return <>A partir de {formatBrl(product.priceFromCents || 0)}</>;
  if (kit) return <span aria-live="polite">{formatBrl(getKitOffer(kit, personalizationMode).priceCents)} <small className="text-base">por kit</small></span>;
  return <>{formatBrl(variant?.priceCents ?? product.basePriceCents ?? 0)}</>;
}
