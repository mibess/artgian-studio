import {
  isTrafficSource,
  resolveCampaignSource,
  resolveTrafficSource,
  TRAFFIC_VISIT_MS,
  type TrafficSource,
} from "./traffic-sources";

const VISIT_KEY = "artgian:traffic-visit:v1";
type Visit = { id: string; source: TrafficSource; expiresAt: number; recorded: boolean };
let firstPage = true;
let entry: TrafficSource | undefined;
let visit: Visit | undefined;
let recording: { id: string; done: Promise<void> } | undefined;

function saveVisit(value: Visit | undefined) {
  visit = value;
  try {
    if (value) window.sessionStorage.setItem(VISIT_KEY, JSON.stringify(value));
    else window.sessionStorage.removeItem(VISIT_KEY);
  } catch {
    // Memory still covers client-side navigation when storage is unavailable.
  }
}

function currentVisit(): Visit | undefined {
  if (!visit) {
    try {
      const saved = window.sessionStorage.getItem(VISIT_KEY);
      if (!saved) return;
      const data = JSON.parse(saved);
      if (typeof data?.id === "string" && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(data.id) &&
          isTrafficSource(data.source) && Number.isFinite(data.expiresAt) && typeof data.recorded === "boolean") visit = data;
    } catch {
      return;
    }
  }
  if (!visit || visit.expiresAt <= Date.now() || visit.expiresAt > Date.now() + TRAFFIC_VISIT_MS) {
    saveVisit(undefined);
  }
  return visit;
}

function recordVisit(value: Visit) {
  if (value.recorded) return;
  if (recording?.id === value.id) return recording.done;
  const done = (async () => {
    try {
      const response = await fetch("/api/analytics/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: value.id, source: value.source }),
        credentials: "omit",
        referrerPolicy: "origin",
        keepalive: true,
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok && visit?.id === value.id) saveVisit({ ...value, recorded: true });
    } catch {
      // Retry the same ID on subsequent public navigation or at checkout.
    } finally {
      if (recording?.id === value.id) recording = undefined;
    }
  })();
  recording = { id: value.id, done };
  return done;
}

export function clearTrafficVisit() {
  entry = undefined;
  saveVisit(undefined);
}

/** The first public entry is held as a category in memory until consent. */
export function syncTrafficVisit(publicPage: boolean, consent: "accepted" | "rejected" | null) {
  const referrer = firstPage ? document.referrer : "";
  firstPage = false;
  if (!publicPage || consent === "rejected") return;
  const existing = consent === "accepted" ? currentVisit() : undefined;
  if (existing) {
    void recordVisit(existing);
    return;
  }
  entry ??= resolveTrafficSource(window.location.search, referrer, window.location.origin);
  if (consent !== "accepted") return;
  if (typeof crypto.randomUUID === "function") {
    const newVisit = { id: crypto.randomUUID(), source: entry, expiresAt: Date.now() + TRAFFIC_VISIT_MS, recorded: false };
    saveVisit(newVisit);
    void recordVisit(newVisit);
  }
  entry = undefined;
  return resolveCampaignSource(window.location.search);
}

/** A failed analytics request must never prevent placing an order. */
export async function checkoutVisitId(hasConsent: () => boolean) {
  if (!hasConsent()) return;
  const value = currentVisit();
  if (!value) return;
  const pending = recordVisit(value);
  if (pending) {
    // Give an in-flight insert a chance to finish without holding up checkout on a slow network.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([pending, new Promise<void>(resolve => { timer = setTimeout(resolve, 600); })]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (hasConsent() && currentVisit()?.id === value.id) return value.id;
}
