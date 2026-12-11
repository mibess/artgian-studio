import "server-only";
import { and, asc, between, count, countDistinct, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { orders, orderTraffic, trafficVisits } from "../db/schema";

export const trafficReportPeriods = [7, 30, 90] as const;
type Period = (typeof trafficReportPeriods)[number];

export function parseTrafficReportPeriod(value: string | string[] | undefined): Period {
  return trafficReportPeriods.find(days => String(days) === value) ?? 30;
}

export async function getTrafficReport(days: Period, now = new Date()) {
  const db = await getDb();
  const start = new Date(now.getTime() - days * 86_400_000).toISOString();
  const visits = countDistinct(trafficVisits.id);
  return db.select({
    source: trafficVisits.source,
    visits,
    paidOrders: count(orders.id),
    revenueCents: sql<number>`coalesce(sum(${orders.totalCents}), 0)`.mapWith(Number),
  })
    .from(trafficVisits)
    .leftJoin(orderTraffic, eq(orderTraffic.visitId, trafficVisits.id))
    .leftJoin(orders, and(eq(orders.id, orderTraffic.orderId), eq(orders.status, "paid"), isNull(orders.testMarkedAt)))
    .where(between(trafficVisits.createdAt, start, now.toISOString()))
    .groupBy(trafficVisits.source)
    .orderBy(desc(visits), asc(trafficVisits.source));
}
