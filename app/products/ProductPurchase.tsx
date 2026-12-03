"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Product } from "../../lib/catalog";
import { getPersonalizationRules, getProductSelection, PERSONALIZATION_MODES } from "../../lib/catalog";
import AddToCartButton from "../components/AddToCartButton";
import { announceProductColor } from "../components/ProductColorImage";
import ProductDelivery from "./ProductDelivery";
import { useProductOptions } from "./ProductOptions";
export default function ProductPurchase({ product }: { product: Product }) {
  const { variant, kit, setColor, setKitQuantity, personalizationMode, setPersonalizationMode } = useProductOptions();
  const color = variant?.key ?? "";
  const [quantity, setQuantity] = useState(product.minimumQuantity);
  const [name, setName] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  if (!product.active)
    return (
      <p className="mt-8 rounded-xl bg-white/60 p-5">
        Este produto está indisponível no momento.
      </p>
    );
  if (!product.purchasable || product.pricingType !== "fixed")
    return (
      <div className="mt-8">
        <p>
          Produto sob orçamento. Confirme as opções e a produção com a Artgian.
        </p>
        {product.presentation.contactUrl && (
          <a
            href={product.presentation.contactUrl}
            className="mt-5 inline-flex rounded-full bg-current/10 px-6 py-4 font-semibold"
          >
            Solicitar orçamento →
          </a>
        )}
      </div>
    );
  const options = product.personalization.kitOptions;
  const { acceptsText, requiresText } = getPersonalizationRules(product, personalizationMode);
  const item = {
    productId: product.id,
    color,
    quantity,
    ...(kit && { kitQuantity: kit.quantity }),
    ...(personalizationMode && { personalizationMode }),
    personalization: acceptsText ? name.trim() || null : null,
  };
  const valid = Boolean(
    getProductSelection(
      { ...item, personalization: item.personalization ?? undefined },
      { [product.id]: product },
    ),
  );
  function buy() {
    if (!valid) return;
    const query = new URLSearchParams({
      produto: product.id,
      cor: color,
      quantidade: String(quantity),
    });
    if (kit) query.set("kit", String(kit.quantity));
    if (personalizationMode) query.set("modalidade", personalizationMode);
    if (item.personalization) query.set("personalizacao", item.personalization);
    startTransition(() => router.push(`/comprar?${query}`));
  }
  return (
    <div className="mt-9">
      {kit && (
        <fieldset className="mb-6">
          <legend className="mb-2 text-sm font-semibold">Unidades por kit</legend>
          <div className="flex flex-wrap gap-2">
            {product.kits?.map(option => (
              <label key={option.quantity} className="relative">
                <input
                  type="radio"
                  name="unidades-por-kit"
                  value={option.quantity}
                  checked={kit.quantity === option.quantity}
                  onChange={() => setKitQuantity(option.quantity)}
                  className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
                <span className="flex min-h-11 min-w-14 items-center justify-center rounded-lg border border-current/25 bg-white/70 px-3 text-sm font-semibold tabular-nums peer-checked:border-[#193244] peer-checked:bg-[#193244] peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#193244]">
                  {option.quantity}
                  <span className="sr-only"> {option.quantity === 1 ? "unidade" : "unidades"}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {options && (
        <fieldset className="mb-6">
          <legend className="mb-2 text-sm font-semibold">Modelo</legend>
          <div className="flex flex-wrap gap-2">
            {PERSONALIZATION_MODES.map(mode => (
              <label
                key={mode}
                className={`flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold ${personalizationMode === mode ? "border-current bg-white shadow-sm" : "border-current/20 bg-white/40"}`}
              >
                <input
                  type="radio"
                  name="modalidade"
                  checked={personalizationMode === mode}
                  value={mode}
                  onChange={() => setPersonalizationMode(mode)}
                  className="accent-[#193244]"
                />
                {mode === "standard" ? options.standardLabel : options.personalizedLabel}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <ProductDelivery product={product} item={item} valid={valid} />
      {acceptsText && (
        <label className="mb-6 block text-sm font-semibold">
          {product.personalization.label}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={product.personalization.maxLength}
            required={requiresText}
            placeholder="Seu Nome"
            className="mt-3 h-12 w-full rounded-xl border border-current/20 bg-white/60 px-4"
          />
          <span className="mt-2 block text-xs font-normal opacity-65">
            Até {product.personalization.maxLength} caracteres.
          </span>
        </label>
      )}
      <fieldset>
        <legend className="text-[.65rem] font-bold uppercase tracking-[.2em] opacity-65">
          {product.variants.some((v) => v.swatches.length > 1)
            ? "Escolha a combinação"
            : "Escolha a cor"}
        </legend>
        <div className="mt-4 flex flex-wrap gap-3">
          {product.variants.map((v) => (
            <label
              key={v.key}
              className={`flex cursor-pointer items-center gap-2 rounded-full border py-2 pl-2 pr-4 ${color === v.key ? "border-current bg-white shadow-sm" : "border-current/15 bg-white/35"}`}
            >
              <input
                type="radio"
                name="cor"
                value={v.key}
                checked={color === v.key}
                onChange={() => {
                  setColor(v.key);
                  announceProductColor(product.id, v.key);
                }}
                className="sr-only"
              />
              <span
                className="flex size-6 overflow-hidden rounded-full border border-black/10"
                aria-hidden="true"
              >
                {v.swatches.map((c, i) => (
                  <i
                    key={i}
                    className="h-full flex-1"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </span>
              <span className="text-xs font-semibold">{v.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <div className="flex h-14 items-center justify-between rounded-full border border-current/20 bg-white/45 px-2 sm:w-36">
          <button
            type="button"
            aria-label="Diminuir quantidade"
            disabled={quantity <= product.minimumQuantity}
            onClick={() => setQuantity((q) => q - 1)}
            className="size-10 text-xl disabled:opacity-30"
          >
            −
          </button>
          <output aria-live="polite" className="whitespace-nowrap font-semibold">
            {quantity}{kit && (quantity === 1 ? " kit" : " kits")}
          </output>
          <button
            type="button"
            aria-label="Aumentar quantidade"
            disabled={quantity >= product.maximumQuantity}
            onClick={() => setQuantity((q) => q + 1)}
            className="size-10 text-xl disabled:opacity-30"
          >
            +
          </button>
        </div>
        <button
          type="button"
          onClick={buy}
          disabled={!valid || pending}
          aria-busy={pending}
          className="flex h-14 items-center justify-between rounded-full bg-[#193244] px-6 font-semibold text-white shadow-lg disabled:opacity-45 sm:flex-1"
        >
          {pending
            ? "Abrindo checkout…"
            : acceptsText
              ? "Comprar personalizado"
              : "Comprar agora"}
          <span aria-hidden="true">→</span>
        </button>
      </div>
      <AddToCartButton key={`${kit?.quantity ?? ""}-${personalizationMode ?? ""}`} item={item} disabled={!valid} />
    </div>
  );
}
