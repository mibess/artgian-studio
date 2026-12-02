"use client";

import { useEffect, useId, useRef, useState, type SubmitEvent } from "react";
import {
  couponFilterParams,
  type CouponFilters,
} from "../../../../lib/admin-coupon-filters";
import type { Coupon } from "../../../../lib/coupons";
import { ChevronDown } from "lucide-react";
import { CloseCouponDialogButton } from "./CouponDialog";

const couponEndpoint = "/api/admin/coupons";
const inputClass =
  "mt-1.5 h-11 w-full min-w-0 rounded-lg border border-[#cbd1cf] bg-white px-3 text-base text-[#193244] placeholder:text-[#687a83] focus-visible:outline-2 focus-visible:outline-[#aa492f] sm:text-sm";
const labelClass = "block text-sm font-semibold text-[#364e5b]";
const helpClass = "mt-1.5 text-xs leading-5 text-[#5e6f77]";
const radioClass = "size-4 shrink-0 accent-[#aa492f]";

function localInput(iso: string | null) {
  if (!iso) return "";
  return new Date(Date.parse(iso) - 3 * 60 * 60_000).toISOString().slice(0, 16);
}

export function CouponForm({
  coupon,
  filters,
}: {
  coupon?: Coupon;
  filters: CouponFilters;
}) {
  const id = useId();
  const shipping = filters.tab === "shipping";
  const [kind, setKind] = useState<Coupon["kind"]>(coupon?.kind ?? (shipping ? "shipping" : "percent"));
  const [values, setValues] = useState({
    percent: coupon?.kind === "percent" ? String(coupon.value) : "",
    fixed: coupon?.kind === "fixed" ? String(coupon.value / 100) : "",
    shipping: coupon?.kind === "shipping" ? String(coupon.value / 100) : "",
  });
  const [reusable, setReusable] = useState(Boolean(coupon && coupon.maxUses !== 1));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  const allocatedUses = coupon?.allocatedUses ?? 0;
  const percent = kind === "percent";
  const committedBudget = coupon ? (coupon.reservedCents + coupon.redeemedCents) / 100 : 0;

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    setPending(true);
    setError("");

    try {
      const response = await fetch(couponEndpoint, {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new FormData(form),
      });
      const result: { redirectTo?: string; error?: string } = await response.json();
      if (response.ok && result.redirectTo) {
        const destination = new URL(result.redirectTo, window.location.origin);
        if (destination.pathname === window.location.pathname && destination.search === window.location.search) {
          // Repeated edits can return the same page and message after saving.
          window.history.replaceState(window.history.state, "", destination);
          window.location.reload();
        } else {
          window.location.assign(destination);
        }
        return;
      }
      setError(result.error || "Não foi possível salvar o cupom.");
    } catch {
      setError("Não foi possível confirmar se o cupom foi salvo.");
    }
    setPending(false);
  }

  return (
    <form action={couponEndpoint} method="post" onSubmit={save} className="space-y-5">
      <input type="hidden" name="action" value={coupon ? "update" : "create"} />
      {coupon && <input type="hidden" name="id" value={coupon.id} />}
      {Array.from(couponFilterParams(filters), ([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      <fieldset className="min-w-0">
        <legend className="text-base font-semibold">{shipping ? "Código e orçamento" : "Código e desconto"}</legend>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 sm:col-span-2">
            <label className={labelClass} htmlFor={`${id}-code`}>Código</label>
            <input
              className={`${inputClass} font-mono uppercase read-only:bg-[#f4f4ef] read-only:text-[#647087]`}
              id={`${id}-code`}
              name="code"
              required
              minLength={3}
              maxLength={40}
              pattern={String.raw`[A-Za-z0-9][A-Za-z0-9_\-]{2,39}`}
              defaultValue={coupon?.code}
              placeholder={shipping ? "FRETEGRATIS1" : "BEMVINDO10"}
              readOnly={allocatedUses > 0}
              autoCapitalize="characters"
              spellCheck={false}
              aria-describedby={`${id}-code-help`}
            />
            <p className={helpClass} id={`${id}-code-help`}>
              {allocatedUses > 0
                ? "O código fica bloqueado após o primeiro uso ou reserva."
                : "Use de 3 a 40 letras sem acento, números, hífens ou sublinhados. Comece com letra ou número."}
            </p>
          </div>
          {shipping ? <input type="hidden" name="kind" value="shipping" /> : <div className="min-w-0">
            <label className={labelClass} htmlFor={`${id}-kind`}>Tipo de desconto</label>
            <select
              className={inputClass}
              id={`${id}-kind`}
              name="kind"
              value={kind}
              onChange={(event) => setKind(event.currentTarget.value as Coupon["kind"])}
            >
              <option value="percent">Percentual</option>
              <option value="fixed">Valor fixo</option>
            </select>
          </div>}
          <div className="min-w-0">
            <label className={labelClass} htmlFor={`${id}-value`}>
              {shipping ? "Orçamento total do cupom (R$)" : percent ? "Percentual (%)" : "Valor fixo (R$)"}
            </label>
            <input
              className={inputClass}
              id={`${id}-value`}
              name="value"
              required
              type="number"
              inputMode={percent ? "numeric" : "decimal"}
              min={percent ? 1 : Math.max(0.01, committedBudget)}
              max={percent ? 100 : 1_000_000}
              step={percent ? 1 : 0.01}
              placeholder={shipping ? "200,00" : undefined}
              value={values[kind]}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setValues((previous) => ({ ...previous, [kind]: value }));
              }}
              aria-describedby={percent || shipping ? `${id}-value-help` : undefined}
            />
            {percent && <p className={helpClass} id={`${id}-value-help`}>Número inteiro de 1 a 100.</p>}
            {shipping && <p className={helpClass} id={`${id}-value-help`}>Valor compartilhado entre todos os pedidos que usarem este cupom.</p>}
          </div>
        </div>
      </fieldset>

      {!shipping && <fieldset className="min-w-0 rounded-xl border border-[#dedfd7] bg-[#f8f7f2] px-4 pb-4 sm:px-5">
        <legend className="px-1.5 text-base font-semibold">Uso e condições</legend>
        <div className="mt-1 grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <fieldset className="min-w-0">
            <legend className={labelClass}>Número de usos</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-5">
              <label className="inline-flex min-h-11 items-center gap-2 text-sm">
                <input
                  className={radioClass}
                  type="radio"
                  name="reusable"
                  value="off"
                  checked={!reusable}
                  disabled={allocatedUses > 1}
                  onChange={() => setReusable(false)}
                />
                Um uso
              </label>
              <label className="inline-flex min-h-11 items-center gap-2 text-sm">
                <input
                  className={radioClass}
                  type="radio"
                  name="reusable"
                  value="on"
                  checked={reusable}
                  onChange={() => setReusable(true)}
                />
                Vários usos
              </label>
            </div>
            {allocatedUses > 1 && (
              <p className={helpClass}>O limite precisa cobrir os usos e reservas existentes.</p>
            )}
          </fieldset>
          <div className="min-w-0" hidden={!reusable}>
            <label className={labelClass} htmlFor={`${id}-limit`}>Limite total de usos</label>
            <input
              className={inputClass}
              id={`${id}-limit`}
              name="maxUses"
              type="number"
              min={Math.max(2, allocatedUses)}
              max={1_000_000}
              step={1}
              disabled={!reusable}
              defaultValue={coupon?.maxUses && coupon.maxUses > 1 ? coupon.maxUses : ""}
              aria-describedby={`${id}-limit-help`}
            />
            <p className={helpClass} id={`${id}-limit-help`}>Deixe vazio para permitir usos ilimitados.</p>
          </div>
          <div className="min-w-0 sm:col-start-1">
            <label className={labelClass} htmlFor={`${id}-minimum`}>Compra mínima em produtos (R$)</label>
            <input
              className={inputClass}
              id={`${id}-minimum`}
              name="minSubtotal"
              type="number"
              inputMode="decimal"
              min={0}
              max={1_000_000}
              step={0.01}
              defaultValue={coupon?.minSubtotalCents ? coupon.minSubtotalCents / 100 : ""}
              placeholder="Sem mínimo"
            />
          </div>
          <div className="min-w-0">
            <label className={labelClass} htmlFor={`${id}-maximum`}>Teto por pedido (R$)</label>
            <input
              className={inputClass}
              id={`${id}-maximum`}
              name="maxDiscount"
              type="number"
              inputMode="decimal"
              min={0.01}
              max={1_000_000}
              step={0.01}
              defaultValue={coupon?.maxDiscountCents ? coupon.maxDiscountCents / 100 : ""}
              placeholder="Opcional"
            />
          </div>
        </div>
      </fieldset>}

      <details open={Boolean(coupon?.startsAt || coupon?.expiresAt)} className="group/validity rounded-xl border border-[#dedfd7] px-4 open:pb-4">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[#aa492f] [&::-webkit-details-marker]:hidden">
          Datas de validade
          <ChevronDown size={16} aria-hidden="true" className="group-open/validity:rotate-180" />
        </summary>
        <p className="text-xs leading-5 text-[#5e6f77]">Horário de Brasília.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label className={labelClass} htmlFor={`${id}-start`}>Início</label>
            <input
              className={inputClass}
              id={`${id}-start`}
              name="startsAt"
              type="datetime-local"
              defaultValue={localInput(coupon?.startsAt ?? null)}
              aria-describedby={`${id}-start-help`}
            />
            <p className={helpClass} id={`${id}-start-help`}>Vazio para liberar assim que estiver ativo.</p>
          </div>
          <div className="min-w-0">
            <label className={labelClass} htmlFor={`${id}-end`}>Expiração</label>
            <input
              className={inputClass}
              id={`${id}-end`}
              name="expiresAt"
              type="datetime-local"
              defaultValue={localInput(coupon?.expiresAt ?? null)}
              aria-describedby={`${id}-end-help`}
            />
            <p className={helpClass} id={`${id}-end-help`}>Vazio para manter sem expiração.</p>
          </div>
        </div>
      </details>
      <label className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold">
        <input type="checkbox" name="active" defaultChecked={coupon?.active ?? true} className={radioClass} />
        Ativo
      </label>

      {error && (
        <p ref={errorRef} role="alert" tabIndex={-1} className="rounded-xl bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      )}
      <div className="sticky -bottom-5 -mx-5 -mb-5 flex flex-wrap items-center justify-end gap-2 border-t border-[#dedfd7] bg-white px-5 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:-mx-7 sm:px-7">
        <CloseCouponDialogButton />
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#aa492f] px-5 text-sm font-semibold text-white hover:bg-[#8e3b26] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#aa492f] disabled:opacity-60"
        >
          {pending && <span className="ui-spinner" aria-hidden="true" />}
          {pending ? "Salvando…" : coupon ? "Salvar alterações" : "Criar cupom"}
        </button>
      </div>
    </form>
  );
}
