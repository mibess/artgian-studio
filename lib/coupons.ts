import "server-only";
import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { and, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db";
import {
  couponIssuances,
  couponRateLimits,
  coupons,
  orders,
} from "../db/schema";

type Database = Awaited<ReturnType<typeof getDb>>;
export type CouponTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];
export type Coupon = typeof coupons.$inferSelect;
type ShippingQuote = { provider: string | null; priceCents: number };
export class CouponError extends Error {
  constructor(
    message: string,
    public status = 400,
    public retryAfter?: number,
  ) {
    super(message);
  }
}
export const MAX_DISCOUNT_CENTS = 10_000;
export const GAME_MIN_SUBTOTAL_CENTS = 10_000;
const GAME_DISCOUNT_BUCKETS = 100;
const FIXED_GAME_CODE_PREFIX = "GAME-FIXED-";

export function drawGameDiscount(
  randomBucket = randomInt(GAME_DISCOUNT_BUCKETS),
) {
  if (
    !Number.isSafeInteger(randomBucket) ||
    randomBucket < 0 ||
    randomBucket >= GAME_DISCOUNT_BUCKETS
  )
    throw new RangeError("O sorteio do desconto deve estar entre 0 e 99.");

  if (randomBucket < 40) return 5;
  if (randomBucket < 70) return 10;
  if (randomBucket < 90) return 20;
  return 30;
}

export const couponCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z0-9][A-Z0-9_-]{2,39}$/,
    "Use 3 a 40 letras, números, hífen ou sublinhado no código.",
  );
const isoDate = z.iso.datetime().nullable();
export const adminCouponSchema = z
  .object({
    code: couponCodeSchema,
    kind: z.enum(["percent", "fixed", "shipping"]),
    value: z.number().int().positive().max(100_000_000),
    active: z.boolean(),
    startsAt: isoDate,
    expiresAt: isoDate,
    maxUses: z.number().int().min(1).max(1_000_000).nullable(),
    minSubtotalCents: z.number().int().min(0).max(100_000_000),
    maxDiscountCents: z.number().int().positive().max(100_000_000).nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "percent" && value.value > 100)
      ctx.addIssue({
        code: "custom",
        message: "O percentual deve estar entre 1 e 100%.",
      });
    if (value.startsAt && value.expiresAt && value.startsAt >= value.expiresAt)
      ctx.addIssue({
        code: "custom",
        message: "A expiração deve ser posterior ao início.",
      });
  });

export function calculateDiscount(
  coupon: Pick<
    Coupon,
    "kind" | "value" | "minSubtotalCents" | "maxDiscountCents"
  >,
  subtotalCents: number,
  shipping?: ShippingQuote,
) {
  if (!Number.isSafeInteger(subtotalCents) || subtotalCents <= 0)
    throw new CouponError("Carrinho inválido.");
  if (coupon.kind === "shipping") {
    if (!shipping)
      throw new CouponError("Calcule o frete e escolha a entrega para aplicar este cupom.");
    if (shipping.provider !== "super_frete")
      throw new CouponError("Este cupom é válido apenas para entregas pela SuperFrete.");
    if (!Number.isSafeInteger(shipping.priceCents) || shipping.priceCents < 0)
      throw new CouponError("Cotação de frete inválida.");
    if (shipping.priceCents === 0)
      throw new CouponError("Esta entrega já tem frete grátis.");
    return shipping.priceCents;
  }
  if (subtotalCents < coupon.minSubtotalCents)
    throw new CouponError(
      `Este cupom exige pelo menos R$ ${(coupon.minSubtotalCents / 100).toFixed(2).replace(".", ",")} em produtos.`,
    );
  const amount =
    coupon.kind === "percent"
      ? Math.floor((subtotalCents * coupon.value) / 100)
      : coupon.value;
  return Math.min(
    subtotalCents,
    amount,
    MAX_DISCOUNT_CENTS,
    coupon.maxDiscountCents ?? subtotalCents,
  );
}

export async function quoteCoupon(
  db: Database | CouponTransaction,
  rawCode: unknown,
  subtotalCents: number,
  now = new Date().toISOString(),
  shipping?: ShippingQuote | (() => Promise<ShippingQuote | undefined>),
) {
  const parsed = couponCodeSchema.safeParse(rawCode);
  if (!parsed.success) throw new CouponError("Código de cupom inválido.");
  const [coupon] = await db
    .select()
    .from(coupons)
    .where(eq(coupons.code, parsed.data))
    .limit(1);
  if (
    !coupon ||
    !coupon.active ||
    (coupon.startsAt && coupon.startsAt > now) ||
    (coupon.expiresAt && coupon.expiresAt <= now)
  )
    throw new CouponError("Cupom inválido, inativo ou expirado.");
  if (coupon.maxUses !== null && coupon.allocatedUses >= coupon.maxUses)
    throw new CouponError(
      "Este cupom já foi usado ou está reservado em um pagamento.",
      409,
    );
  if (typeof shipping === "function")
    shipping = coupon.kind === "shipping" ? await shipping() : undefined;
  const discountCents = calculateDiscount(
    coupon.source === "game"
      ? {
          ...coupon,
          minSubtotalCents: Math.max(
            coupon.minSubtotalCents,
            GAME_MIN_SUBTOTAL_CENTS,
          ),
        }
      : coupon,
    subtotalCents,
    shipping,
  );
  if (coupon.kind === "shipping" && discountCents > coupon.value - coupon.reservedCents - coupon.redeemedCents)
    throw new CouponError("O saldo deste cupom não cobre o frete da entrega escolhida.", 409);
  if (discountCents <= 0)
    throw new CouponError("O cupom não gera desconto neste carrinho.");
  return { coupon, discountCents };
}

// Run within the same write transaction that inserts the order and its items.
export async function reserveCoupon(
  tx: CouponTransaction,
  code: unknown,
  subtotalCents: number,
  shipping?: ShippingQuote,
) {
  const now = new Date().toISOString();
  const result = await quoteCoupon(tx, code, subtotalCents, now, shipping);
  const isShippingCoupon = result.coupon.kind === "shipping";
  const claimed = await tx
    .update(coupons)
    .set({
      allocatedUses: sql`${coupons.allocatedUses} + 1`,
      ...(isShippingCoupon ? { reservedCents: sql`${coupons.reservedCents} + ${result.discountCents}` } : {}),
      updatedAt: now,
    })
    .where(
      and(
        eq(coupons.id, result.coupon.id),
        eq(coupons.active, true),
        isShippingCoupon ? sql`${coupons.value} - ${coupons.reservedCents} - ${coupons.redeemedCents} >= ${result.discountCents}` : undefined,
        or(
          isNull(coupons.maxUses),
          sql`${coupons.allocatedUses} < ${coupons.maxUses}`,
        ),
        or(isNull(coupons.startsAt), lte(coupons.startsAt, now)),
        or(isNull(coupons.expiresAt), gt(coupons.expiresAt, now)),
      ),
    )
    .returning({ id: coupons.id });
  if (!claimed.length)
    throw new CouponError(
      "Cupom indisponível. Confira o código novamente.",
      409,
    );
  return result;
}

// Claim the transition on the order before changing the shared campaign. Both
// writes run in the caller's payment/order transaction, including webhook retries.
export async function releaseOrderCoupon(tx: CouponTransaction, orderId: string) {
  const now = new Date().toISOString();
  const [order] = await tx.update(orders).set({ couponReleasedAt: now }).where(and(
    eq(orders.id, orderId), isNotNull(orders.couponId),
    isNull(orders.couponReleasedAt), isNull(orders.couponRedeemedAt),
  )).returning({ couponId: orders.couponId, kind: orders.couponKind, discount: orders.discountCents });
  if (!order?.couponId) return;
  await tx.update(coupons).set({
    allocatedUses: sql`max(0, ${coupons.allocatedUses} - 1)`,
    ...(order.kind === "shipping" ? { reservedCents: sql`${coupons.reservedCents} - ${order.discount}` } : {}),
    updatedAt: now,
  }).where(eq(coupons.id, order.couponId));
}

export async function redeemOrderCoupon(tx: CouponTransaction, orderId: string, now: string) {
  const [order] = await tx.update(orders).set({ couponRedeemedAt: now }).where(and(
    eq(orders.id, orderId), isNotNull(orders.couponId), isNull(orders.couponRedeemedAt),
    or(isNull(orders.couponReleasedAt), isNull(orders.couponKind), sql`${orders.couponKind} <> 'shipping'`),
  )).returning({ couponId: orders.couponId, kind: orders.couponKind, discount: orders.discountCents });
  if (!order?.couponId) return;
  if (order.kind === "shipping") {
    await tx.update(coupons).set({
      reservedCents: sql`${coupons.reservedCents} - ${order.discount}`,
      redeemedCents: sql`${coupons.redeemedCents} + ${order.discount}`,
      updatedAt: now,
    }).where(eq(coupons.id, order.couponId));
  } else {
    await tx.delete(coupons).where(and(eq(coupons.id, order.couponId), eq(coupons.source, "game")));
  }
}

export async function releaseCouponAfterSetupFailure(orderId: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (
      !order?.couponId ||
      order.mercadoPagoPreferenceId ||
      order.couponRedeemedAt
    )
      return;
    await releaseOrderCoupon(tx, orderId);
    await tx
      .update(orders)
      .set({ couponId: null })
      .where(eq(orders.id, orderId));
  });
}

export async function cleanupExpiredGameCoupons(
  db: Database | CouponTransaction,
  now = new Date().toISOString(),
) {
  const removed = await db
    .delete(coupons)
    .where(and(eq(coupons.source, "game"), lte(coupons.expiresAt, now)))
    .returning({ id: coupons.id });
  await db.delete(couponRateLimits).where(lte(couponRateLimits.resetsAt, now));
  return removed.length;
}

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function authenticateGameApi(request: Request) {
  const secret = process.env.COUPON_GAME_API_KEY?.trim();
  if (!secret || secret.length < 32)
    throw new CouponError("API de cupons não configurada.", 503);
  const received = request.headers.get("authorization") ?? "";
  if (
    !timingSafeEqual(
      Buffer.from(hash(received)),
      Buffer.from(hash(`Bearer ${secret}`)),
    )
  )
    throw new CouponError("Credencial inválida.", 401);
}
const rewardSchema = z
  .object({
    playerId: z.string().trim().min(1).max(128),
    completionId: z.string().trim().min(1).max(128),
  })
  .strict();
const fixedRewardSchema = rewardSchema.extend({
  discountPercent: z.literal([10, 20]),
});
const randomRewardSchema = rewardSchema.transform((body) => ({
  ...body,
  discountPercent: undefined,
}));
function configuredLimit(name: string, fallback: number) {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 1_000_000)
    throw new CouponError(
      "Limite da API de cupons inválido na configuração.",
      503,
    );
  return parsed;
}
async function takeQuota(
  tx: CouponTransaction,
  key: string,
  max: number,
  now: Date,
) {
  const resetsAt = new Date(
    Math.floor(now.getTime() / 3_600_000) * 3_600_000 + 3_600_000,
  ).toISOString();
  const result = await tx
    .insert(couponRateLimits)
    .values({ key, count: 1, resetsAt })
    .onConflictDoUpdate({
      target: couponRateLimits.key,
      set: { count: sql`${couponRateLimits.count} + 1` },
      setWhere: sql`${couponRateLimits.count} < ${max}`,
    })
    .returning({ count: couponRateLimits.count });
  if (!result.length)
    throw new CouponError(
      "Limite de recompensas atingido. Tente mais tarde.",
      429,
      Math.max(1, Math.ceil((Date.parse(resetsAt) - now.getTime()) / 1000)),
    );
}
export async function generateGameCoupon(
  rawBody: unknown,
  rawKey: unknown,
  mode: "random" | "fixed" = "random",
) {
  const body = (mode === "fixed" ? fixedRewardSchema : randomRewardSchema).safeParse(
    rawBody,
  );
  const key = z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,128}$/)
    .safeParse(rawKey);
  if (!body.success || !key.success)
    throw new CouponError(
      mode === "fixed"
        ? "Envie playerId, completionId, discountPercent (10 ou 20) e o cabeçalho Idempotency-Key (8 a 128 letras, números, hífen ou sublinhado)."
        : "Envie playerId, completionId e o cabeçalho Idempotency-Key (8 a 128 letras, números, hífen ou sublinhado).",
    );
  const { discountPercent } = body.data;
  const playerHash = hash(body.data.playerId);
  const completionHash = hash(
    JSON.stringify([body.data.playerId, body.data.completionId]),
  );
  const requestKey = hash(key.data);
  const globalLimit = configuredLimit("COUPON_GAME_HOURLY_LIMIT", 100);
  const playerLimit = configuredLimit("COUPON_GAME_PLAYER_HOURLY_LIMIT", 3);
  const db = await getDb();
  // Clean outside issuance transaction so a 410/429 does not roll cleanup back.
  await cleanupExpiredGameCoupons(db);
  return db.transaction(
    async (tx) => {
      const now = new Date();
      const [previous] = await tx
        .select()
        .from(couponIssuances)
        .where(
          or(
            eq(couponIssuances.requestKey, requestKey),
            eq(couponIssuances.completionHash, completionHash),
          ),
        )
        .orderBy(
          sql`case when ${couponIssuances.requestKey} = ${requestKey} then 0 else 1 end`,
        )
        .limit(1);
      if (previous) {
        if (
          previous.requestKey !== requestKey ||
          previous.completionHash !== completionHash ||
          previous.playerHash !== playerHash
        )
          throw new CouponError(
            "Chave ou conclusão já registrada. Repita a conclusão com a Idempotency-Key original.",
            409,
          );
        const [coupon] = await tx
          .select()
          .from(coupons)
          .where(eq(coupons.id, previous.couponId))
          .limit(1);
        if (
          !coupon ||
          !coupon.active ||
          !coupon.expiresAt ||
          coupon.expiresAt <= now.toISOString() ||
          coupon.allocatedUses > 0
        )
          throw new CouponError(
            "A recompensa desta conclusão já expirou, foi usada ou está reservada.",
            410,
          );
        if (
          coupon.code.startsWith(FIXED_GAME_CODE_PREFIX) !== (mode === "fixed") ||
          (discountPercent !== undefined && discountPercent !== coupon.value)
        )
          throw new CouponError(
            "Recompensa já registrada. Repita na rota e com o percentual originais.",
            409,
          );
        return { coupon, replayed: true };
      }
      const bucket = Math.floor(now.getTime() / 3_600_000);
      await takeQuota(tx, `game:${bucket}`, globalLimit, now);
      await takeQuota(tx, `player:${playerHash}:${bucket}`, playerLimit, now);
      const codePrefix = mode === "fixed" ? FIXED_GAME_CODE_PREFIX : "GAME-";
      const [coupon] = await tx
        .insert(coupons)
        .values({
          id: crypto.randomUUID(),
          code: `${codePrefix}${randomBytes(10).toString("hex").toUpperCase()}`,
          source: "game",
          kind: "percent",
          value: discountPercent ?? drawGameDiscount(),
          maxUses: 1,
          minSubtotalCents: GAME_MIN_SUBTOTAL_CENTS,
          expiresAt: new Date(now.getTime() + 30 * 60_000).toISOString(),
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        })
        .returning();
      await tx
        .insert(couponIssuances)
        .values({
          requestKey,
          playerHash,
          completionHash,
          couponId: coupon.id,
          createdAt: now.toISOString(),
        });
      return { coupon, replayed: false };
    },
    { behavior: "immediate" },
  );
}

export function couponErrorResponse(error: unknown) {
  if (error instanceof CouponError)
    return Response.json(
      { error: error.message },
      {
        status: error.status,
        headers: {
          "Cache-Control": "no-store",
          ...(error.retryAfter
            ? { "Retry-After": String(error.retryAfter) }
            : {}),
        },
      },
    );
  if (error instanceof SyntaxError)
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  console.error(
    "Coupon operation failed",
    error instanceof Error ? error.message : "Unknown error",
  );
  return Response.json(
    { error: "Não foi possível processar o cupom. Tente novamente." },
    { status: 500 },
  );
}
