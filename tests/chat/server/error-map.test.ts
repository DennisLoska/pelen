import { describe, expect, it } from "vitest";
import { ModelNotAllowedError, PelenError, RoutesExhaustedError } from "../../../src/ai/errors.js";
import { SAFE_CHAT_ERROR_MESSAGES, sanitizeChatError, toChatError } from "../../../src/chat/server/error-map.js";
import type { Route } from "../../../src/ai/types.js";
const route: Route = { provider: "p", model: "m" };
describe("chat error mapping", () => {
  it("maps exhausted routes according to rate limits", () => {
    expect(toChatError(new RoutesExhaustedError([{ route, outcome: "failed", code: "rate_limited" }]))).toMatchObject({ code: "rate_limited", retryable: true });
    expect(toChatError(new RoutesExhaustedError([{ route, outcome: "failed", code: "internal" }]))).toMatchObject({ code: "unavailable", retryable: true });
  });
  it("maps request, timeout, invalid output and auth errors safely", () => {
    expect(toChatError(new ModelNotAllowedError(route))).toMatchObject({ code: "bad_request", retryable: false });
    expect(toChatError(Object.assign(new Error(), { name: "TimeoutError" }))).toMatchObject({ code: "timeout", retryable: true });
    expect(toChatError(new PelenError("timeout"))).toMatchObject({ code: "timeout", retryable: true });
    expect(toChatError(new PelenError("invalid_output"))).toMatchObject({ code: "bad_output", retryable: true });
    expect(toChatError(new PelenError("auth"))).toMatchObject({ code: "unavailable", retryable: true });
    expect(toChatError(new PelenError("internal", { status: 403 }))).toMatchObject({ code: "unavailable", retryable: true });
  });
  it("maps unknown errors to internal and never leaks details", () => {
    for (const v of [new Error("x"), "boom", null]) expect(toChatError(v)).toMatchObject({ code: "internal", retryable: false });
    const err = Object.assign(new PelenError("internal"), { message: 'sk-ant-api03-SECRET upstream said: {"error":"invalid x-api-key"}', cause: new Error("Bearer sk-SECRET") });
    const json = JSON.stringify(toChatError(err)); expect(json).not.toMatch(/SECRET|sk-|x-api-key/);
  });
  it("uses only safe messages and sanitizes invalid output", () => {
    for (const value of [new Error("secret"), new PelenError("timeout"), "x"]) expect(Object.values(SAFE_CHAT_ERROR_MESSAGES)).toContain(toChatError(value).message);
    expect(sanitizeChatError({ code: "bad-code" as never, message: "x".repeat(600), retryable: true }).code).toBe("internal");
    expect(sanitizeChatError({ code: "internal", message: "x".repeat(600), retryable: true }).message).toHaveLength(500);
  });
});
