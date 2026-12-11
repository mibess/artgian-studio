export const TRAFFIC_VISIT_MS = 30 * 60 * 1000;

export const trafficSourceLabels = {
  chatgpt: "ChatGPT",
  google: "Google",
  instagram: "Instagram",
  facebook: "Facebook",
  whatsapp: "WhatsApp",
  bing: "Bing",
  tiktok: "TikTok",
  email: "E-mail",
  other: "Outras origens",
  direct: "Direto ou sem referência",
} as const;

export type TrafficSource = keyof typeof trafficSourceLabels;
type KnownSource = Exclude<TrafficSource, "other" | "direct">;

export function isTrafficSource(value: unknown): value is TrafficSource {
  return typeof value === "string" && Object.hasOwn(trafficSourceLabels, value);
}

// Only these public labels may leave the browser. A UTM can contain arbitrary
// user input, and a referring URL can include private paths or credentials.
const domains: Record<KnownSource, string[]> = {
  chatgpt: ["chatgpt.com", "chat.openai.com"],
  google: ["google.com", "google.com.br"],
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.com"],
  whatsapp: ["whatsapp.com", "wa.me"],
  bing: ["bing.com"],
  tiktok: ["tiktok.com"],
  email: [],
};

const sources = Object.keys(domains) as KnownSource[];
const aliases = new Map<string, KnownSource>([
  ["ig", "instagram"], ["fb", "facebook"], ["newsletter", "email"], ["e-mail", "email"],
]);
for (const source of sources) {
  aliases.set(source, source);
  for (const domain of domains[source]) aliases.set(domain, source);
}

function campaignSource(search: string) {
  const tag = new URLSearchParams(search).get("utm_source")?.trim().toLowerCase();
  return tag ? aliases.get(tag) ?? "other" : undefined;
}

/** Canonical value for an explicitly recognized UTM in the Google Analytics landing URL. */
export function resolveCampaignSource(search: string): string | undefined {
  const source = campaignSource(search);
  if (!source || source === "other") return undefined;
  return source === "chatgpt" ? "chatgpt.com" : source;
}

export function resolveTrafficSource(search: string, referrer: string, origin: string): TrafficSource {
  const campaign = campaignSource(search);
  if (campaign) return campaign;
  if (!referrer) return "direct";
  try {
    const url = new URL(referrer);
    if (!["https:", "http:"].includes(url.protocol) || url.origin === origin) return "direct";
    return sources.find(source => domains[source].some(domain =>
      url.hostname === domain || url.hostname.endsWith(`.${domain}`),
    )) ?? "other";
  } catch {
    return "direct";
  }
}
