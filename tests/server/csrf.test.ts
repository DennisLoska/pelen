import { describe, expect, it } from "vitest";
import { createOriginGuard, isUnsafeMethod, normalizeAllowedOrigins } from "../../src/server/origin-guard.js";

const URL_ = "http://app.local:3000/api/chat";
type Case = [name: string, method: string, headers: Record<string, string>, allowed: boolean, opts?: Parameters<typeof createOriginGuard>[0]];

const cases: Case[] = [
  ["GET is always safe", "GET", { origin: "https://evil.example" }, true],
  ["HEAD is always safe", "HEAD", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }, true],
  ["OPTIONS is always safe", "OPTIONS", { origin: "https://evil.example" }, true],
  ["same-origin Origin", "POST", { origin: "http://app.local:3000" }, true],
  ["scheme-only difference (TLS proxy)", "POST", { origin: "https://app.local:3000" }, true],
  ["cross-origin Origin", "POST", { origin: "https://evil.example" }, false],
  ["port mismatch", "POST", { origin: "http://app.local:4000" }, false],
  ["Origin: null", "POST", { origin: "null" }, false],
  ["origin with path", "POST", { origin: "http://app.local:3000/x" }, false],
  ["origin with trailing slash", "POST", { origin: "http://app.local:3000/" }, false],
  ["origin with userinfo", "POST", { origin: "http://u:p@app.local:3000" }, false],
  ["non-http scheme", "POST", { origin: "ftp://app.local:3000" }, false],
  ["malformed origin", "POST", { origin: "http://" }, false],
  ["Sec-Fetch-Site same-origin", "POST", { "sec-fetch-site": "same-origin", origin: "https://evil.example" }, true],
  ["Sec-Fetch-Site none", "DELETE", { "sec-fetch-site": "none" }, true],
  ["Sec-Fetch-Site same-site even with matching Origin", "POST", { "sec-fetch-site": "same-site", origin: "http://app.local:3000" }, false],
  ["Sec-Fetch-Site cross-site", "PUT", { "sec-fetch-site": "cross-site" }, false],
  ["no Origin, no Sec-Fetch-Site (server-to-server)", "POST", {}, true],
  ["Host header matches URL host", "POST", { origin: "http://app.local:3000", host: "app.local:3000" }, true],
  ["Host header with explicit default port normalizes", "POST", { origin: "http://app.local" , host: "app.local:80" }, true, undefined],
  ["Host header differs from URL host", "POST", { origin: "http://app.local:3000", host: "evil.example" }, false],
  ["Host header with path chars", "POST", { origin: "http://app.local:3000", host: "app.local:3000/x" }, false],
  ["allowedOrigins exact match", "POST", { origin: "https://dev.example:5173" }, true, { allowedOrigins: ["https://dev.example:5173"] }],
  ["allowedOrigins wins over cross-site SFS", "POST", { origin: "https://dev.example:5173", "sec-fetch-site": "cross-site" }, true, { allowedOrigins: ["https://dev.example:5173"] }],
  ["allowedOrigins near-miss port", "POST", { origin: "https://dev.example:5174" }, false, { allowedOrigins: ["https://dev.example:5173"] }],
  ["allowedOrigins near-miss subdomain", "POST", { origin: "https://x.dev.example:5173" }, false, { allowedOrigins: ["https://dev.example:5173"] }],
  ["csrf disabled", "POST", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }, true, false],
];

describe("Origin Guard", () => {
  it.each(cases)("%s", (_name, method, headers, allowed, opts) => {
    // Explicit default port case uses a URL without port so `host` normalizes to "app.local".
    const url = _name.includes("default port") ? "http://app.local/api/chat" : URL_;
    const guard = createOriginGuard(opts);
    expect(guard(new Request(url, { method, headers }))).toBe(allowed);
  });

  it.each(["*", "https://*.example.com", "null", "https://a.example/", "https://A.example", "https://a.example/path", "notaurl", "ftp://a.example"])(
    "rejects invalid allowedOrigins entry %j at construction",
    (entry) => { expect(() => normalizeAllowedOrigins([entry])).toThrow(TypeError); },
  );

  it("classifies unsafe methods", () => {
    expect(["GET", "HEAD", "OPTIONS"].map(isUnsafeMethod)).toEqual([false, false, false]);
    expect(["POST", "PUT", "PATCH", "DELETE", "get"].map(isUnsafeMethod)).toEqual([true, true, true, true, false]);
  });
});
