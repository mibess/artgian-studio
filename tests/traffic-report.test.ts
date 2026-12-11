import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { orders, orderTraffic, trafficVisits } from "../db/schema";
import { getTrafficReport, parseTrafficReportPeriod } from "../lib/traffic-report";

const now = new Date("2026-12-11T12:00:00.000Z");
let directory: string;
let db: Awaited<ReturnType<typeof getDb>>;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "artgian-traffic-report-"));
  vi.stubEnv("DATABASE_URL", `file:${directory}/test.db`);
  db = await getDb();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

async function insertOrder(id: string, visitId: string | null, status: string, testMarkedAt: string | null = null) {
  await db.insert(orders).values({
    id, status, testMarkedAt, createdAt: now.toISOString(),
    customerName: "Cliente Teste", customerEmail: "teste@example.com", customerPhone: "11999999999",
    postalCode: "01001000", streetAddress: "Praça da Sé", addressNumber: "1", neighborhood: "Sé", city: "São Paulo", state: "SP",
    subtotalCents: 7000, discountCents: 1000, shippingCents: 500, totalCents: 6500,
  });
  if (visitId) await db.insert(orderTraffic).values({ visitId, orderId: id });
}

describe("origens de tráfego", () => {
  it("aceita os períodos do relatório e usa 30 dias por padrão", () => {
    expect(parseTrafficReportPeriod("7")).toBe(7);
    expect(parseTrafficReportPeriod("90")).toBe(90);
    expect(parseTrafficReportPeriod(undefined)).toBe(30);
    expect(parseTrafficReportPeriod(["7", "90"])).toBe(30);
    expect(parseTrafficReportPeriod("-5")).toBe(30);
  });

  it("agrupa pela data da visita e reflete pagamentos, estornos e pedidos de teste", async () => {
    await db.insert(trafficVisits).values([
      { id: "landing", source: "chatgpt", createdAt: "2026-12-04T12:00:00.000Z" },
      { id: "repeat", source: "chatgpt", createdAt: now.toISOString() },
      { id: "abandoned", source: "google", createdAt: now.toISOString() },
      { id: "earlier", source: "email", createdAt: "2026-12-04T11:59:59.999Z" },
      { id: "future", source: "facebook", createdAt: "2026-12-11T12:00:00.001Z" },
    ]);
    await insertOrder("first", "landing", "paid");
    await insertOrder("second", "landing", "paid");
    await insertOrder("test", "landing", "paid", now.toISOString());
    await insertOrder("awaiting", "repeat", "pending");
    await insertOrder("cancelled", "repeat", "cancelled");
    await insertOrder("chargeback", "repeat", "charged_back");
    await insertOrder("previous-visit", "earlier", "paid");
    await insertOrder("legacy", null, "paid");

    expect(await getTrafficReport(7, now)).toEqual([
      { source: "chatgpt", visits: 2, paidOrders: 2, revenueCents: 13000 },
      { source: "google", visits: 1, paidOrders: 0, revenueCents: 0 },
    ]);
    await db.update(orders).set({ status: "refunded" }).where(eq(orders.id, "first"));
    expect(await getTrafficReport(30, now)).toEqual([
      { source: "chatgpt", visits: 2, paidOrders: 1, revenueCents: 6500 },
      { source: "email", visits: 1, paidOrders: 1, revenueCents: 6500 },
      { source: "google", visits: 1, paidOrders: 0, revenueCents: 0 },
    ]);
    expect(await getTrafficReport(90, new Date("2026-01-01T00:00:00.000Z"))).toEqual([]);
  });
});
