import { and, desc, eq, ne, sql } from "drizzle-orm";
import { CalendarDays, Search, Ticket, Users } from "lucide-react";
import Link from "next/link";
import { getDb } from "../../../../db";
import { coupons } from "../../../../db/schema";
import { couponFilterParams, couponStatusLabels, readCouponFilters, type CouponFilters } from "../../../../lib/admin-coupon-filters";
import { GAME_MIN_SUBTOTAL_CENTS, MAX_DISCOUNT_CENTS, type Coupon } from "../../../../lib/coupons";
import { pagination, queryValue, type PaginationParams } from "../../../../src/features/leads/pagination";
import { NativeSubmitButton } from "../../../components/PendingButton";
import { formatBrl, formatDateTime } from "../_components";
import { Pagination } from "../Pagination";
import { CouponForm } from "./CouponForm";
import { CouponDialog, CloseCouponDialogButton } from "./CouponDialog";

export const dynamic = "force-dynamic";

const pathname = "/admin/descontos";
const couponTabs = [
  { value: "products", label: "Cupons de produtos", href: pathname },
  { value: "shipping", label: "Cupons de frete", href: `${pathname}?tab=shipping` },
] as const;
const sources = [
  { value: "", label: "Todos os cupons" },
  { value: "admin", label: "Manuais" },
  { value: "game", label: "Do jogo" },
] as const;

type CouponStatus = keyof typeof couponStatusLabels;
const statusClass: Record<CouponStatus, string> = {
  active: "bg-[#e3f2e9] text-[#226147]",
  scheduled: "bg-[#e6eef9] text-[#345888]",
  exhausted: "bg-[#fff1d4] text-[#785416]",
  expired: "bg-[#f1eae7] text-[#75564d]",
  inactive: "bg-[#edf0ee] text-[#536164]",
};
const fieldClass = "h-11 w-full min-w-0 rounded-xl border border-[#d8dcd8] bg-white text-sm text-[#193244] focus-visible:outline-2 focus-visible:outline-[#ad4b32]";
const linkClass = "rounded text-sm font-semibold text-[#8f412e] underline underline-offset-4 focus-visible:outline-2";
const dangerClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#9b3e32] px-4 py-2 text-sm font-semibold text-white hover:bg-[#802e24] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60";

function FilterFields({ filters }: { filters: CouponFilters }) {
  return Array.from(couponFilterParams(filters), ([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

function couponsHref(filters: CouponFilters) {
  const query = couponFilterParams(filters).toString();
  return query ? `${pathname}?${query}#cupons` : `${pathname}#cupons`;
}

function CouponRow({ coupon, status, filters }: {
  coupon: Coupon;
  status: CouponStatus;
  filters: CouponFilters;
}) {
  const game = coupon.source === "game";
  const shipping = coupon.kind === "shipping";
  const committed = coupon.reservedCents + coupon.redeemedCents;
  const minimum = Math.max(coupon.minSubtotalCents, game ? GAME_MIN_SUBTOTAL_CENTS : 0);
  const cap = Math.min(MAX_DISCOUNT_CENTS, coupon.maxDiscountCents ?? MAX_DISCOUNT_CENTS);
  const amount = shipping ? formatBrl(coupon.value - committed)
    : coupon.kind === "percent" ? `${coupon.value}%` : formatBrl(coupon.value);

  return (
    <article className="grid grid-cols-[4.75rem_minmax(0,1fr)] overflow-hidden rounded-2xl border border-[#dce0db] bg-white sm:grid-cols-[7.5rem_minmax(0,1fr)] md:grid-cols-[8rem_minmax(0,1fr)_minmax(11rem,.68fr)_7rem]">
      <div className={`relative row-span-3 flex flex-col items-center justify-center gap-1.5 border-r border-dashed border-current/25 px-2 py-4 text-center md:row-span-1 ${game ? "bg-[#e1ece9] text-[#285247]" : "bg-[#f6e6da] text-[#843e29]"}`}>
        <span className={`max-w-full font-semibold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere] ${coupon.kind === "percent" ? "text-xl sm:text-2xl" : "text-base sm:text-lg"}`}>{amount}</span>
        <span className={shipping ? "text-[10px] font-semibold" : "sr-only text-[10px] font-semibold sm:not-sr-only"}>{shipping ? "disponível" : "de desconto"}</span>
      </div>
      <div className="min-w-0 px-3 pt-4 sm:px-5 md:self-center md:py-4">
        <h3 className="font-mono text-sm font-bold tracking-tight break-all sm:text-base">{coupon.code}</h3>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold ${statusClass[status]}`}>
            <span className="size-1.5 rounded-full bg-current" aria-hidden />{couponStatusLabels[status]}
          </span>
          {!shipping && <span className="text-xs text-[#53646d]">{game ? "Jogo / API" : "Manual"}</span>}
        </div>
        {shipping && <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#53646d]">
          {([["Orçamento", coupon.value], ["Reservado", coupon.reservedCents], ["Utilizado", coupon.redeemedCents]] as const).map(([label, cents]) => (
            <div key={label}><dt>{label}</dt><dd className="font-semibold tabular-nums text-[#193244]">{formatBrl(cents)}</dd></div>
          ))}
        </dl>}
        {!shipping && (minimum > 0 || cap < MAX_DISCOUNT_CENTS) && (
          <p className="mt-2 flex flex-wrap gap-x-3 text-xs leading-5 text-[#53646d]">
            {minimum > 0 && <span>Compra mínima de {formatBrl(minimum)}</span>}
            {cap < MAX_DISCOUNT_CENTS && <span>Teto de {formatBrl(cap)}</span>}
          </p>
        )}
      </div>
      <div className="space-y-1 px-3 pt-2 text-xs leading-5 text-[#53646d] sm:px-5 md:self-center md:px-2 md:py-4">
        {!shipping && <p className="flex items-center gap-2"><Users size={14} aria-hidden className="shrink-0" />
          {coupon.maxUses === null
            ? `${coupon.allocatedUses} ${coupon.allocatedUses === 1 ? "uso" : "usos"} · sem limite`
            : `${coupon.allocatedUses} / ${coupon.maxUses} ${coupon.maxUses === 1 ? "uso" : "usos"}`}
        </p>}
        <div className="flex items-start gap-2"><CalendarDays size={14} aria-hidden className="mt-0.5 shrink-0" />
          <p>
            {coupon.startsAt && <span className="block">Início em {formatDateTime(coupon.startsAt)}</span>}
            {coupon.expiresAt ? `Até ${formatDateTime(coupon.expiresAt)}` : "Sem expiração"}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1 px-2 pb-1 sm:px-4 md:justify-end md:py-3 md:pl-0">
        {!game && (
          <CouponDialog kind="edit" title="Editar cupom" subtitle={coupon.code}>
            <CouponForm coupon={coupon} filters={filters} />
          </CouponDialog>
        )}
        {(!shipping || committed === 0) && <CouponDialog kind="delete" title="Excluir cupom" subtitle={coupon.code}>
          <form action="/api/admin/coupons" method="post" className="space-y-5">
            <input type="hidden" name="action" value="delete" />
            <input type="hidden" name="id" value={coupon.id} />
            <FilterFields filters={filters} />
            <p className="text-sm leading-6 text-[#52646d]">A exclusão impede novas compras com este código. Pedidos já iniciados mantêm o desconto.</p>
            <div className="flex flex-wrap items-center gap-2">
              <CloseCouponDialogButton>Cancelar</CloseCouponDialogButton>
              <NativeSubmitButton className={dangerClass} aria-label={`Confirmar exclusão de ${coupon.code}`} pendingLabel="Excluindo…">Confirmar exclusão</NativeSubmitButton>
            </div>
          </form>
        </CouponDialog>}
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
  const shipping = filters.tab === "shipping";
  const hasFilters = Boolean(q || source || status);
  const now = new Date().toISOString();
  const couponStatus = sql<CouponStatus>`case
    when ${coupons.active} = 0 then 'inactive'
    when ${coupons.expiresAt} <= ${now} then 'expired'
    when ${coupons.startsAt} > ${now} then 'scheduled'
    when ${coupons.kind} = 'shipping' and ${coupons.value} <= ${coupons.reservedCents} + ${coupons.redeemedCents} then 'exhausted'
    when ${coupons.allocatedUses} >= ${coupons.maxUses} then 'exhausted'
    else 'active'
  end`;
  const where = and(
    shipping ? eq(coupons.kind, "shipping") : ne(coupons.kind, "shipping"),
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
    <div className="mx-auto max-w-6xl text-[#193244]">
      <header className="mb-5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Descontos</h1>
        <CouponDialog
          key={filters.tab}
          kind="create"
          title={shipping ? "Novo cupom de frete" : "Novo cupom"}
          triggerLabel={shipping ? "Novo cupom de frete" : undefined}
          subtitle={shipping ? undefined : `Desconto de até ${formatBrl(MAX_DISCOUNT_CENTS)} nos produtos do pedido. O frete é calculado à parte.`}
        >
          <CouponForm filters={currentFilters} />
        </CouponDialog>
        <p className="col-span-2 text-sm leading-6 text-[#53646d]">
          {shipping ? "O cupom cobre o frete integral da SuperFrete quando há saldo suficiente." : `Um cupom por pedido, com até ${formatBrl(MAX_DISCOUNT_CENTS)} de desconto nos produtos.`}
        </p>
      </header>

      <nav aria-label="Tipo de cupom" className="mb-4 flex gap-5 border-b border-[#dce0db]">
        {couponTabs.map(({ value, label, href }) => (
          <Link key={value} href={href} aria-current={filters.tab === value ? "page" : undefined}
            className={`flex min-h-11 items-center border-b-2 px-1 text-sm font-semibold focus-visible:outline-2 ${filters.tab === value ? "border-[#ad4b32] text-[#923f2a]" : "border-transparent text-[#53646d] hover:text-[#193244]"}`}>
            {label}
          </Link>
        ))}
      </nav>

      <section id="cupons" aria-label="Cupons cadastrados" className="scroll-mt-20 lg:scroll-mt-5">
        {message && <p role="status" className="mb-4 rounded-xl bg-[#e1efe5] px-4 py-3 text-sm text-[#285b40]">
          {message} {createdOutsideList && <Link href={couponsHref({ ...currentFilters, q: created, source: "", status: "", page: 1 })} className="font-semibold underline underline-offset-4">Localizar cupom</Link>}
        </p>}
        {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900">{error}</p>}

        <div className="rounded-2xl border border-[#dce0db] bg-white px-3 sm:px-5">
          {!shipping && <nav aria-label="Origem dos cupons" className="flex gap-3 border-b border-[#e4e5de] sm:gap-6">
            {sources.map(({ value, label }) => (
              <Link
                key={value}
                href={couponsHref({ ...currentFilters, source: value, page: 1 })}
                aria-current={source === value ? "page" : undefined}
                className={`flex min-h-12 items-center border-b-2 px-1 text-sm font-semibold focus-visible:outline-2 ${source === value ? "border-[#ad4b32] text-[#923f2a]" : "border-transparent text-[#53646d] hover:text-[#193244]"}`}
              >{label}</Link>
            ))}
          </nav>}
          <form key={`${q}:${source}:${status}`} action={`${pathname}#cupons`} method="get"
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3 sm:flex sm:flex-wrap sm:py-4">
            {source && <input type="hidden" name="source" value={source} />}
            {shipping && <input type="hidden" name="tab" value="shipping" />}
            <label className="relative col-span-2 min-w-0 sm:flex-[1_1_12rem]">
              <span className="sr-only">Buscar código</span>
              <Search size={17} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#69808a]" />
              <input className={`${fieldClass} pr-3 pl-10`} name="q" type="search" placeholder="Buscar por código" defaultValue={q} maxLength={40} autoComplete="off" />
            </label>
            <label className="min-w-0">
              <span className="sr-only">Situação</span>
              <select name="status" defaultValue={status} className={`${fieldClass} px-3`}>
                <option value="">Todas as situações</option>
                {Object.entries(couponStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button type="submit" className="min-h-11 rounded-xl bg-[#193244] px-4 text-sm font-semibold text-white hover:bg-[#304e5e] focus-visible:outline-2 focus-visible:outline-offset-2">Filtrar</button>
            {hasFilters && <Link href={couponsHref({ ...filters, q: "", source: "", status: "", page: 1 })} className={`${linkClass} col-span-2 py-1 sm:ml-1`}>Limpar filtros</Link>}
          </form>
        </div>

        <div className="mt-5 mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 className="text-base font-semibold">{total === 1 ? "1 cupom" : `${total} cupons`}</h2>
          {!shipping && <CouponDialog kind="game" title="Recompensas do jogo">
            <div className="space-y-4 text-sm leading-6 text-[#52646d]">
              <p>Cada recompensa vale por 30 minutos e pode ser usada em um pedido a partir de {formatBrl(GAME_MIN_SUBTOTAL_CENTS)} em produtos.</p>
              <p>O sorteio oferece descontos de 5%, 10%, 20% e 30%, com chances de 40%, 30%, 20% e 10%, respectivamente. Na emissão com percentual definido, as opções são 10% e 20%.</p>
              <p>O pagamento reserva o uso do cupom. Após a aprovação, o código sai da lista. A próxima emissão também remove os cupons expirados.</p>
              <form action="/api/admin/coupons" method="post" className="border-t border-[#dce0db] pt-4">
                <input type="hidden" name="action" value="cleanup" />
                <FilterFields filters={currentFilters} />
                <NativeSubmitButton className={dangerClass} pendingLabel="Limpando…">Excluir expirados do jogo</NativeSubmitButton>
              </form>
            </div>
          </CouponDialog>}
        </div>
        {rows.length ? (
          <div className="space-y-2.5">{rows.map(({ coupon, status }) => <CouponRow key={coupon.id} coupon={coupon} status={status} filters={currentFilters} />)}</div>
        ) : (
          <div className="grid justify-items-center rounded-2xl border border-dashed border-[#c9cdc5] bg-[#f9f8f4] px-5 py-10 text-center">
            {hasFilters ? <Search size={28} className="mb-3 text-[#687c80]" aria-hidden /> : <Ticket size={32} className="mb-3 text-[#ad4b32]" aria-hidden />}
            <p className="font-semibold">{hasFilters ? "Nenhum cupom corresponde aos filtros" : shipping ? "Nenhum cupom de frete cadastrado" : "Nenhum cupom cadastrado"}</p>
            <p className="mt-1 text-sm text-[#53646d]">{hasFilters ? "Experimente outro código ou situação." : shipping ? "Use Novo cupom de frete para cadastrar uma campanha." : "Use Novo cupom para oferecer seu primeiro desconto."}</p>
          </div>
        )}
        {total > 0 && <p className="mt-3 text-xs leading-5 text-[#53646d]">{shipping ? "Valores reservados aguardam a confirmação do pagamento." : "Os usos incluem reservas de pagamento."} Datas e horários de Brasília.</p>}
        {pages.pageCount > 1 && <Pagination data={pages} pathname={pathname} params={Object.fromEntries(couponFilterParams(currentFilters))} pageKey="page" label="cupons" />}
      </section>
    </div>
  );
}
