import { describe, expect, it } from "vitest";
import { createOriginGuard, normalizeAllowedOrigins } from "../../src/server/origin-guard.js";

const URL_ = "http://app.local:3000/api/chat";
const post = (headers: Record<string, string>, method = "POST", url = URL_) => new Request(url, { method, headers });

describe("Origin Guard edge cases", () => {
  const guard = createOriginGuard(undefined);

  it.each<[string, Record<string, string>, boolean]>([
    ["unparsable origin authority", { origin: "http://[::1" }, false],
    ["origin with backslash", { origin: "http://app.local:3000\\x" }, false],
    ["origin with query", { origin: "http://app.local:3000?x" }, false],
    ["origin with fragment", { origin: "http://app.local:3000#x" }, false],
    ["origin with embedded whitespace", { origin: "http://app.local:3000 http://evil.example" }, false],
    ["origin is the request URL with path", { origin: URL_ }, false],
    ["uppercase origin host still matches", { origin: "HTTP://APP.LOCAL:3000" }, true],
    ["empty Host header", { origin: "http://app.local:3000", host: "" }, false],
    ["Host header with userinfo", { origin: "http://app.local:3000", host: "evil@app.local:3000" }, false],
    ["Host header with out-of-range port", { origin: "http://app.local:3000", host: "app.local:99999" }, false],
    ["Host header with different port", { origin: "http://app.local:3000", host: "app.local:4000" }, false],
    ["unknown Sec-Fetch-Site value", { "sec-fetch-site": "bogus", origin: "http://app.local:3000" }, false],
    ["Sec-Fetch-Site is case-sensitive", { "sec-fetch-site": "Same-Origin" }, false],
    ["Origin null with Sec-Fetch-Site same-origin follows Sec-Fetch-Site", { origin: "null", "sec-fetch-site": "same-origin" }, true],
  ])("%s", (_name, headers, allowed) => {
    expect(guard(post(headers))).toBe(allowed);
  });

  it("treats lowercase and custom methods as unsafe", () => {
    expect(guard(post({ origin: "https://evil.example" }, "PATCH"))).toBe(false);
    expect(guard(post({ origin: "https://evil.example" }, "PROPFIND"))).toBe(false);
  });

  it("never lets an allowedOrigins entry match Origin: null or a near-miss scheme", () => {
    const g = createOriginGuard({ allowedOrigins: ["https://dev.example"] });
    expect(g(post({ origin: "null" }))).toBe(false);
    expect(g(post({ origin: "http://dev.example" }))).toBe(false);
    expect(g(post({ origin: "https://dev.example" }))).toBe(true);
  });

  it("validates allowedOrigins at construction", () => {
    expect(() => createOriginGuard({ allowedOrigins: ["https://*.example.com"] })).toThrow(TypeError);
    expect(() => createOriginGuard({ allowedOrigins: [] })).not.toThrow();
    expect(() => createOriginGuard({})).not.toThrow();
  });

  it("rejects non-string entries and non-array lists", () => {
    expect(() => normalizeAllowedOrigins([42 as unknown as string])).toThrow(TypeError);
    expect(() => normalizeAllowedOrigins("https://a.example" as unknown as string[])).toThrow(TypeError);
    expect(() => normalizeAllowedOrigins(["https://a.example:443"])).toThrow(TypeError);
  });

  it("normalizes valid entries", () => {
    expect([...normalizeAllowedOrigins(["https://a.example", "http://localhost:5173", "http://[::1]:3000"])]).toEqual([
      "https://a.example",
      "http://localhost:5173",
      "http://[::1]:3000",
    ]);
  });
});
