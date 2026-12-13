import { describe, expect, it } from "vitest";
import { createPelenServer } from "../../src/server/index.js";
import { compilePattern, normalizeBasePath, relativePath } from "../../src/server/route-pattern.js";

describe("route pattern edge cases", () => {
  it("rejects non-string base paths and patterns", () => {
    expect(() => normalizeBasePath(42 as unknown as string)).toThrow(TypeError);
    expect(() => compilePattern(42 as unknown as string)).toThrow(TypeError);
  });

  it("rejects trailing empty segments and literals containing ':' or '*'", () => {
    for (const p of ["/chat/", "/a:b", "/a/b:c", "/*x"]) expect(() => compilePattern(p), p).toThrow(TypeError);
  });

  it("exposes pattern, key and hasRest", () => {
    expect(compilePattern("/eval/*")).toMatchObject({ pattern: "/eval/*", key: "/eval/*", hasRest: true });
    expect(compilePattern("/a/:x")).toMatchObject({ pattern: "/a/:x", key: "/a/:", hasRest: false });
    expect(compilePattern("/").key).toBe("/");
    expect(compilePattern("/*").match("/")).toEqual({ "*": "" });
    expect(compilePattern("/*").match("/a/b")).toEqual({ "*": "a/b" });
  });

  it("returns null for literal mismatch, missing leading slash and undecodable rest", () => {
    expect(compilePattern("/chat").match("/chats")).toBeNull();
    expect(compilePattern("/chat").match("chat")).toBeNull();
    expect(compilePattern("/chat/:id").match("/chat")).toBeNull();
    expect(compilePattern("/chat/:id").match("/chat/a/b")).toBeNull();
    expect(compilePattern("/eval/*").match("/evalx")).toBeNull();
    expect(compilePattern("/eval/*").match("/eval/runs/%E0%A4%A")).toBeNull();
    expect(compilePattern("/eval/*").match("/")).toBeNull();
  });

  it("keeps params as own data properties (no prototype pollution)", () => {
    const params = compilePattern("/a/:__proto__").match("/a/x");
    expect(params).not.toBeNull();
    expect(Object.hasOwn(params!, "__proto__")).toBe(true);
    expect(params!["__proto__"]).toBe("x");
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype);
  });

  it("decodes multiple params independently", () => {
    expect(compilePattern("/d/:dataset/r/:run").match("/d/a%20b/r/c%3Fd")).toEqual({ dataset: "a b", run: "c?d" });
  });
});

describe("route pattern hardening (encoded and empty segments)", () => {
  it("never lets a decoded param or rest segment contain a path separator or dot segment", () => {
    const files = compilePattern("/files/*");
    expect(files.match("/files/..%2F..%2Fetc%2Fpasswd")).toBeNull();
    expect(files.match("/files/a%5Cb")).toBeNull();
    expect(files.match("/files/a/%2E%2E/b")).toBeNull();
    expect(files.match("/files/%2e")).toBeNull();
    const item = compilePattern("/items/:id");
    for (const seg of ["a%2Fb", "a%2fb", "a%5Cb", "%2E%2E", ".", "..", "%E0%A4%A"]) {
      expect(item.match(`/items/${seg}`), seg).toBeNull();
    }
    expect(item.match("/items/a.b")).toEqual({ id: "a.b" });
    expect(files.match("/files/a/b%20c")).toEqual({ "*": "a/b c" });
  });

  it("compares literals against decoded request segments", () => {
    const del = compilePattern("/eval/datasets/:id");
    expect(del.match("/eval/%64atasets/x")).toEqual({ id: "x" });
    expect(del.match("/%65val/datasets/x")).toEqual({ id: "x" });
    expect(compilePattern("/caf%C3%A9").match("/caf%c3%a9")).toEqual({});
  });

  it("rejects an empty segment anywhere, including inside a * rest", () => {
    const del = compilePattern("/eval/datasets/:id");
    const rest = compilePattern("/eval/*");
    for (const path of ["/eval//datasets/x", "/eval/datasets/x/", "/eval/", "/eval/runs//r1", "/eval/runs/"]) {
      expect(del.match(path), path).toBeNull();
      expect(rest.match(path), path).toBeNull();
    }
    expect(compilePattern("/").match("/")).toEqual({});
    expect(compilePattern("/*").match("/")).toEqual({ "*": "" });
    expect(compilePattern("/*").match("//")).toBeNull();
  });

  it.each(["/café", "/a/../b", "/a/./b", "/a\\b", "/ápi", "/a/%2e%2e/b", "/a^b", "/a%2Fb", "/a%5Cb", "/a%zz", "/a%3Ab", "/a%2A"])(
    "rejects pattern %j that no request pathname could match",
    (p) => {
      expect(() => compilePattern(p)).toThrow(TypeError);
    },
  );

  it("accepts :name and * tokens and percent-encoded literals under the canonical-path check", () => {
    expect(() => compilePattern("/a/:id/b/*")).not.toThrow();
    expect(compilePattern("/caf%C3%A9").key).toBe("/café");
    expect(compilePattern("/%64atasets").key).toBe(compilePattern("/datasets").key);
  });

  it.each([
    "/café", "/a/../b", "/a\\b", "/ápi", "/a//b", "/a/./b",
    "/api%2F1", "/api%5C1", "/api%ZZ", "/api/.", "/api/..",
  ])("rejects basePath %j", (p) => {
    expect(() => normalizeBasePath(p)).toThrow(TypeError);
  });

  it("rejects encoded basePath separators at server construction", () => {
    expect(() => createPelenServer({ basePath: "/api%2F1" })).toThrow(TypeError);
  });

  it("still accepts canonical base paths, including encoded ones", () => {
    expect(normalizeBasePath("/caf%C3%A9/")).toBe("/caf%C3%A9");
    expect(normalizeBasePath("/api//")).toBe("/api");
  });
});

describe("relativePath decoded Base Path matching", () => {
  it.each<[string, string, string | null]>([
    ["/caf%c3%a9/chat", "/caf%C3%A9", "/chat"],
    ["/caf%C3%A9/chat", "/caf%c3%a9", "/chat"],
    ["/%61pi/chat", "/api", "/chat"],
    ["/api/chat", "/%61pi", "/chat"],
    ["/v1/%61pi/chat", "/v1/api", "/chat"],
    ["/caf%c3%a9", "/caf%C3%A9", "/"],
    ["/caf%c3%a9/", "/caf%C3%A9", "/"],
    ["/caf%c3%a9/items/a%252Fb", "/caf%C3%A9", "/items/a%252Fb"],
    ["/apix/chat", "/api", null],
    ["/API/chat", "/api", null],
    ["/%ZZ/chat", "/api", null],
    ["/%2F/chat", "/api", null],
    ["/%5C/chat", "/api", null],
    ["/%2e/chat", "/api", null],
    ["/%2e%2e/chat", "/api", null],
    ["/chat", "", "/chat"],
  ])("%j under %j -> %j", (pathname, basePath, out) => {
    expect(relativePath(pathname, basePath)).toBe(out);
  });

  it("leaves the encoded remainder for the route matcher", () => {
    const relative = relativePath("/%61pi/items/a%252Fb", "/api");
    expect(relative).toBe("/items/a%252Fb");
    expect(compilePattern("/items/:id").match(relative!)).toEqual({ id: "a%2Fb" });
  });
});
