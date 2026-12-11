import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalog } from "./fixtures/catalog";

const product = catalog["porta-palhetas-solo"];
let analytics: typeof import("../lib/analytics");
let storage: Map<string, string>;
let session: Map<string, string>;
let browser: Window;
let collect = vi.fn<typeof fetch>();

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-TEST123456");
  storage = new Map();
  session = new Map();
  collect = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", collect);
  browser = {
    location: { origin: "https://artgian.com.br", hostname: "artgian.com.br", pathname: "/", search: "" },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    sessionStorage: { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => session.set(key, value), removeItem: (key: string) => session.delete(key) },
    dispatchEvent: vi.fn(),
  } as unknown as Window;
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", { referrer: "https://google.com/search?q=private-search", cookie: "" });
  analytics = await import("../lib/analytics");
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function commands() {
  return (browser.dataLayer || []).map((entry) => Array.from(entry as IArguments));
}

function events() {
  return commands().filter((args) => args[0] === "event");
}

describe("store analytics privacy and measurement", () => {
  it.each(["/admin", "/admin/leads/private-id", "/login", "/conta/pedidos/private-id", "/comprar", "/comprar/pagamento", "/api/auth", "/unknown/person@example.com"])("excludes private and unknown route %s", (path) => {
    expect(analytics.analyticsPage(path, catalog)).toBeNull();
  });

  it("does not initialize or send anything before opt-in or after refusal", () => {
    analytics.syncAnalyticsPage(catalog);
    expect(browser.gtag).toBeUndefined();
    analytics.saveAnalyticsConsent("rejected");
    analytics.syncAnalyticsPage(catalog);
    analytics.trackAddToCart(product, 1, product.variants[0].key);
    analytics.trackContactClick("https://wa.me/5516997432741?text=private-message");
    expect(browser.dataLayer).toBeUndefined();
    expect(collect).not.toHaveBeenCalled();
    expect(session.size).toBe(0);
  });

  it("keeps earlier refusals and requests consent again for the expanded statistics", () => {
    storage.set("artgian:analytics-consent:v1", "accepted");
    expect(analytics.readAnalyticsConsent()).toBeNull();
    storage.set("artgian:analytics-consent:v1", "rejected");
    expect(analytics.readAnalyticsConsent()).toBe("rejected");
    analytics.saveAnalyticsConsent("accepted");
    expect(analytics.readAnalyticsConsent()).toBe("accepted");
  });

  it("attributes only the allowed UTM on the incoming GA page view", async () => {
    browser.location.search = "?utm_source=chatgpt.com&utm_campaign=private-name";
    analytics.saveAnalyticsConsent("accepted");
    analytics.syncAnalyticsPage(catalog);
    const id = await analytics.checkoutTrafficVisitId();
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(JSON.parse(String(collect.mock.calls[0][1]?.body))).toEqual({ id, source: "chatgpt" });
    expect(events()[0][2]).toMatchObject({ page_location: "https://artgian.com.br/?utm_source=chatgpt.com" });
    browser.location.search = "";
    browser.location.pathname = product.href;
    analytics.syncAnalyticsPage(catalog);
    expect(events()[1][2]).toMatchObject({ page_location: `https://artgian.com.br${product.href}` });
    expect(JSON.stringify(browser.dataLayer)).not.toContain("private-name");
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it("keeps only the first source in memory before consent, even without GA, and expires visits at checkout", async () => {
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "");
    vi.resetModules();
    analytics = await import("../lib/analytics");
    vi.useFakeTimers();
    browser.location.search = "?utm_source=chatgpt.com&email=private@example.com";
    analytics.syncAnalyticsPage(catalog);
    expect(collect).not.toHaveBeenCalled();
    expect(session.size).toBe(0);
    browser.location.search = "";
    browser.location.pathname = product.href;
    analytics.saveAnalyticsConsent("accepted");
    analytics.syncAnalyticsPage(catalog);
    const id = await analytics.checkoutTrafficVisitId();
    expect(JSON.parse(String(collect.mock.calls[0][1]?.body))).toEqual({ id, source: "chatgpt" });
    vi.resetModules();
    analytics = await import("../lib/analytics");
    browser.location.pathname = "/comprar";
    analytics.syncAnalyticsPage(catalog);
    expect(await analytics.checkoutTrafficVisitId()).toBe(id);
    expect(browser.gtag).toBeUndefined();
    vi.advanceTimersByTime(30 * 60_000);
    expect(await analytics.checkoutTrafficVisitId()).toBeUndefined();
    expect(session.size).toBe(0);
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it("retries without counting a second visit, and clears consented state on withdrawal", async () => {
    collect.mockRejectedValueOnce(new Error("offline"));
    analytics.saveAnalyticsConsent("accepted");
    analytics.syncAnalyticsPage(catalog);
    await Promise.resolve();
    const id = await analytics.checkoutTrafficVisitId();
    expect(collect).toHaveBeenCalledTimes(2);
    expect(collect.mock.calls[0][1]?.body).toBe(collect.mock.calls[1][1]?.body);
    expect(id).toBeDefined();
    analytics.saveAnalyticsConsent("rejected");
    expect(session.size).toBe(0);
    expect(await analytics.checkoutTrafficVisitId()).toBeUndefined();
  });

  it("strips query strings and fragments and never sends the referrer's search", () => {
    expect(analytics.analyticsPage("/?email=private@example.com#private-name", catalog)?.path).toBe("/");
    analytics.saveAnalyticsConsent("accepted");
    analytics.syncAnalyticsPage(catalog);
    expect(events()).toEqual([["event", "page_view", {
      send_to: "G-TEST123456", page_location: "https://artgian.com.br/", page_title: "Artgian Studio", page_referrer: "https://google.com",
    }]]);
    expect(JSON.stringify(browser.dataLayer)).not.toContain("private-search");
    expect(Object.prototype.toString.call(browser.dataLayer![0])).toBe("[object Arguments]");
    expect(commands()).toContainEqual(["consent", "default", {
      analytics_storage: "denied", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
    }]);
  });

  it("counts public SPA pages once and blocks contact events on private routes", () => {
    analytics.saveAnalyticsConsent("accepted");
    analytics.syncAnalyticsPage(catalog);
    analytics.syncAnalyticsPage(catalog);
    expect(events()).toHaveLength(1);
    browser.location.pathname = product.href;
    analytics.syncAnalyticsPage(catalog);
    expect(events().map((entry) => entry[1])).toEqual(["page_view", "page_view", "view_item"]);
    browser.location.pathname = "/conta/pedidos/private-order";
    analytics.syncAnalyticsPage(catalog);
    analytics.trackContactClick("https://wa.me/5516997432741");
    expect(events()).toHaveLength(3);
    expect(browser["ga-disable-G-TEST123456"]).toBe(true);
    browser.location.pathname = "/";
    analytics.syncAnalyticsPage(catalog);
    expect(events()).toHaveLength(4);
  });

  it("sends only catalog fields for products and category-only contact data", () => {
    analytics.saveAnalyticsConsent("accepted");
    analytics.syncAnalyticsPage(catalog);
    analytics.trackAddToCart({ ...product, personalization: { ...product.personalization, label: "private-name" } }, 2, product.variants[0].key);
    analytics.trackContactClick("https://wa.me/5516997432741?text=private-message");
    const cart = events().find((entry) => entry[1] === "add_to_cart")![2] as Record<string, unknown>;
    expect(cart.currency).toBe("BRL");
    expect(cart.items).toEqual([analytics.analyticsItem(product, 2, product.variants[0].key)]);
    const contact = events().find((entry) => entry[1] === "contact_click")![2];
    expect(contact).toMatchObject({ contact_channel: "whatsapp" });
    const serialized = JSON.stringify(browser.dataLayer);
    expect(serialized).not.toMatch(/private-name|private-message|5516997432741/);
  });

  it("measures the chosen model at its catalog price", () => {
    const kitProduct = {
      ...product,
      personalization: { ...product.personalization, kitOptions: { standardLabel: "GYM", personalizedLabel: "Personalizado" } },
      kits: [{ quantity: 30, priceCents: 13500, shippingPackage: product.shippingPackage!, personalized: { priceCents: 16500 } }],
    };
    expect(analytics.analyticsItem(kitProduct, 2, "preto", 30, "personalized")).toMatchObject({
      price: 165, quantity: 2, item_variant: "preto/kit-30/personalized",
    });
    expect(analytics.analyticsItem(kitProduct).price).toBe(135);
  });

  it("immediately stops events when consent is revoked", () => {
    analytics.saveAnalyticsConsent("accepted");
    analytics.syncAnalyticsPage(catalog);
    analytics.saveAnalyticsConsent("rejected");
    analytics.trackAddToCart(product, 1, product.variants[0].key);
    analytics.trackContactClick("https://wa.me/5516997432741");
    expect(events()).toHaveLength(1);
    expect(browser["ga-disable-G-TEST123456"]).toBe(true);
  });

  it("does not treat lookalike hosts as contact links", () => {
    expect(analytics.contactChannel("https://wa.me.evil.example")).toBeNull();
    expect(analytics.contactChannel("https://example.com/?url=https://wa.me/")).toBeNull();
    expect(analytics.contactChannel("mailto:hello@example.com")).toBe("email");
  });
});
