import { createClient, type Client } from "@libsql/client";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { verifyCustomerNotificationsSchema, verifyOrderMessagesSchema, verifyStoreSchema, verifyTestOrdersSchema } from "../scripts/verify-store-schema.mjs";

let client: Client;
let directory: string;
async function fixture() {
  directory = await mkdtemp(path.join(tmpdir(), "artgian-schema-test-"));
  client = createClient({ url: `file:${directory}/test.db` });
  const { entries } = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
  const previous = entries.find((entry: { idx: number }) => entry.idx === 17);
  const hash = createHash("sha256").update(await readFile(`drizzle/${previous.tag}.sql`)).digest("hex");
  await client.execute("CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)");
  await client.execute({ sql: "INSERT INTO __drizzle_migrations VALUES (?, ?)", args: [hash, previous.when] });
  await client.execute("CREATE TABLE store_user (id TEXT PRIMARY KEY, name TEXT, email TEXT)");
  await client.execute("INSERT INTO store_user VALUES ('customer', 'Cliente Teste', 'test@example.com')");
}
afterEach(async () => {
  client?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe("deployment database schema gate", () => {
  it("blocks deployment against the previous schema without changing it", async () => {
    await fixture();
    await expect(verifyStoreSchema(client)).rejects.toThrow("Banco desatualizado");
    expect((await client.execute("PRAGMA table_info(store_user)")).rows.map(row => row.name)).not.toContain("phone");
  });
  it("does not silently apply new payment migrations through the old contact repair", async () => {
    await fixture();
    await expect(verifyStoreSchema(client, { applyContact: true })).rejects.toThrow("outras migrações pendentes");
    expect((await client.execute("SELECT * FROM store_user")).rows).toEqual([{ id: "customer", name: "Cliente Teste", email: "test@example.com" }]);
    expect((await client.execute("SELECT count(*) AS count FROM __drizzle_migrations")).rows[0].count).toBe(1);
  });
  it("refuses an unexpected migration hash even with explicit repair enabled", async () => {
    await fixture();
    await client.execute("UPDATE __drizzle_migrations SET hash = 'unexpected'");
    await expect(verifyStoreSchema(client, { applyContact: true })).rejects.toThrow("migração divergente");
    expect((await client.execute("PRAGMA table_info(store_user)")).rows.map(row => row.name)).not.toContain("phone");
  });
  it("checks the physical column even when the migration journal is current", async () => {
    await fixture();
    await markCurrent();
    await expect(verifyStoreSchema(client)).rejects.toThrow("coluna de telefone");
  });
  it("requires the physical payment table and columns before publication", async () => {
    await fixture();
    await markCurrent();
    await client.execute("ALTER TABLE store_user ADD phone TEXT");
    await client.execute("CREATE TABLE orders (id TEXT PRIMARY KEY)");
    await expect(verifyStoreSchema(client)).rejects.toThrow("colunas do checkout");
    const migration = await readFile("drizzle/0019_sparkling_dust.sql", "utf8");
    for (const sql of migration.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await expect(verifyStoreSchema(client)).rejects.toThrow("colunas de acompanhamento");
    const fulfillment = await readFile("drizzle/0020_order_fulfillment.sql", "utf8");
    for (const sql of fulfillment.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await expect(verifyStoreSchema(client)).rejects.toThrow("outbox do Notify");
    const notify = await readFile("drizzle/0021_mibess_notify_outbox.sql", "utf8");
    for (const sql of notify.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await expect(verifyStoreSchema(client)).rejects.toThrow("Schema MCP");
    const mcp = await readFile("drizzle/0022_omniscient_azazel.sql", "utf8");
    for (const sql of mcp.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await expect(verifyStoreSchema(client)).rejects.toThrow("mensagens de compras");
    await client.execute("CREATE TABLE order_items (id INTEGER PRIMARY KEY)");
    const chat = await readFile("drizzle/0023_order_item_messages.sql", "utf8");
    for (const sql of chat.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await expect(verifyStoreSchema(client)).rejects.toThrow("consentimento para notificações");
    const customerNotify = await readFile("drizzle/0024_customer_notifications.sql", "utf8");
    for (const sql of customerNotify.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await expect(verifyStoreSchema(client)).rejects.toThrow("pedidos de teste");
    const testOrders = await readFile("drizzle/0025_test_orders.sql", "utf8");
    for (const sql of testOrders.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await client.execute("CREATE TABLE coupons (id TEXT PRIMARY KEY, kind TEXT, value INTEGER)");
    await client.execute("INSERT INTO coupons VALUES ('legacy', 'percent', 10)");
    const shippingCoupons = await readFile("drizzle/0026_shipping_coupon_budget.sql", "utf8");
    const expectedErrors = ["reserved_cents", "redeemed_cents", "liberação da reserva"];
    for (const [index, statement] of shippingCoupons.split("--> statement-breakpoint").entries()) {
      await expect(verifyStoreSchema(client)).rejects.toThrow(expectedErrors[index]);
      await client.execute(statement.trim());
    }
    expect((await client.execute("SELECT * FROM coupons")).rows).toEqual([
      { id: "legacy", kind: "percent", value: 10, reserved_cents: 0, redeemed_cents: 0 },
    ]);
    await expect(verifyStoreSchema(client)).rejects.toThrow("Tabela de origens");
    const traffic = await readFile("drizzle/0027_traffic_attribution.sql", "utf8");
    for (const sql of traffic.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await verifyStoreSchema(client);
    await client.execute("DROP TRIGGER notify_outbox_immutable");
    await expect(verifyStoreSchema(client)).rejects.toThrow("imutabilidade");
    await client.execute("DROP TABLE order_fulfillment_events");
    await expect(verifyStoreSchema(client)).rejects.toThrow("histórico de acompanhamento");
    await client.execute("DROP TABLE payment_attempts");
    await expect(verifyStoreSchema(client)).rejects.toThrow("tabela de tentativas");
  });
  it("requires chat retry uniqueness, ordered history and an item foreign key", async () => {
    await fixture();
    await client.execute("CREATE TABLE order_items (id INTEGER PRIMARY KEY)");
    const chat = await readFile("drizzle/0023_order_item_messages.sql", "utf8");
    for (const sql of chat.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await verifyOrderMessagesSchema(client);
    await client.execute("DROP INDEX order_item_messages_client_unique");
    await client.execute("CREATE INDEX order_item_messages_client_unique ON order_item_messages (order_item_id, sender, client_id)");
    await expect(verifyOrderMessagesSchema(client)).rejects.toThrow("order_item_messages_client_unique");
    await client.execute("DROP INDEX order_item_messages_client_unique");
    await client.execute("CREATE UNIQUE INDEX order_item_messages_client_unique ON order_item_messages (order_item_id, sender, client_id)");
    await client.execute("DROP INDEX order_item_messages_thread_idx");
    await client.execute("CREATE INDEX order_item_messages_thread_idx ON order_item_messages (id, order_item_id)");
    await expect(verifyOrderMessagesSchema(client)).rejects.toThrow("order_item_messages_thread_idx");
    await client.execute("DROP INDEX order_item_messages_thread_idx");
    await client.execute("CREATE INDEX order_item_messages_thread_idx ON order_item_messages (order_item_id, id)");
    await verifyOrderMessagesSchema(client);
    await client.execute("DROP TABLE order_item_messages");
    for (const sql of chat.replace(/FOREIGN KEY.*ON DELETE cascade/, "CHECK (order_item_id > 0)").split("--> statement-breakpoint")) await client.execute(sql.trim());
    await expect(verifyOrderMessagesSchema(client)).rejects.toThrow("Referência de mensagens");
  });
  it("adds customer notification consent without granting consent or changing existing orders", async () => {
    await fixture();
    await client.execute("CREATE TABLE orders (id TEXT PRIMARY KEY, customer_email TEXT, total_cents INTEGER)");
    await client.execute("INSERT INTO orders VALUES ('legacy', 'buyer@example.com', 12500)");
    await expect(verifyCustomerNotificationsSchema(client)).rejects.toThrow("consentimento");
    const migration = await readFile("drizzle/0024_customer_notifications.sql", "utf8");
    for (const sql of migration.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await verifyCustomerNotificationsSchema(client);
    expect((await client.execute("SELECT * FROM orders")).rows).toEqual([{ id: "legacy", customer_email: "buyer@example.com", total_cents: 12500, whatsapp_opt_in: 0, whatsapp_opt_in_at: null, whatsapp_opt_in_source: null }]);
    await client.execute("INSERT INTO orders (id) VALUES ('new')");
    expect((await client.execute("SELECT whatsapp_opt_in, whatsapp_opt_in_at, whatsapp_opt_in_source FROM orders WHERE id='new'")).rows[0]).toEqual({ whatsapp_opt_in: 0, whatsapp_opt_in_at: null, whatsapp_opt_in_source: null });
  });
  it("adds the test-order flag with every existing order left unflagged", async () => {
    await fixture();
    await client.execute("CREATE TABLE orders (id TEXT PRIMARY KEY, status TEXT, total_cents INTEGER)");
    await client.execute("INSERT INTO orders VALUES ('real', 'paid', 12500)");
    await expect(verifyTestOrdersSchema(client)).rejects.toThrow("pedidos de teste");
    const migration = await readFile("drizzle/0025_test_orders.sql", "utf8");
    expect(migration.split("--> statement-breakpoint").map(sql => sql.trim())).toEqual(["ALTER TABLE `orders` ADD `test_marked_at` text;"]);
    for (const sql of migration.split("--> statement-breakpoint")) await client.execute(sql.trim());
    await verifyTestOrdersSchema(client);
    expect((await client.execute("SELECT * FROM orders")).rows).toEqual([{ id: "real", status: "paid", total_cents: 12500, test_marked_at: null }]);
  });
});

async function markCurrent() {
  const { entries } = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
  const latest = entries.at(-1);
  const hash = createHash("sha256").update(await readFile(`drizzle/${latest.tag}.sql`)).digest("hex");
  await client.execute({ sql: "INSERT INTO __drizzle_migrations VALUES (?, ?)", args: [hash, latest.when] });
}
