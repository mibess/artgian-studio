import "server-only";
import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { getDb } from "../db";
import { orders, paymentAttempts } from "../db/schema";
import { retryTransaction } from "./checkout-orders";
import { releaseOrderCoupon } from "./coupons";
import { applyEmbeddedPayment } from "./embedded-payments";
import { getPayment, searchOrderPayments, type MercadoPagoPayment } from "./mercado-pago";
import { canRetryPayment } from "./payment-types";
import { applyRedirectPayment } from "./redirect-payments";

const DAY = 24 * 60 * 60 * 1000;
/** The legacy redirect checkout never set a payment deadline of its own. */
export const LEGACY_UNPAID_DAYS = 7;
/** An issued Pix or boleto follows Mercado Pago's own deadline; this is only a safety net for lost updates. */
export const ISSUED_PAYMENT_DAYS = 30;
/** Mercado Pago is still waiting for the buyer to pay an issued Pix or boleto. */
const waitingOnProvider = ["pending", "in_process", "authorized"];

type Candidate = {
  id: string;
  status: string;
  checkoutMode: string;
  couponKind: string | null;
  paymentExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  mercadoPagoStatus: string | null;
  mercadoPagoPaymentId: string | null;
};

type Attempt = Pick<typeof paymentAttempts.$inferSelect, "id" | "status" | "createdAt" | "providerPaymentId">;

const parseDbDate = (value: string) =>
  Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value);

function expired(order: Candidate, attempt: { status: string; createdAt: string } | undefined, now: number) {
  if (order.checkoutMode === "embedded") {
    if (!order.paymentExpiresAt || Date.parse(order.paymentExpiresAt) > now) return false;
    if (!attempt || canRetryPayment(attempt.status)) return true;
    // An issued Pix/boleto can still be paid; uncertain or settled charges are never closed here.
    return waitingOnProvider.includes(attempt.status) && parseDbDate(attempt.createdAt) <= now - ISSUED_PAYMENT_DAYS * DAY;
  }
  const age = now - parseDbDate(order.createdAt);
  if (order.mercadoPagoStatus && waitingOnProvider.includes(order.mercadoPagoStatus)) return age >= ISSUED_PAYMENT_DAYS * DAY;
  return age >= LEGACY_UNPAID_DAYS * DAY;
}

// An abandoned shipping promotion can be offered to another buyer only once the
// provider can no longer collect the first buyer's discounted payment.
async function shippingPaymentEnded(order: Candidate, attempt: Attempt | undefined, now: number) {
  if (!order.paymentExpiresAt || Date.parse(order.paymentExpiresAt) > now) return false;
  if (order.checkoutMode === "embedded") {
    if (!attempt || canRetryPayment(attempt.status)) return true;
    // sendAttempt may still replay this request with its original key for 23h.
    if (!attempt.providerPaymentId && parseDbDate(attempt.createdAt) > now - DAY) return false;
  }
  try {
    if (order.checkoutMode === "embedded" && attempt?.providerPaymentId) {
      const payment = await getPayment(attempt.providerPaymentId);
      if (payment.external_reference !== order.id || payment.metadata?.attempt_id !== attempt.id) return false;
      return await applyEmbeddedPayment(payment) && canRetryPayment(payment.status);
    }
    const payments = new Map<string, MercadoPagoPayment>();
    do {
      const offset = payments.size;
      const page = await searchOrderPayments(order.id, offset);
      for (const payment of page.results) payments.set(String(payment.id), payment);
      if (payments.size !== offset + page.results.length) return false;
      if (page.paging ? payments.size >= page.paging.total : page.results.length < 100) break;
      if (!page.results.length) return false;
    } while (true);
    if (order.mercadoPagoPaymentId && !payments.has(order.mercadoPagoPaymentId)) {
      payments.set(order.mercadoPagoPaymentId, await getPayment(order.mercadoPagoPaymentId));
    }
    for (const payment of payments.values()) {
      if (payment.external_reference !== order.id) return false;
      if (order.checkoutMode === "embedded" && payment.metadata?.attempt_id !== attempt?.id) continue;
      if (canRetryPayment(payment.status)) continue;
      if (order.checkoutMode === "embedded") await applyEmbeddedPayment(payment);
      else await applyRedirectPayment(payment);
      return false;
    }
    return true;
  } catch {
    // An unavailable provider cannot confirm that this reservation is safe to release.
    return false;
  }
}

/**
 * Cancels unpaid orders whose payment window is over and gives their coupon use back.
 * A payment approved later still marks the order as paid through the Mercado Pago webhook.
 */
export async function expireUnpaidOrders({ now = new Date(), userId }: { now?: Date; userId?: string } = {}) {
  const db = await getDb();
  const nowMs = now.getTime();
  const legacyCutoff = new Date(nowMs - LEGACY_UNPAID_DAYS * DAY).toISOString();
  const candidates: Candidate[] = await db.select({
    id: orders.id,
    status: orders.status,
    checkoutMode: orders.checkoutMode,
    couponKind: orders.couponKind,
    paymentExpiresAt: orders.paymentExpiresAt,
    createdAt: orders.createdAt,
    updatedAt: orders.updatedAt,
    mercadoPagoStatus: orders.mercadoPagoStatus,
    mercadoPagoPaymentId: orders.mercadoPagoPaymentId,
  }).from(orders).where(and(
    or(eq(orders.status, "pending"), and(eq(orders.status, "payment_setup_failed"), eq(orders.couponKind, "shipping"), isNull(orders.couponReleasedAt))),
    userId ? eq(orders.userId, userId) : undefined,
    or(
      lte(orders.paymentExpiresAt, now.toISOString()),
      and(isNull(orders.paymentExpiresAt), sql`julianday(${orders.createdAt}) <= julianday(${legacyCutoff})`),
    ),
  ));
  if (!candidates.length) return 0;

  const embeddedIds = candidates.filter(order => order.checkoutMode === "embedded").map(order => order.id);
  const attempts = embeddedIds.length
    ? await db.select({ id: paymentAttempts.id, orderId: paymentAttempts.orderId, status: paymentAttempts.status, createdAt: paymentAttempts.createdAt, providerPaymentId: paymentAttempts.providerPaymentId })
      .from(paymentAttempts).where(inArray(paymentAttempts.orderId, embeddedIds))
      .orderBy(desc(paymentAttempts.createdAt), desc(paymentAttempts.id))
    : [];
  const latestAttempt = new Map<string, Attempt>();
  for (const attempt of attempts) if (!latestAttempt.has(attempt.orderId)) latestAttempt.set(attempt.orderId, attempt);

  let count = 0;
  for (const order of candidates) {
    const attempt = latestAttempt.get(order.id);
    const shipping = order.couponKind === "shipping";
    const canExpire = shipping ? await shippingPaymentEnded(order, attempt, nowMs) : expired(order, attempt, nowMs);
    if (!canExpire) continue;
    const cancelled = await retryTransaction(() => db.transaction(async tx => {
      if (shipping && order.checkoutMode === "embedded") {
        const [latest] = await tx.select({ id: paymentAttempts.id, status: paymentAttempts.status }).from(paymentAttempts)
          .where(eq(paymentAttempts.orderId, order.id)).orderBy(desc(paymentAttempts.createdAt), desc(paymentAttempts.id)).limit(1);
        if (latest?.id !== attempt?.id || (latest && latest.status !== attempt?.status && !canRetryPayment(latest.status))) return false;
      }
      // A webhook can approve the order while its provider status is being checked.
      const [row] = await tx.update(orders).set({ status: "cancelled", updatedAt: now.toISOString() })
        .where(and(eq(orders.id, order.id), eq(orders.status, order.status),
          shipping && order.checkoutMode === "redirect" ? eq(orders.updatedAt, order.updatedAt) : undefined))
        .returning({ id: orders.id });
      if (row) await releaseOrderCoupon(tx, order.id);
      return Boolean(row);
    }, { behavior: "immediate" }));
    if (cancelled) count++;
  }
  return count;
}

/** Page loads call this so nobody sees an expired order as payable; a failure must not break the page. */
export async function expireUnpaidOrdersQuietly(options?: { userId?: string }) {
  try {
    return await expireUnpaidOrders(options);
  } catch (error) {
    console.error("Falha ao expirar pedidos não pagos.", error);
    return 0;
  }
}
