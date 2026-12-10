import { describe, expect, it } from "vitest";
import { compilePattern, normalizeBasePath, relativePath } from "../../src/server/route-pattern.js";

describe("normalizeBasePath", () => {
  it.each([[undefined, "/api"], ["/api", "/api"], ["/api/", "/api"], ["/api//", "/api"], ["/", ""], ["/v1/pelen", "/v1/pelen"]])("%j -> %j", (input, out) => {
    expect(normalizeBasePath(input)).toBe(out);
  });
  it.each(["api", "", "/api?x", "/api#x", "/a b"])("rejects %j", (input) => {
    expect(() => normalizeBasePath(input)).toThrow(TypeError);
  });
});

describe("relativePath", () => {
  it.each([
    ["/api/chat", "/api", "/chat"], ["/api", "/api", "/"], ["/apix/chat", "/api", null], ["/other", "/api", null], ["/chat", "", "/chat"],
  ])("%j under %j -> %j", (pathname, base, out) => { expect(relativePath(pathname, base)).toBe(out); });
});

describe("compilePattern", () => {
  it("matches literals, decoded :params and the /* rest", () => {
    expect(compilePattern("/chat").match("/chat")).toEqual({});
    expect(compilePattern("/chat").match("/chat/")).toBeNull();
    expect(compilePattern("/chat/sessions/:id").match("/chat/sessions/a%20b")).toEqual({ id: "a b" });
    expect(compilePattern("/chat/sessions/:id").match("/chat/sessions/")).toBeNull();
    expect(compilePattern("/chat/sessions/:id").match("/chat/sessions/%E0%A4%A")).toBeNull();
    expect(compilePattern("/eval/*").match("/eval")).toEqual({ "*": "" });
    expect(compilePattern("/eval/*").match("/eval/runs/r1/cancel")).toEqual({ "*": "runs/r1/cancel" });
    expect(compilePattern("/").match("/")).toEqual({});
  });
  it("gives structurally identical patterns the same conflict key", () => {
    expect(compilePattern("/a/:x").key).toBe(compilePattern("/a/:y").key);
    expect(compilePattern("/eval/copilot").key).not.toBe(compilePattern("/eval/*").key);
  });
  it.each(["chat", "/a/*/b", "/a/:", "/a/:1x", "/a/:x/:x", "/a?b", "/a#b", "/a//b", "/a/b*", "/a/:x*"])("rejects invalid pattern %j", (p) => {
    expect(() => compilePattern(p)).toThrow(TypeError);
  });
});
