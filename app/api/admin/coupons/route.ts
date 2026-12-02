import { and, eq, ne, or } from "drizzle-orm";
import { getDb } from "../../../../db";
import { coupons } from "../../../../db/schema";
import { hasAdminAccess } from "../../../../lib/admin-access";
import {
  couponFilterParams,
  readCouponFilters,
} from "../../../../lib/admin-coupon-filters";
import {
  adminCouponSchema,
  cleanupExpiredGameCoupons,
  CouponError,
} from "../../../../lib/coupons";
import { requestOrigin } from "../../../../lib/request-origin";

function optionalInteger(value: FormDataEntryValue | null) {
  return value ? Number(value) : null;
}
function cents(value: FormDataEntryValue | null) {
  const text = String(value || "0").replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : NaN;
}
function date(value: FormDataEntryValue | null) {
  if (!value) return null;
  const raw = String(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw))
    throw new CouponError("Data inválida.");
  const parsed = new Date(`${raw}:00-03:00`);
  if (!Number.isFinite(parsed.getTime()))
    throw new CouponError("Data inválida.");
  return parsed.toISOString();
}

function isDuplicateCode(error: unknown) {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (/unique constraint failed: coupons\.code/i.test(cause.message)) return true;
  }
  return false;
}

export async function POST(request: Request) {
  if (!hasAdminAccess(request.headers))
    return Response.json(
      { error: "Autenticação necessária." },
      { status: 401 },
    );
  const origin = requestOrigin(request);
  if (request.headers.get("origin") !== origin)
    return Response.json({ error: "Origem inválida." }, { status: 403 });
  const wantsJson = request.headers.get("accept") === "application/json";
  const target = new URL("/admin/descontos#cupons", origin);
  try {
    const form = await request.formData().catch(() => {
      throw new CouponError("Não foi possível ler os dados do formulário.");
    });
    const filters = readCouponFilters({
      tab: form.get("tab"),
      q: form.get("q"),
      source: form.get("source"),
      status: form.get("status"),
      page: form.get("page"),
    });
    target.search = couponFilterParams(filters).toString();

    const action = form.get("action");
    const db = await getDb();
    if (action === "cleanup") {
      const count = await cleanupExpiredGameCoupons(db);
      let message = `${count} cupons expirados do jogo foram excluídos.`;
      if (count === 0) message = "Nenhum cupom expirado do jogo para excluir.";
      if (count === 1) message = "1 cupom expirado do jogo foi excluído.";
      target.searchParams.set("message", message);
    } else if (action === "delete") {
      const id = String(form.get("id"));
      const deleted = await db
        .delete(coupons)
        .where(and(
          eq(coupons.id, id),
          or(
            ne(coupons.kind, "shipping"),
            and(eq(coupons.reservedCents, 0), eq(coupons.redeemedCents, 0)),
          ),
        ))
        .returning();
      if (!deleted.length) {
        const [existing] = await db.select({ id: coupons.id }).from(coupons).where(eq(coupons.id, id));
        if (!existing) throw new CouponError("Cupom não encontrado.", 404);
        throw new CouponError("Este cupom tem saldo reservado ou utilizado. Desative-o para encerrar a campanha.", 409);
      }
      target.searchParams.set(
        "message",
        "Cupom excluído. Pedidos existentes mantêm o desconto contratado.",
      );
    } else if (action === "create" || action === "update") {
      const kind = form.get("kind");
      const shipping = kind === "shipping";
      const parsed = adminCouponSchema.safeParse({
        code: form.get("code"),
        kind,
        value:
          kind === "percent"
            ? Number(form.get("value"))
            : cents(form.get("value")),
        active: form.get("active") === "on",
        startsAt: date(form.get("startsAt")),
        expiresAt: date(form.get("expiresAt")),
        maxUses: shipping
          ? null
          : form.get("reusable") === "on"
            ? optionalInteger(form.get("maxUses"))
            : 1,
        minSubtotalCents: shipping ? 0 : cents(form.get("minSubtotal")),
        maxDiscountCents: !shipping && form.get("maxDiscount")
          ? cents(form.get("maxDiscount"))
          : null,
      });
      if (!parsed.success) {
        const fieldMessages = new Map([
          ["kind", "Selecione o tipo de desconto."],
          [
            "value",
            kind === "percent"
              ? "Informe um percentual inteiro de 1 a 100%."
              : `Informe um ${shipping ? "orçamento" : "valor fixo"} entre R$ 0,01 e R$ 1.000.000,00, com até duas casas decimais.`,
          ],
          [
            "minSubtotalCents",
            "Informe uma compra mínima entre R$ 0,00 e R$ 1.000.000,00, com até duas casas decimais.",
          ],
          [
            "maxDiscountCents",
            "Informe um desconto máximo entre R$ 0,01 e R$ 1.000.000,00, com até duas casas decimais.",
          ],
          ["maxUses", "Informe um limite inteiro de 1 a 1.000.000 de usos."],
        ]);
        const messages = parsed.error.issues.map(
          ({ path, message }) => fieldMessages.get(String(path[0])) ?? message,
        );
        throw new CouponError([...new Set(messages)].join(" "));
      }
      const now = new Date().toISOString();
      if (shipping) {
        target.searchParams.set("tab", "shipping");
        target.searchParams.delete("source");
      }
      if (action === "create") {
        await db.insert(coupons).values({
          ...parsed.data,
          id: crypto.randomUUID(),
          source: "admin",
          createdAt: now,
          updatedAt: now,
        });
        target.searchParams.set("created", parsed.data.code);
        target.searchParams.set(
          "message",
          `Cupom salvo com o código ${parsed.data.code}.`,
        );
      } else {
        const id = String(form.get("id"));
        await db.transaction(
          async (tx) => {
            const [existing] = await tx
              .select()
              .from(coupons)
              .where(eq(coupons.id, id))
              .limit(1);
            if (!existing) throw new CouponError("Cupom não encontrado.", 404);
            if (existing.source !== "admin")
              throw new CouponError(
                "Somente cupons manuais podem ser editados.",
                403,
              );
            if ((existing.kind === "shipping") !== shipping)
              throw new CouponError("Crie um novo cupom para mudar entre desconto em produtos e frete.", 409);
            if (shipping && parsed.data.value < existing.reservedCents + existing.redeemedCents)
              throw new CouponError("O orçamento precisa cobrir os valores já reservados e utilizados.", 409);
            if (
              parsed.data.maxUses !== null &&
              parsed.data.maxUses < existing.allocatedUses
            )
              throw new CouponError(
                "O limite não pode ser menor que os usos e reservas existentes.",
                409,
              );
            if (
              existing.allocatedUses > 0 &&
              parsed.data.code !== existing.code
            )
              throw new CouponError(
                "O código não pode mudar depois de usado ou reservado.",
                409,
              );
            await tx
              .update(coupons)
              .set({ ...parsed.data, updatedAt: now })
              .where(and(eq(coupons.id, id), eq(coupons.source, "admin")));
          },
          { behavior: "immediate" },
        );
        target.searchParams.set("message", "Cupom salvo com as alterações.");
      }
    } else {
      throw new CouponError("Ação inválida.");
    }
  } catch (error) {
    const problem =
      error instanceof CouponError
        ? error
        : isDuplicateCode(error)
          ? new CouponError("Já existe um cupom com este código.", 409)
          : new CouponError(
              "Não foi possível concluir a ação. Tente novamente.",
              500,
            );
    if (wantsJson) {
      return Response.json(
        { error: problem.message },
        { status: problem.status },
      );
    }
    target.searchParams.set("error", problem.message);
  }
  if (wantsJson) {
    return Response.json({
      redirectTo: `${target.pathname}${target.search}${target.hash}`,
    });
  }
  return Response.redirect(target, 303);
}
