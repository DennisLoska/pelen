import { describe, expect, it } from "vitest";
import { compilePattern, normalizeBasePath } from "../../src/server/route-pattern.js";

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
    expect(compilePattern("/d/:dataset/r/:run").match("/d/a%2Fb/r/c%3Fd")).toEqual({ dataset: "a/b", run: "c?d" });
  });
});
