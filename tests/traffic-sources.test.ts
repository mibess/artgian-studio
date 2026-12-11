import { describe, expect, it } from "vitest";
import { isTrafficSource, resolveCampaignSource, resolveTrafficSource } from "../lib/traffic-sources";

const origin = "https://www.artgian.com.br";

describe("store traffic sources", () => {
  it("recognizes the ChatGPT product link regardless of the referrer", () => {
    const search = "?utm_source=chatgpt.com&extra=private";
    expect(resolveTrafficSource(search, "", origin)).toBe("chatgpt");
    expect(resolveTrafficSource(search, "https://google.com/", origin)).toBe("chatgpt");
    expect(resolveCampaignSource(search)).toBe("chatgpt.com");
  });

  it("keeps unrecognized tags out of both reports and GA payloads", () => {
    for (const value of ["private@example.com", "__proto__", "chatgpt.com.example", "constructor"]) {
      const tag = "?utm_source=" + encodeURIComponent(value);
      expect(resolveTrafficSource(tag, "https://chatgpt.com", origin)).toBe("other");
      expect(resolveCampaignSource(tag)).toBeUndefined();
      expect(isTrafficSource(value)).toBe(false);
    }
  });

  it("resolves referring domains only at DNS label boundaries", () => {
    expect(resolveTrafficSource("", "https://chatgpt.com/c/example", origin)).toBe("chatgpt");
    expect(resolveTrafficSource("", "https://l.instagram.com/?private", origin)).toBe("instagram");
    expect(resolveTrafficSource("", "https://notchatgpt.com/", origin)).toBe("other");
    expect(resolveTrafficSource("", origin + "/account", origin)).toBe("direct");
    expect(resolveTrafficSource("", "", origin)).toBe("direct");
  });
});
