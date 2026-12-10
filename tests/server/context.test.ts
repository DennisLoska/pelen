import { describe, expect, it, vi } from "vitest";
import { requestState, setRequestState, type RequestState } from "../../src/server/context.js";

describe("request state", () => {
  it("stores state per Request object identity", () => {
    const req = new Request("http://x/api/chat", { method: "POST" });
    const state: RequestState = { ctx: { user: "u1" }, heartbeatMs: 15_000, report: vi.fn() };
    setRequestState(req, state);
    expect(requestState(req)).toBe(state);
    // A clone or a new Request with the same URL is a different identity.
    expect(() => requestState(req.clone())).toThrow("pelen: request was not dispatched by createPelenServer");
    expect(() => requestState(new Request("http://x/api/chat", { method: "POST" }))).toThrow(Error);
  });

  it("distinguishes an undefined ctx from missing state", () => {
    const req = new Request("http://x/");
    setRequestState(req, { ctx: undefined, heartbeatMs: 0, report: () => {} });
    expect(requestState(req).ctx).toBeUndefined();
  });
});
