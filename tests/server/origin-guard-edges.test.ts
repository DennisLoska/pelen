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

describe("Origin Guard configuration", () => {
  it.each<[string, unknown]>([
    ["null", null],
    ["true", true],
    ["0", 0],
    ["1", 1],
    ["empty string", ""],
    ["the string \"false\"", "false"],
    ["empty array", []],
    ["a Date", new Date(0)],
    ["a function", () => true],
  ])("rejects a non-options value: %s", (_name, value) => {
    expect(() => createOriginGuard(value as never)).toThrow(TypeError);
  });

  it("accepts omitted, disabled and plain dictionary configurations", () => {
    expect(() => createOriginGuard(undefined)).not.toThrow();
    expect(() => createOriginGuard(false)).not.toThrow();
    expect(() => createOriginGuard({})).not.toThrow();
    expect(() => createOriginGuard(Object.create(null))).not.toThrow();
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["true", true],
    ["a bare string", "app.local"],
    ["an array holding null", [null]],
    ["an array holding an empty string", [""]],
    ["a leading space", [" app.local"]],
    ["a trailing space", ["app.local "]],
    ["a scheme", ["https://app.local"]],
    ["userinfo", ["user@app.local"]],
    ["a wildcard", ["*.example.com"]],
    ["a path", ["app.local/"]],
    ["a query", ["app.local?x"]],
    ["a fragment", ["app.local#x"]],
    ["a comma-separated list", ["app.local,other.local"]],
    ["an empty port", ["app.local:"]],
    ["port zero", ["app.local:0"]],
    ["a zero-padded port", ["app.local:080"]],
    ["an out-of-range port", ["app.local:65536"]],
    ["a non-numeric port", ["app.local:abc"]],
    ["an unterminated IPv6 bracket", ["[::1"]],
    ["an unbracketed IPv6 address", ["::1"]],
    ["a partial IPv4 address", ["127.1"]],
    ["a percent-encoded host", ["%61pp.local"]],
  ])("rejects malformed allowedHosts: %s", (_name, value) => {
    expect(() =>
      createOriginGuard({
        allowedHosts: value as never,
      }),
    ).toThrow(TypeError);
  });
});

describe("Origin Guard authority checks", () => {
  it.each(["GET", "HEAD", "OPTIONS", "POST", "PUT", "DELETE"])(
    "checks the authority for %s before the origin policy",
    (method) => {
      const guard = createOriginGuard({
        allowedHosts: ["app.local"],
        allowedOrigins: ["https://trusted.example"],
      });

      expect(guard(post({}, method))).toBe(true);
      expect(
        guard(
          post(
            {
              host: "rebound.example",
              origin: "https://trusted.example",
              "sec-fetch-site": "same-origin",
            },
            method,
          ),
        ),
      ).toBe(false);
      expect(guard(post({}, method, "https://rebound.example/api"))).toBe(false);
    },
  );

  it("rejects a Host header that disagrees with the request URL", () => {
    const guard = createOriginGuard({ allowedHosts: ["app.local"] });
    expect(guard(post({ host: "app.local" }, "GET", "http://rebound.example/api"))).toBe(false);
  });

  it("normalizes exact hosts and enforces explicit effective ports", () => {
    const guard = createOriginGuard({
      allowedHosts: ["APP.LOCAL", "127.0.0.1:8080", "[::1]:443"],
    });

    expect(guard(post({}, "GET", "http://app.local:3000/"))).toBe(true);
    expect(guard(post({}, "GET", "http://sub.app.local/"))).toBe(false);
    expect(guard(post({}, "GET", "http://127.0.0.1:8080/"))).toBe(true);
    expect(guard(post({}, "GET", "http://127.0.0.1/"))).toBe(false);
    expect(guard(post({}, "GET", "https://[0:0:0:0:0:0:0:1]/"))).toBe(true);
    expect(guard(post({}, "GET", "http://[::1]/"))).toBe(false);
  });

  it("rejects malformed Host without trusting alternate headers", () => {
    const guard = createOriginGuard({ allowedHosts: ["app.local"] });
    expect(
      guard(
        post(
          {
            host: "app.local,other.example",
            "x-forwarded-host": "app.local",
          },
          "GET",
        ),
      ),
    ).toBe(false);
    expect(
      guard(
        post(
          {
            host: "other.example",
            "x-forwarded-host": "app.local",
          },
          "GET",
        ),
      ),
    ).toBe(false);
  });

  it("snapshots the allowlist and treats an empty list as deny-all", () => {
    const hosts = ["app.local"];
    const guard = createOriginGuard({ allowedHosts: hosts });
    hosts[0] = "other.local";

    expect(guard(post({}, "GET"))).toBe(true);
    expect(guard(post({}, "GET", "http://other.local/"))).toBe(false);
    expect(createOriginGuard({ allowedHosts: [] })(post({}, "GET"))).toBe(false);
    expect(createOriginGuard(false)(post({ host: "other.local" }, "GET"))).toBe(true);
  });

  it("still checks unsafe origins after accepting the authority", () => {
    const guard = createOriginGuard({ allowedHosts: ["app.local"] });
    expect(guard(post({ origin: "https://other.example" }))).toBe(false);
    expect(guard(post({ origin: "http://app.local:3000" }))).toBe(true);
  });
});
