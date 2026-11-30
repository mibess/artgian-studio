import { and, desc, eq, sql } from "drizzle-orm";
import { ChevronDown, Plus, Search } from "lucide-react";
import Link from "next/link";
import { getDb } from "../../../../db";
import { coupons } from "../../../../db/schema";
import {
  couponFilterParams,
  couponStatusLabels,
  readCouponFilters,
  type CouponFilters,
} from "../../../../lib/admin-coupon-filters";
import {
  GAME_MIN_SUBTOTAL_CENTS,
  MAX_DISCOUNT_CENTS,
  type Coupon,
} from "../../../../lib/coupons";
import {
  pagination,
  queryValue,
  type PaginationParams,
} from "../../../../src/features/leads/pagination";
import { NativeSubmitButton } from "../../../components/PendingButton";
import { EmptyState, formatBrl, formatDateTime, PageHeader } from "../_components";
import { Pagination } from "../Pagination";
import { CloseCouponDetailsButton, CouponForm } from "./CouponForm";

export const dynamic = "force-dynamic";

const pathname = "/admin/descontos";
const inputClass =
  "mt-1.5 h-11 w-full min-w-0 rounded-lg border border-[#0b2447]/20 bg-white px-3 text-sm font-normal text-[#193244] focus-visible:outline-2 focus-visible:outline-[#936b25]";
const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#0b2447] px-4 text-sm font-semibold text-white hover:bg-[#193d63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#936b25] disabled:opacity-60";
const summaryClass =
  "flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#936b25] [&::-webkit-details-marker]:hidden";
const chevronClass = "shrink-0 group-open:rotate-180";

type CouponStatus = keyof typeof couponStatusLabels;
const statusClass: Record<CouponStatus, string> = {
  active: "bg-emerald-50 text-emerald-800",
  scheduled: "bg-sky-50 text-sky-800",
  exhausted: "bg-amber-50 text-amber-900",
  expired: "bg-stone-100 text-stone-700",
  inactive: "bg-stone-100 text-stone-700",
};

function FilterFields({ filters }: { filters: CouponFilters }) {
  return Array.from(couponFilterParams(filters), ([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

function CouponCard({ coupon, status, filters }: {
  coupon: Coupon;
  status: CouponStatus;
  filters: CouponFilters;
}) {
  const isGame = coupon.source === "game";
  const minimum = isGame
    ? Math.max(coupon.minSubtotalCents, GAME_MIN_SUBTOTAL_CENTS)
    : coupon.minSubtotalCents;
  const cap = Math.min(MAX_DISCOUNT_CENTS, coupon.maxDiscountCents ?? MAX_DISCOUNT_CENTS);

  return (
    <article className="px-4 py-4 sm:px-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-mono text-sm font-bold break-all">{coupon.code}</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass[status]}`}>
              {couponStatusLabels[status]}
            </span>
            <span className="text-xs text-[#647087]">{isGame ? "Jogo / API" : "Manual"}</span>
          </div>
        </div>
        <p className="shrink-0 text-lg font-bold text-[#735318]">
          {coupon.kind === "percent" ? `${coupon.value}%` : formatBrl(coupon.value)}
        </p>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-[#f8f7f3] p-3 text-xs sm:grid-cols-[1fr_1.5fr_1fr_1fr] sm:p-4">
        <div>
          <dt className="font-semibold">Usos</dt>
          <dd className="mt-1 leading-5 text-[#526476]">
            {coupon.maxUses === null
              ? `${coupon.allocatedUses} · sem limite`
              : `${coupon.allocatedUses} / ${coupon.maxUses} usos`}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Validade (Brasília)</dt>
          <dd className="mt-1 leading-5 text-[#526476]">
            {coupon.startsAt && (
              <span className="block">A partir de {formatDateTime(coupon.startsAt)}</span>
            )}
            {coupon.expiresAt ? `Até ${formatDateTime(coupon.expiresAt)}` : "Sem expiração"}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Compra mínima</dt>
          <dd className="mt-1 leading-5 text-[#526476]">
            {minimum > 0 ? formatBrl(minimum) : "Sem mínimo"}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Teto por pedido</dt>
          <dd className="mt-1 leading-5 text-[#526476]">{formatBrl(cap)}</dd>
        </div>
      </dl>

      <div className="mt-2 flex flex-wrap items-start gap-x-2">
        {!isGame && (
          <details className="group open:w-full">
            <summary className={`${summaryClass} text-[#0b2447] hover:bg-[#eef1f5]`}>
              Editar cupom <ChevronDown size={16} className={chevronClass} aria-hidden />
            </summary>
            <div className="mt-1 max-w-3xl rounded-xl border border-[#0b2447]/10 p-3 sm:p-5">
              <CouponForm coupon={coupon} filters={filters} />
            </div>
          </details>
        )}
        <details className="group open:w-full">
          <summary className={`${summaryClass} text-red-800 hover:bg-red-50`}>
            Excluir cupom <ChevronDown size={16} className={chevronClass} aria-hidden />
          </summary>
          <form
            action="/api/admin/coupons"
            method="post"
            className="mt-1 max-w-3xl rounded-xl border border-red-200 bg-red-50 p-4"
          >
            <input type="hidden" name="action" value="delete" />
            <input type="hidden" name="id" value={coupon.id} />
            <FilterFields filters={filters} />
            <p className="text-sm leading-6 text-red-900">
              O código ficará indisponível para novas compras. Pedidos já iniciados mantêm o desconto.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <NativeSubmitButton
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-left text-sm font-semibold break-all text-white hover:bg-red-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800 disabled:opacity-60"
                pendingLabel="Excluindo…"
              >
                Confirmar exclusão de {coupon.code}
              </NativeSubmitButton>
              <CloseCouponDetailsButton />
            </div>
          </form>
        </details>
      </div>
    </article>
  );
}

export default async function DiscountsPage({
  searchParams,
}: {
  searchParams: Promise<PaginationParams>;
}) {
  const params = await searchParams;
  const filters = readCouponFilters(params);
  const { q, source, status } = filters;
  const hasFilters = Boolean(q || source || status);
  const now = new Date().toISOString();
  const couponStatus = sql<CouponStatus>`case
    when ${coupons.active} = 0 then 'inactive'
    when ${coupons.expiresAt} <= ${now} then 'expired'
    when ${coupons.startsAt} > ${now} then 'scheduled'
    when ${coupons.allocatedUses} >= ${coupons.maxUses} then 'exhausted'
    else 'active'
  end`;
  const where = and(
    q ? sql`instr(${coupons.code}, ${q}) > 0` : undefined,
    source ? eq(coupons.source, source) : undefined,
    status ? sql`(${couponStatus}) = ${status}` : undefined,
  );

  const db = await getDb();
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(coupons).where(where);
  const pages = pagination(total, String(filters.page), 20);
  const rows = await db
    .select({ coupon: coupons, status: couponStatus })
    .from(coupons)
    .where(where)
    .orderBy(desc(coupons.createdAt), desc(coupons.id))
    .limit(pages.pageSize)
    .offset(pages.offset);

  const currentFilters = { ...filters, page: pages.page };
  const message = queryValue(params.message);
  const error = queryValue(params.error);
  const created = queryValue(params.created);
  const createdOutsideList = created && !rows.some(({ coupon }) => coupon.code === created);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        eyebrow="Loja"
        title="Descontos"
        description="Gerencie cupons da loja e recompensas do jogo. Cada pedido aceita um cupom, aplicado somente ao subtotal dos produtos."
      />

      <div className="mb-5 space-y-2">
        <details className="group rounded-2xl border border-[#0b2447]/10 bg-white p-2.5 sm:px-4">
          <summary className={`${summaryClass} bg-[#0b2447] text-white hover:bg-[#193d63]`}>
            <Plus size={17} aria-hidden />
            <span>Novo cupom</span>
            <ChevronDown size={16} className={chevronClass} aria-hidden />
          </summary>
          <div className="max-w-3xl px-2 pt-4 pb-2 sm:px-0">
            <p className="mb-4 text-sm leading-6 text-[#526476]">
              O desconto da loja é limitado a {formatBrl(MAX_DISCOUNT_CENTS)} por pedido.
            </p>
            <CouponForm filters={currentFilters} />
          </div>
        </details>

        <details className="group rounded-xl border border-[#0b2447]/10 bg-[#f8f7f3] px-2 sm:px-3">
          <summary className={`${summaryClass} text-[#193244] hover:bg-white`}>
            Recompensas do jogo <ChevronDown size={16} className={chevronClass} aria-hidden />
          </summary>
          <div className="px-3 pt-1 pb-3">
            <div className="max-w-2xl space-y-2 text-sm leading-6 text-[#526476]">
              <p>
                Os cupons do jogo têm validade de 30 minutos, servem para um pedido e exigem
                {` ${formatBrl(GAME_MIN_SUBTOTAL_CENTS)} `}em produtos. Ao iniciar o pagamento,
                o uso fica reservado. Quando o pagamento é aprovado, o cupom sai da lista.
              </p>
              <p>
                O sorteio oferece descontos de 5%, 10%, 20% e 30%, com chances de 40%, 30%, 20%
                e 10%, respectivamente. A emissão com percentual definido oferece 10% ou 20%.
                Cupons expirados são removidos na próxima emissão ou pela ação abaixo.
              </p>
            </div>
            <form action="/api/admin/coupons" method="post" className="mt-2">
              <input type="hidden" name="action" value="cleanup" />
              <FilterFields filters={currentFilters} />
              <NativeSubmitButton
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-red-800 underline underline-offset-4 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-red-800 disabled:opacity-60"
                pendingLabel="Limpando…"
              >
                Excluir expirados do jogo
              </NativeSubmitButton>
            </form>
          </div>
        </details>
      </div>

      <section
        id="cupons"
        aria-labelledby="cupons-titulo"
        className="scroll-mt-20 rounded-2xl border border-[#0b2447]/10 bg-white lg:scroll-mt-6"
      >
        <div className="space-y-4 p-4 sm:p-6">
          <div>
            <h2 id="cupons-titulo" className="text-xl font-semibold tracking-tight">Cupons cadastrados</h2>
            <p className="mt-1 text-sm text-[#526476]">
              Os usos contabilizam também os pagamentos reservados.
            </p>
          </div>
          {message && (
            <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm wrap-anywhere text-emerald-900">
              {message}
              {createdOutsideList && (
                <>
                  {" "}
                  <Link
                    href={`${pathname}?${new URLSearchParams({ q: created })}#cupons`}
                    className="font-semibold underline underline-offset-4"
                  >
                    Localizar cupom
                  </Link>
                </>
              )}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm wrap-anywhere text-red-900">
              {error}
            </p>
          )}
          <form
            key={`${q}:${source}:${status}`}
            action={`${pathname}#cupons`}
            method="get"
            className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(8rem,.75fr)_minmax(11rem,1fr)_auto]"
          >
            <label className="min-w-0 text-xs font-semibold">
              Buscar código
              <input
                className={inputClass}
                name="q"
                type="search"
                defaultValue={q}
                maxLength={40}
                autoComplete="off"
              />
            </label>
            <label className="min-w-0 text-xs font-semibold">
              Origem
              <select name="source" defaultValue={source} className={inputClass}>
                <option value="">Todas</option>
                <option value="admin">Manual</option>
                <option value="game">Jogo / API</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-semibold">
              Situação
              <select name="status" defaultValue={status} className={inputClass}>
                <option value="">Todas</option>
                {Object.entries(couponStatusLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
              <button className={primaryButton} type="submit">
                <Search size={16} aria-hidden />
                Filtrar
              </button>
              {hasFilters && (
                <Link href={`${pathname}#cupons`} className="rounded-sm text-sm font-semibold text-[#0b2447] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#936b25]">
                  Limpar filtros
                </Link>
              )}
            </div>
          </form>
          {total > 0 && (
            <p className="text-xs font-medium text-[#526476]">
              {total === 1 ? "1 cupom encontrado" : `${total} cupons encontrados`}
            </p>
          )}
        </div>

        {rows.length ? (
          <div className="divide-y divide-[#0b2447]/10 border-t border-[#0b2447]/10">
            {rows.map(({ coupon, status }) => (
              <CouponCard key={coupon.id} coupon={coupon} status={status} filters={currentFilters} />
            ))}
          </div>
        ) : (
          <div className="px-4 pb-4 sm:px-6 sm:pb-6">
            <EmptyState
              title={hasFilters ? "Nenhum cupom corresponde aos filtros" : "Nenhum cupom cadastrado"}
              description={hasFilters ? "Altere ou limpe os filtros para continuar a busca." : "Use Novo cupom para criar o primeiro desconto da loja."}
            />
          </div>
        )}

        {pages.pageCount > 1 && (
          <Pagination
            data={pages}
            pathname={pathname}
            params={Object.fromEntries(couponFilterParams(currentFilters))}
            pageKey="page"
            label="cupons"
          />
        )}
      </section>
    </div>
  );
}
