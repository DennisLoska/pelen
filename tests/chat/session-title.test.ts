import { describe, expect, it } from "vitest";
import { MAX_CHAT_SESSION_TITLE_CHARS, normalizeChatSessionTitle } from "../../src/chat/index.js";

describe("normalizeChatSessionTitle", () => {
  it.each([
    ["  Launch   plan  ", "Launch plan"],
    ["Line one\r\nline\ttwo", "Line one line two"],
    ["a\u0000\u001f\u007fb", "a b"],
    ["\u00a0Caf\u00e9\u2003menu\u00a0", "Caf\u00e9 menu"],
  ])("normalizes %j", (input, expected) => {
    expect(normalizeChatSessionTitle(input)).toBe(expected);
  });

  it.each(["", "   ", "\n\t", "\u0000\u007f"])("rejects the empty title %j", (input) => {
    expect(normalizeChatSessionTitle(input)).toBeNull();
  });

  it("limits titles to 200 UTF-16 code units after normalizing", () => {
    expect(MAX_CHAT_SESSION_TITLE_CHARS).toBe(200);
    expect(normalizeChatSessionTitle("x".repeat(200))).toHaveLength(200);
    expect(normalizeChatSessionTitle("x".repeat(201))).toBeNull();
    expect(normalizeChatSessionTitle(`  ${"x".repeat(200)}  `)).toHaveLength(200);
    expect(normalizeChatSessionTitle("\u{1F600}".repeat(100))).toHaveLength(200);
    expect(normalizeChatSessionTitle("\u{1F600}".repeat(101))).toBeNull();
  });
});
