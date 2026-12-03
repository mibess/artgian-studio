import { useId } from "react";
import type { ProductKit, ShippingPackage, Storefront } from "../../../../lib/catalog";

const fields = [
  { key: "lengthCm", label: "Comprimento (cm)", hint: "Lado mais longo da base da caixa." },
  { key: "widthCm", label: "Largura (cm)", hint: "Lado mais curto da base da caixa." },
  { key: "heightCm", label: "Altura (cm)", hint: "Da base até o topo da caixa." },
  { key: "weightKg", label: "Peso total (kg)", hint: "Pese o pacote com o produto, a caixa e a proteção." },
] as const;

const numberFormat = new Intl.NumberFormat("pt-BR", {
  useGrouping: false,
  maximumSignificantDigits: 21,
});
export const fieldClass =
  "mt-1.5 w-full rounded-xl border border-[#dcded9] bg-white px-3 py-2.5 text-sm text-[#193244] outline-none focus:border-[#ee6e4f]";

type PackageFields = Record<keyof ShippingPackage, string>;
export type KitFields = {
  quantity: string;
  price: string;
  shippingPackage: PackageFields;
  personalizedPrice: string;
  personalizedPackage?: PackageFields;
};

export function packageFields(pkg?: ShippingPackage): PackageFields {
  const values = { lengthCm: "", widthCm: "", heightCm: "", weightKg: "" };
  if (pkg) {
    for (const { key } of fields) values[key] = numberFormat.format(pkg[key]);
  }
  return values;
}

export function kitFields(kit?: ProductKit): KitFields {
  return {
    quantity: kit ? String(kit.quantity) : "",
    price: kit ? (kit.priceCents / 100).toFixed(2).replace(".", ",") : "",
    shippingPackage: packageFields(kit?.shippingPackage),
    personalizedPrice: kit?.personalized ? (kit.personalized.priceCents / 100).toFixed(2).replace(".", ",") : "",
    personalizedPackage: kit?.personalized?.shippingPackage ? packageFields(kit.personalized.shippingPackage) : undefined,
  };
}

export function parsePackage(values: PackageFields, context = ""): ShippingPackage {
  const result = { lengthCm: 0, widthCm: 0, heightCm: 0, weightKg: 0 };
  for (const { key, label } of fields) {
    const text = values[key].trim();
    const value = Number(text.replace(",", "."));
    if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(text) || !Number.isFinite(value) || value <= 0) {
      throw new Error(`Informe um valor maior que zero no campo “${label}”${context}. Use vírgula ou ponto para os decimais.`);
    }
    result[key] = value;
  }
  return result;
}

function parsePrice(value: string, context: string) {
  const price = value.trim();
  const priceCents = Math.round(Number(price.replace(",", ".")) * 100);
  if (!/^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(price) || !Number.isSafeInteger(priceCents) || priceCents < 1) {
    throw new Error(`Informe um preço total maior que zero e com até duas casas decimais para ${context}.`);
  }
  return priceCents;
}

export function parseKits(rows: KitFields[], options: Storefront["personalization"]["kitOptions"]): ProductKit[] {
  const quantities = new Set<number>();
  return rows.map((row, index) => {
    const quantity = Number(row.quantity.trim());
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error(`Informe a quantidade de peças do kit ${index + 1} em números inteiros maiores que zero.`);
    }
    if (quantities.has(quantity)) throw new Error(`Já existe um kit com ${quantity} peças. Use uma quantidade diferente para cada kit.`);
    quantities.add(quantity);
    const kitName = `kit de ${quantity} peças`;
    const standardName = options ? `${kitName} (${options.standardLabel})` : kitName;
    const kit: ProductKit = {
      quantity,
      priceCents: parsePrice(row.price, `o ${standardName}`),
      shippingPackage: parsePackage(row.shippingPackage, ` do ${standardName}`),
    };
    if (options) {
      const name = `${kitName} (${options.personalizedLabel})`;
      kit.personalized = { priceCents: parsePrice(row.personalizedPrice, `o ${name}`) };
      if (row.personalizedPackage) {
        kit.personalized.shippingPackage = parsePackage(row.personalizedPackage, ` do ${name}`);
      }
    }
    return kit;
  });
}

export function ProductPackageFields({ values, onChange, showHints = false }: {
  values: PackageFields;
  onChange: (values: PackageFields) => void;
  showHints?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map(({ key, label, hint }) => (
        <div key={key}>
          <label htmlFor={id + key} className="block text-xs font-semibold text-[#526873]">{label}</label>
          <input
            id={id + key}
            type="text"
            inputMode="decimal"
            className={fieldClass}
            value={values[key]}
            onChange={(event) => onChange({ ...values, [key]: event.target.value })}
            aria-describedby={showHints ? `${id}${key}-hint shipping-package-help` : undefined}
          />
          {showHints && <p id={`${id}${key}-hint`} className="mt-1.5 text-xs text-[#526873]">{hint}</p>}
        </div>
      ))}
    </div>
  );
}
