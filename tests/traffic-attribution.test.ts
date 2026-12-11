import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/analytics/visits/route";
import { getDb } from "../db";
import { orders, orderTraffic, trafficVisits, user } from "../db/schema";
import { createOrReuseCheckoutOrder } from "../lib/checkout-orders";
import { TRAFFIC_VISIT_MS } from "../lib/traffic-sources";

const origin = "https://store.example";
let directory: string;
let db: Awaited<ReturnType<typeof getDb>>;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "artgian-traffic-"));
  vi.stubEnv("DATABASE_URL", `file:${directory}/store.db`);
  db = await getDb();
  await db.insert(user).values({
    id: "buyer", name: "Cliente Teste", email: "cliente@example.com",
    emailVerified: true, createdAt: new Date(), updatedAt: new Date(),
  });
});

beforeEach(async () => {
  await db.delete(orders);
  await db.delete(trafficVisits);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function record(body: unknown, headers: Record<string, string> = {}) {
  return POST(new Request(`${origin}/api/analytics/visits`, {
    method: "POST",
    headers: { origin, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
}

function checkout(trafficVisitId: unknown) {
  const id = crypto.randomUUID();
  return createOrReuseCheckoutOrder(db, {
    id, checkoutMode: "embedded", userId: "buyer", customerName: "Cliente Teste",
    customerEmail: "cliente@example.com", customerPhone: "11999999999",
    streetAddress: "Praça da Sé", postalCode: "01001000", addressNumber: "1",
    neighborhood: "Sé", city: "São Paulo", state: "SP", subtotalCents: 1000,
    shippingCents: 0, totalCents: 1000,
  }, [{ orderId: id, productId: "peca", productName: "Peça", color: "preto", quantity: 1, unitPriceCents: 1000 }], undefined, trafficVisitId);
}

it("only stores the first source and the server timestamp on a repeated visit", async () => {
  const id = crypto.randomUUID();
  const before = new Date().toISOString();
  expect((await record({ id, source: "chatgpt" })).status).toBe(204);
  const first = await db.select().from(trafficVisits);
  expect(first).toEqual([{ id, source: "chatgpt", createdAt: expect.any(String) }]);
  expect(first[0].createdAt >= before && first[0].createdAt <= new Date().toISOString()).toBe(true);
  expect((await record({ id, source: "google" })).status).toBe(204);
  expect(await db.select().from(trafficVisits)).toEqual(first);
});

it("rejects unknown sources, extra fields, malformed IDs and cross-origin or non-JSON requests", async () => {
  const visit = { id: crypto.randomUUID(), source: "chatgpt" };
  expect((await record({ ...visit, source: "https://example.com/private" })).status).toBe(400);
  expect((await record({ ...visit, referrer: "https://example.com/private" })).status).toBe(400);
  expect((await record({ ...visit, id: "invalid" })).status).toBe(400);
  expect((await record(visit, { origin: "" })).status).toBe(403);
  expect((await record(visit, { origin: "https://example.com" })).status).toBe(403);
  expect((await record(visit, { "Content-Type": "text/plain" })).status).toBe(415);
  expect(await db.select().from(trafficVisits)).toEqual([]);
});

it("links a new order to its initial visit once across repeated checkouts", async () => {
  const original = crypto.randomUUID();
  const retry = crypto.randomUUID();
  await record({ id: original, source: "chatgpt" });
  await record({ id: retry, source: "google" });
  const order = await checkout(original);
  expect(order.kind).toBe("created");
  expect(await checkout(retry)).toMatchObject({ kind: "reused", orderId: order.orderId });
  expect(await db.select().from(orderTraffic)).toEqual([{ orderId: order.orderId, visitId: original }]);
});

it.each(["expired", "unknown", "malformed", "absent"])("keeps checkout available for a %s visit", async kind => {
  let id: unknown = crypto.randomUUID();
  if (kind === "expired") {
    await db.insert(trafficVisits).values({
      id: String(id), source: "chatgpt", createdAt: new Date(Date.now() - TRAFFIC_VISIT_MS - 1).toISOString(),
    });
  }
  if (kind === "malformed") id = { source: "chatgpt" };
  if (kind === "absent") id = undefined;
  expect((await checkout(id)).kind).toBe("created");
  expect(await db.select().from(orderTraffic)).toEqual([]);
});
