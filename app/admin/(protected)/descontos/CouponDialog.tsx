"use client";

import { Gamepad2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

const triggerStyles = {
  create: {
    label: "Novo cupom",
    icon: Plus,
    className: "gap-2 bg-[#aa492f] px-4 text-sm font-semibold text-white hover:bg-[#8e3b26]",
  },
  edit: {
    label: "Editar cupom",
    icon: Pencil,
    className: "gap-1.5 px-2 text-xs font-semibold text-[#49606c] hover:bg-[#edf1ef] hover:text-[#193244] md:w-11",
  },
  delete: {
    label: "Excluir cupom",
    icon: Trash2,
    className: "gap-1.5 px-2 text-xs font-semibold text-[#67767c] hover:bg-[#faece6] hover:text-[#9c4031] md:w-11",
  },
  game: {
    label: "Recompensas do jogo",
    icon: Gamepad2,
    className: "gap-2 px-2.5 text-sm font-semibold text-[#526672] hover:bg-[#e9eae4]",
  },
};

export function CloseCouponDialogButton({ children = "Fechar" }: { children?: ReactNode }) {
  return (
    <button
      type="button"
      className="min-h-11 rounded-lg px-4 text-sm font-semibold text-[#425966] hover:bg-[#edf1ef] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#aa492f]"
      onClick={(event) => event.currentTarget.closest("dialog")?.close()}
    >
      {children}
    </button>
  );
}

export function CouponDialog({ kind, title, subtitle, triggerLabel, children }: {
  kind: keyof typeof triggerStyles;
  title: string;
  subtitle?: string;
  triggerLabel?: string;
  children: ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [visited, setVisited] = useState(false);
  const { label, icon: Icon, className } = triggerStyles[kind];
  const iconOnly = kind === "edit" || kind === "delete";

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-controls={id}
        aria-label={triggerLabel ?? label}
        title={iconOnly ? triggerLabel ?? label : undefined}
        className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#aa492f] ${className}`}
        onClick={() => {
          setVisited(true);
          dialog.current?.showModal();
          heading.current?.focus({ preventScroll: true });
          if (scroller.current) scroller.current.scrollTop = 0;
        }}
      >
        <Icon size={17} aria-hidden="true" />
        {iconOnly
          ? <span className="md:hidden">{kind === "edit" ? "Editar" : "Excluir"}</span>
          : <span>{triggerLabel ?? label}</span>}
      </button>
      <dialog
        id={id}
        ref={dialog}
        aria-labelledby={`${id}-title`}
        aria-describedby={subtitle ? `${id}-description` : undefined}
        onClose={() => trigger.current?.focus({ preventScroll: true })}
        className={`fixed inset-x-0 top-auto bottom-0 mx-auto m-0 max-h-[94dvh] w-full max-w-none flex-col overflow-hidden rounded-t-2xl border border-[#dcded8] bg-white p-0 text-left text-[#193244] shadow-2xl backdrop:bg-[#162e3b]/55 open:flex sm:inset-0 sm:m-auto sm:max-h-[90dvh] sm:w-[calc(100%-3rem)] sm:rounded-2xl [html:has(&[open])]:overflow-hidden ${kind === "create" || kind === "edit" ? "sm:max-w-2xl" : "sm:max-w-lg"}`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[#e3e3dc] bg-[#f8f7f2] px-5 py-4 sm:px-7">
          <div className="min-w-0 self-center">
            <h2 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-xl leading-tight font-semibold tracking-tight outline-none sm:text-2xl">
              {title}
            </h2>
            {subtitle && <p id={`${id}-description`} className="mt-1 text-sm leading-5 wrap-anywhere text-[#536672]">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="Fechar janela"
            onClick={() => dialog.current?.close()}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[#425966] hover:bg-[#e9ebe4] focus-visible:outline-2 focus-visible:outline-[#aa492f]"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div ref={scroller} className="min-h-0 scroll-pb-20 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
          {visited && children}
        </div>
      </dialog>
    </>
  );
}
