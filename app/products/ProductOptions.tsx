"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { PersonalizationMode, Product, ProductKit, ProductVariant } from "../../lib/catalog";

type ProductOptions = {
  variant?: ProductVariant;
  kit?: ProductKit;
  setColor: (color: string) => void;
  setKitQuantity: (quantity: number) => void;
  personalizationMode?: PersonalizationMode;
  setPersonalizationMode: (mode: PersonalizationMode) => void;
};

const Context = createContext<ProductOptions | null>(null);

export function ProductOptionsProvider({ product, children }: { product: Product; children: ReactNode }) {
  const [color, setColor] = useState(product.variants[0]?.key);
  const [kitQuantity, setKitQuantity] = useState(product.kits?.[0]?.quantity);
  const [mode, setPersonalizationMode] = useState<PersonalizationMode>("standard");
  const variant = product.variants.find(option => option.key === color) ?? product.variants[0];
  const kit = product.kits?.find(option => option.quantity === kitQuantity) ?? product.kits?.[0];

  const personalizationMode = product.personalization.kitOptions ? mode : undefined;
  return (
    <Context.Provider value={{ variant, kit, setColor, setKitQuantity, personalizationMode, setPersonalizationMode }}>
      {children}
    </Context.Provider>
  );
}

export function useProductOptions() {
  const options = useContext(Context);
  if (!options) throw new Error("As opções precisam da página do produto.");
  return options;
}
