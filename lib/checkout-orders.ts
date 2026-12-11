import "server-only";
import { and, between, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { getDb } from "../db";
import { coupons, orderItems, orders, orderTraffic, paymentAttempts, trafficVisits } from "../db/schema";
import { TRAFFIC_VISIT_MS } from "./traffic-sources";
import { canRetryPayment } from "./payment-types";
import { calculateDiscount, CouponError, couponCodeSchema, releaseOrderCoupon, reserveCoupon, type Coupon } from "./coupons";

type Database = Awaited<ReturnType<typeof getDb>>;
type Order = typeof orders.$inferInsert;
type Item = typeof orderItems.$inferInsert;

// Compare the purchase itself, not its generated IDs, dates or address-book label.
const purchaseFields = [
  "userId", "customerName", "customerEmail", "customerPhone", "customerDocument",
  "postalCode", "streetAddress", "addressNumber", "addressComplement", "neighborhood", "city", "state",
  "subtotalCents", "shippingCents", "shippingProvider", "shippingServiceId", "shippingCompanyId",
  "shippingDeliveryTimeDays",
] as const;
const purchaseKey = (order: Order) => JSON.stringify(purchaseFields.map(field => order[field] ?? null));
const itemsKey = (items: Item[]) => JSON.stringify(items.map(item => JSON.stringify([
  item.productId, item.productName, item.color, item.personalization || null,
  item.quantity, item.unitPriceCents, item.shippingPackageSnapshot ?? null,
])).sort());

export type CheckoutOrderResult =
  | { kind: "reused"; orderId: string; checkoutUrl: string }
  | { kind: "processing"; orderId: string }
  | { kind: "created"; orderId: string; discountCents: number; couponCode?: string; couponKind?: Coupon["kind"]; expiresAt: string | null };

export async function retryTransaction<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await write(); }
    catch (error) {
      let cause: unknown = error;
      let busy = false;
      while (cause && typeof cause === "object") {
        if ("code" in cause && String(cause.code).startsWith("SQLITE_BUSY")) busy = true;
        cause = "cause" in cause ? cause.cause : undefined;
      }
      if (!busy || attempt >= 5) throw error;
      await new Promise(resolve => setTimeout(resolve, 30 * 2 ** attempt));
    }
  }
}

export async function saveCheckoutPreference(db: Database, orderId: string, preferenceId: string, checkoutUrl: string) {
  await retryTransaction(() => db.transaction(async tx => {
    await tx.update(orders).set({
      mercadoPagoPreferenceId: preferenceId, checkoutUrl, updatedAt: new Date().toISOString(),
    }).where(eq(orders.id, orderId));
  }, { behavior: "immediate" }));
}

export async function createOrReuseCheckoutOrder(
  db: Database,
  draft: Order,
  items: Item[],
  rawCouponCode?: unknown,
  trafficVisitId?: unknown,
): Promise<CheckoutOrderResult> {
  if (!draft.userId) throw new Error("O pedido precisa de um cliente autenticado.");
  const shipping = { provider: draft.shippingProvider ?? null, priceCents: draft.shippingCents };
  let couponCode: string | null = null;
  if (rawCouponCode !== undefined && rawCouponCode !== "") {
    const parsed = couponCodeSchema.safeParse(rawCouponCode);
    if (!parsed.success) throw new CouponError("Código de cupom inválido.");
    couponCode = parsed.data;
  }

  // libSQL opens a write transaction (BEGIN IMMEDIATE). The lookup and insert
  // must share it: two instances cannot both decide to create the same order.
  // No payment/shipping network requests run while holding this transaction.
  return retryTransaction(() => db.transaction(async tx => {
    const candidates = await tx.select().from(orders).where(and(
      eq(orders.userId, draft.userId!),
      eq(orders.status, "pending"),
      eq(orders.subtotalCents, draft.subtotalCents),
      eq(orders.shippingCents, draft.shippingCents),
      eq(orders.checkoutMode, draft.checkoutMode ?? "redirect"),
    )).orderBy(desc(orders.createdAt));
    const expectedPurchase = purchaseKey(draft);
    const expectedItems = itemsKey(items);
    async function reuse(candidate: typeof orders.$inferSelect, result: CheckoutOrderResult) {
      // Consent is not purchase identity: changing the box must not create a
      // second payable order. Keep the first consent date on identical retries.
      const optedIn = draft.whatsappOptIn === true && Boolean(draft.whatsappOptInAt) && draft.whatsappOptInSource === "artgian_checkout_v1";
      if (candidate.whatsappOptIn !== optedIn || (optedIn && (!candidate.whatsappOptInAt || candidate.whatsappOptInSource !== draft.whatsappOptInSource))) {
        await tx.update(orders).set({
          whatsappOptIn: optedIn,
          whatsappOptInAt: optedIn ? draft.whatsappOptInAt : null,
          whatsappOptInSource: optedIn ? draft.whatsappOptInSource : null,
        }).where(eq(orders.id, candidate.id));
      }
      return result;
    }
    for (const candidate of candidates) {
      if ((candidate.couponCode || null) !== couponCode || purchaseKey(candidate) !== expectedPurchase) continue;
      if (candidate.couponReleasedAt) continue;
      if (candidate.totalCents !== candidate.subtotalCents + candidate.shippingCents - candidate.discountCents) continue;
      const existingItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, candidate.id));
      if (itemsKey(existingItems) !== expectedItems) continue;
      if (candidate.checkoutMode === "embedded") {
        const [attempt] = await tx.select().from(paymentAttempts).where(eq(paymentAttempts.orderId, candidate.id)).orderBy(desc(paymentAttempts.createdAt), desc(paymentAttempts.id)).limit(1);
        // An issued Pix/boleto or an uncertain charge survives the session/coupon
        // deadline. Always resume it instead of creating a second payable order.
        if (attempt && !canRetryPayment(attempt.status)) return reuse(candidate, { kind: "reused", orderId: candidate.id, checkoutUrl: `/comprar/pagamento?pedido=${candidate.id}` });
        if (candidate.paymentExpiresAt && candidate.paymentExpiresAt <= new Date().toISOString()) {
          await tx.update(orders).set({ status: "cancelled", updatedAt: new Date().toISOString() }).where(eq(orders.id, candidate.id));
          if (candidate.couponId) await releaseOrderCoupon(tx, candidate.id);
          continue;
        }
      }
      if (candidate.checkoutMode === "redirect" && candidate.couponKind === "shipping" &&
          candidate.paymentExpiresAt && candidate.paymentExpiresAt <= new Date().toISOString()) continue;
      if (couponCode) {
        if (!candidate.couponId) continue;
        const [coupon] = await tx.select().from(coupons).where(eq(coupons.id, candidate.couponId));
        const now = new Date().toISOString();
        if (!coupon || !coupon.active || coupon.code !== couponCode ||
          (coupon.startsAt && coupon.startsAt > now) || (coupon.expiresAt && coupon.expiresAt <= now) ||
          coupon.kind !== candidate.couponKind || (coupon.kind !== "shipping" && coupon.value !== candidate.couponValue)) continue;
        // This order already owns a reservation; maxUses must not reserve it again.
        try {
          if (calculateDiscount(coupon, draft.subtotalCents, shipping) !== candidate.discountCents) continue;
        } catch (error) {
          if (error instanceof CouponError) continue;
          throw error;
        }
      } else if (candidate.discountCents !== 0) continue;
      if (candidate.checkoutMode === "embedded") {
        return reuse(candidate, { kind: "reused", orderId: candidate.id, checkoutUrl: `/comprar/pagamento?pedido=${candidate.id}` });
      }
      if (candidate.checkoutUrl && candidate.mercadoPagoPreferenceId) {
        return reuse(candidate, { kind: "reused", orderId: candidate.id, checkoutUrl: candidate.checkoutUrl });
      }
      return reuse(candidate, { kind: "processing", orderId: candidate.id });
    }

    const reservation = couponCode ? await reserveCoupon(tx, couponCode, draft.subtotalCents, shipping) : null;
    const discountCents = reservation?.discountCents ?? 0;
    const coupon = reservation?.coupon;
    const paymentExpiresAt = draft.checkoutMode === "embedded" || coupon?.kind === "shipping"
      ? new Date(Math.min(Date.now() + 24 * 60 * 60 * 1000, coupon?.expiresAt ? Date.parse(coupon.expiresAt) : Infinity)).toISOString()
      : null;
    if (draft.shippingCents === 0 && discountCents === draft.subtotalCents)
      throw new CouponError("Este cupom cobre o pedido inteiro; não é possível criar um pagamento de R$ 0,00.");
    await tx.insert(orders).values({
      ...draft,
      status: "pending",
      discountCents,
      totalCents: draft.subtotalCents + draft.shippingCents - discountCents,
      paymentExpiresAt,
      ...(reservation ? {
        couponId: reservation.coupon.id,
        couponCode: reservation.coupon.code,
        couponKind: reservation.coupon.kind,
        couponValue: reservation.coupon.value,
      } : {}),
    });
    await tx.insert(orderItems).values(items);
    const visitId = z.uuidv4().safeParse(trafficVisitId);
    if (visitId.success) {
      const now = Date.now();
      await tx.insert(orderTraffic).select(
        tx.select({ orderId: sql<string>`${draft.id}`.as("order_id"), visitId: trafficVisits.id })
          .from(trafficVisits)
          .where(and(
            eq(trafficVisits.id, visitId.data),
            between(trafficVisits.createdAt, new Date(now - TRAFFIC_VISIT_MS).toISOString(), new Date(now).toISOString()),
          )),
      );
    }
    return {
      kind: "created", orderId: draft.id, discountCents,
      couponCode: coupon?.code, couponKind: coupon?.kind, expiresAt: paymentExpiresAt ?? coupon?.expiresAt ?? null,
    };
  }, { behavior: "immediate" }));
}
