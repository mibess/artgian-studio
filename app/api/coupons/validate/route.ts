import { getProductCatalog } from "../../../../lib/products/repository";
import { requestOrigin } from "../../../../lib/request-origin";
import { getDb } from "../../../../db";
import { getCustomerSession } from "../../../../lib/auth";
import { cartSelections, checkoutItems } from "../../../../lib/cart";
import { normalizePostalCode, quoteCartShipping, ShippingConfigurationError, ShippingProviderError } from "../../../../lib/shipping";
import {
  CouponError,
  couponErrorResponse,
  quoteCoupon,
} from "../../../../lib/coupons";

class ShippingQuoteChanged extends Error {}

export async function POST(request: Request) {
  let validatingShipping = false;
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== requestOrigin(request)
    )
      throw new CouponError("Origem inválida.", 403);
    if (!(await getCustomerSession(request.headers)))
      throw new CouponError("Entre na sua conta para aplicar um cupom.", 401);
    const body = await request.json();
    if (!body || typeof body !== "object")
      throw new CouponError("Carrinho inválido.");
    const catalog = await getProductCatalog();
    const items = checkoutItems(body, catalog);
    if (!items?.length) throw new CouponError("Carrinho inválido.");
    const subtotalCents = cartSelections(items, catalog).reduce(
      (sum, item) => sum + item.subtotalCents,
      0,
    );
    const { coupon, discountCents } = await quoteCoupon(
      await getDb(),
      body.code,
      subtotalCents,
      undefined,
      async () => {
        validatingShipping = true;
        const postalCode = normalizePostalCode(body.postalCode);
        if (postalCode.length !== 8 || typeof body.shippingServiceId !== "string" || !body.shippingServiceId)
          return undefined;

        const quote = await quoteCartShipping(items, postalCode, catalog);
        const selected = quote.options.find(option => option.serviceId === body.shippingServiceId);
        if (!selected || (body.shippingPriceCents !== undefined && selected.priceCents !== body.shippingPriceCents))
          throw new ShippingQuoteChanged("A cotação da entrega mudou. Calcule novamente para aplicar o cupom.");
        return { provider: quote.provider, priceCents: selected.priceCents };
      },
    );
    return Response.json(
      {
        code: coupon.code,
        kind: coupon.kind,
        discountCents,
        subtotalCents,
        expiresAt: coupon.expiresAt,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof ShippingQuoteChanged)
      return Response.json({ error: error.message, kind: "shipping", code: "SHIPPING_REQUOTE_REQUIRED" }, { status: 409 });
    if (validatingShipping && error instanceof CouponError)
      return Response.json({ error: error.message, kind: "shipping" }, { status: error.status });
    if (error instanceof ShippingConfigurationError || error instanceof ShippingProviderError)
      return couponErrorResponse(new CouponError("Não foi possível confirmar o valor da entrega. Tente novamente.", 503));
    return couponErrorResponse(error);
  }
}
