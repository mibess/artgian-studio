export class MercadoPagoRequestError extends Error {
  public readonly code?: string;
  public readonly causeCodes: string[] = [];
  constructor(
    public status: number,
    detail: string,
  ) {
    super(`Mercado Pago respondeu ${status}: ${detail.slice(0, 500)}`);
    const safeCode = (value: unknown) => typeof value === "number" || typeof value === "string" && /^[a-zA-Z0-9_.-]{1,100}$/.test(value) ? String(value) : undefined;
    try {
      const body = JSON.parse(detail);
      this.code = safeCode(body.error);
      if (Array.isArray(body.cause)) this.causeCodes = body.cause.map((cause: { code?: unknown }) => safeCode(cause.code)).filter((code: string | undefined): code is string => Boolean(code));
    } catch { /* Provider bodies are not always JSON. Never log their raw contents. */ }
  }
  get definitelyNotCreated() {
    return [400, 401, 403, 404, 422].includes(this.status);
  }
}

const API_BASE_URL = "https://api.mercadopago.com";

export type MercadoPagoPreference = {
  id: string;
  init_point: string;
  sandbox_init_point?: string;
};

export type MercadoPagoPayment = {
  id: number;
  status: string;
  status_detail?: string;
  external_reference?: string;
  transaction_amount: number;
  shipping_amount?: number;
  transaction_details?: {
    total_paid_amount?: number;
    external_resource_url?: string;
  };
  currency_id: string;
  date_last_updated?: string;
  payment_method_id?: string;
  payment_type_id?: string;
  date_of_expiration?: string;
  metadata?: { attempt_id?: string };
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string } };
  barcode?: { content?: string };
  three_ds_info?: { external_resource_url?: string; creq?: string };
};

export async function getEnvironmentVariable(name: string) {
  return process.env[name]?.trim() || undefined;
}

async function getRequiredEnv(name: string) {
  const value = await getEnvironmentVariable(name);
  if (!value) {
    throw new Error(`A variável ${name} não está configurada.`);
  }
  return value;
}

async function getAccessToken() {
  return getRequiredEnv("MERCADO_PAGO_ACCESS_TOKEN");
}

async function mercadoPagoRequest<T>(
  pathname: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${pathname}`, {
    ...init,
    cache: "no-store",
    signal: init.signal ?? AbortSignal.timeout(20_000),
    headers: {
      Authorization: `Bearer ${await getAccessToken()}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new MercadoPagoRequestError(response.status, detail);
  }

  return (await response.json()) as T;
}

export async function createCheckoutPreference(input: {
  orderId: string;
  discountCents?: number;
  couponKind?: string | null;
  couponCode?: string;
  expiresAt?: string | null;
  items: {
    productId: string;
    productName: string;
    color: string;
    personalization: string | null;
    quantity: number;
    unitPriceCents: number;
  }[];
  shippingCents: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  postalCode: string;
  streetAddress: string;
  addressNumber: string;
  appUrl: string;
}) {
  const subtotal = input.items.reduce(
    (sum, item) => sum + item.quantity * item.unitPriceCents,
    0,
  );
  const discount = input.discountCents ?? 0;
  const freeShipping = input.couponKind === "shipping";
  if (!Number.isSafeInteger(discount) || discount < 0 ||
      (freeShipping ? discount !== input.shippingCents : discount > subtotal))
    throw new Error("Desconto inválido para o pagamento.");
  const productDiscount = freeShipping ? 0 : discount;
  const payableShipping = freeShipping ? 0 : input.shippingCents;
  // Allocate in integer cents, splitting units when a line cannot divide evenly.
  let accumulated = 0;
  let allocated = 0;
  const pricedItems = input.items.flatMap((item) => {
    accumulated += item.unitPriceCents * item.quantity;
    const target = Math.floor((accumulated * productDiscount) / subtotal);
    const lineTotal =
      item.unitPriceCents * item.quantity - (target - allocated);
    allocated = target;
    const unitPriceCents = Math.floor(lineTotal / item.quantity);
    const remainder = lineTotal % item.quantity;
    return [
      { ...item, unitPriceCents, quantity: item.quantity - remainder },
      { ...item, unitPriceCents: unitPriceCents + 1, quantity: remainder },
    ].filter((row) => row.quantity > 0 && row.unitPriceCents > 0);
  });
  const shippingOnly = pricedItems.length === 0;
  if (shippingOnly)
    pricedItems.push({
      productId: `shipping-${input.orderId}`,
      productName: "Entrega do pedido — produtos com desconto integral",
      color: "",
      personalization: null,
      quantity: 1,
      unitPriceCents: payableShipping,
    });
  const preference = await mercadoPagoRequest<MercadoPagoPreference>(
    "/checkout/preferences",
    {
      method: "POST",
      headers: {
        "X-Idempotency-Key": input.orderId,
      },
      body: JSON.stringify({
        items: pricedItems.map((item) => ({
          id: item.productId,
          title: item.productName,
          description: [
            item.color,
            item.personalization
              ? `Personalização: ${item.personalization}`
              : null,
          ]
            .filter(Boolean)
            .join(" · "),
          currency_id: "BRL",
          quantity: item.quantity,
          unit_price: item.unitPriceCents / 100,
        })),
        shipments: {
          cost: shippingOnly ? 0 : payableShipping / 100,
          mode: "not_specified",
        },
        payer: {
          name: input.customerName,
          email: input.customerEmail,
          phone: {
            number: input.customerPhone,
          },
          address: {
            zip_code: input.postalCode,
            street_name: input.streetAddress,
            street_number: input.addressNumber,
          },
        },
        external_reference: input.orderId,
        metadata: {
          order_id: input.orderId,
          discount_cents: discount,
          coupon_code: input.couponCode,
        },
        back_urls: {
          success: `${input.appUrl}/comprar/sucesso?pedido=${input.orderId}`,
          pending: `${input.appUrl}/comprar/pendente?pedido=${input.orderId}`,
          failure: `${input.appUrl}/comprar/falha?pedido=${input.orderId}`,
        },
        ...(input.expiresAt
          ? { expires: true, expiration_date_to: input.expiresAt }
          : {}),
        auto_return: "approved",
        notification_url: `${input.appUrl}/api/mercado-pago/webhook`,
        statement_descriptor: "ARTGIAN STUDIO",
      }),
    },
  );

  const environment =
    (await getEnvironmentVariable("MERCADO_PAGO_ENVIRONMENT")) ?? "test";
  const checkoutUrl =
    environment === "production"
      ? preference.init_point
      : (preference.sandbox_init_point ?? preference.init_point);

  return { preference, checkoutUrl };
}

export function getPayment(paymentId: string) {
  return mercadoPagoRequest<MercadoPagoPayment>(
    `/v1/payments/${encodeURIComponent(paymentId)}`,
  );
}

export function createPayment(body: Record<string, unknown>, idempotencyKey: string, deviceId?: string | null) {
  return mercadoPagoRequest<MercadoPagoPayment>("/v1/payments", {
    method: "POST",
    headers: { "X-Idempotency-Key": idempotencyKey, ...(deviceId ? { "X-meli-session-id": deviceId } : {}) },
    body: JSON.stringify(body),
  });
}

export function searchOrderPayments(orderId: string, offset = 0) {
  return mercadoPagoRequest<{ results: MercadoPagoPayment[]; paging?: { total: number } }>(
    `/v1/payments/search?external_reference=${encodeURIComponent(orderId)}&sort=date_created&criteria=desc&limit=100${offset ? `&offset=${offset}` : ""}`,
  );
}

export function getPaymentMethods() {
  return mercadoPagoRequest<{ id: string; payment_type_id: string; status: string }[]>("/v1/payment_methods");
}

function timingSafeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;

  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function validateWebhookSignature(input: {
  xSignature: string | null;
  xRequestId: string | null;
  dataId: string;
}) {
  const secret = await getRequiredEnv("MERCADO_PAGO_WEBHOOK_SECRET");
  if (!input.xSignature || !input.xRequestId) return false;

  const signatureParts = Object.fromEntries(
    input.xSignature.split(",").map((part) => {
      const [key, value] = part.trim().split("=", 2);
      return [key, value];
    }),
  );
  const timestamp = signatureParts.ts;
  const receivedHash = signatureParts.v1;
  if (!timestamp || !receivedHash) return false;

  const manifest = `id:${input.dataId.toLowerCase()};request-id:${input.xRequestId};ts:${timestamp};`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(manifest),
  );
  const expectedHash = Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  return timingSafeEqual(expectedHash, receivedHash);
}

export function mapPaymentStatus(status: string) {
  switch (status) {
    case "approved":
      return "paid";
    case "rejected":
      return "rejected";
    case "cancelled":
      return "cancelled";
    case "refunded":
      return "refunded";
    case "charged_back":
      return "charged_back";
    default:
      return "pending";
  }
}
