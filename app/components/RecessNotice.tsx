"use client";

import Image from "next/image";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";

const NOTICE_KEY = "artgian:recess-notice:2026";
let shownThisVisit = false;

export default function RecessNotice() {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const notice = dialog.current;
    if (!notice || shownThisVisit) return;

    try {
      if (localStorage.getItem(NOTICE_KEY) === "seen") return;
    } catch {
      // The notice can still be shown once during this visit.
    }

    notice.showModal();
    shownThisVisit = true;
    try {
      localStorage.setItem(NOTICE_KEY, "seen");
    } catch {
      // Keep the in-memory record if browser storage is unavailable.
    }
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label="Aviso de recesso"
      data-recess-notice=""
      className="fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[min(calc(100vw-1.5rem),25rem,max(16rem,calc((100dvh-4.25rem)*941/1672)))] overflow-auto rounded-2xl bg-[#f7f3ea] text-[#0b2447] shadow-2xl backdrop:bg-black/70"
    >
      <form method="dialog" className="sticky top-0 flex justify-end bg-[#f7f3ea]">
        <button
          type="submit"
          aria-label="Fechar aviso de recesso"
          className="grid size-11 place-items-center rounded-full hover:bg-[#0b2447]/10 focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          <X size={22} aria-hidden="true" />
        </button>
      </form>
      <Image
        src="/aviso-recesso-2026.webp"
        alt="A Artgian Studio 3D estará em recesso de 23 de dezembro a 3 de janeiro. Pedidos de produtos sob encomenda devem ser feitos até 17 de dezembro. Agradecemos a compreensão e desejamos a todos um Natal abençoado e um Ano Novo repleto de conquistas!"
        width={941}
        height={1672}
        unoptimized
        className="h-auto w-full"
      />
    </dialog>
  );
}
