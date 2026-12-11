import Link from "next/link";
import { getTrafficReport, parseTrafficReportPeriod, trafficReportPeriods } from "../../../../lib/traffic-report";
import { isTrafficSource, trafficSourceLabels } from "../../../../lib/traffic-sources";
import { EmptyState, formatBrl, PageHeader } from "../_components";

export default async function TrafficSourcesPage({ searchParams }: {
  searchParams: Promise<{ dias?: string | string[] }>;
}) {
  const days = parseTrafficReportPeriod((await searchParams).dias);
  const rows = await getTrafficReport(days);
  const number = new Intl.NumberFormat("pt-BR");
  const totals = rows.reduce((total, row) => ({
    visits: total.visits + row.visits,
    paidOrders: total.paidOrders + row.paidOrders,
    revenueCents: total.revenueCents + row.revenueCents,
  }), { visits: 0, paidOrders: 0, revenueCents: 0 });

  return (
    <>
      <PageHeader
        eyebrow="Loja"
        title="Origens de tráfego"
        description="Acompanhe as visitas de quem permitiu estatísticas e os pedidos pagos vinculados à origem de cada visita."
      />
      <nav aria-label="Período das visitas" className="mb-5 flex flex-wrap items-center gap-2">
        {trafficReportPeriods.map(period => (
          <Link
            key={period}
            href={`/admin/origens?dias=${period}`}
            aria-current={days === period ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-full px-4 text-xs font-semibold ${days === period
              ? "bg-[#193848] text-white"
              : "border border-[#dcded9] bg-white text-[#415967] hover:border-[#94a2a7]"}`}
          >
            Últimos {period} dias
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState
          title="Nenhuma visita registrada neste período"
          description="As visitas aparecem aqui a partir da ativação da medição e do consentimento do visitante."
        />
      ) : (
        <section aria-label="Visitas e vendas por origem" className="rounded-[22px] border border-[#e1e1db] bg-white p-4 sm:p-6">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <caption className="sr-only">Visitas e vendas por origem nos últimos {days} dias</caption>
              <thead className="border-b border-[#e1e1db] text-xs text-[#61747e]">
                <tr>
                  <th scope="col" className="pb-3 pr-3">Origem</th>
                  <th scope="col" className="px-2 pb-3 text-right">Visitas</th>
                  <th scope="col" className="px-2 pb-3 text-right">Pedidos pagos</th>
                  <th scope="col" className="pb-3 pl-2 text-right">Receita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ebece7]">
                {rows.map(row => (
                  <tr key={row.source}>
                    <th scope="row" className="py-3 pr-3 font-medium">{trafficSourceLabels[isTrafficSource(row.source) ? row.source : "other"]}</th>
                    <td className="px-2 py-3 text-right">{number.format(row.visits)}</td>
                    <td className="px-2 py-3 text-right">{number.format(row.paidOrders)}</td>
                    <td className="whitespace-nowrap py-3 pl-2 text-right">{formatBrl(row.revenueCents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-[#d5d8d3] font-semibold">
                <tr>
                  <th scope="row" className="pt-3 pr-3">Total</th>
                  <td className="px-2 pt-3 text-right">{number.format(totals.visits)}</td>
                  <td className="px-2 pt-3 text-right">{number.format(totals.paidOrders)}</td>
                  <td className="whitespace-nowrap pt-3 pl-2 text-right">{formatBrl(totals.revenueCents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-5 text-xs leading-5 text-[#637580]">
            O período considera a data da visita. Pagamentos confirmados depois entram na mesma origem.
            A receita soma os valores pagos, com frete e descontos aplicados. Pedidos de teste e estornos ficam fora da soma.
          </p>
        </section>
      )}
    </>
  );
}
