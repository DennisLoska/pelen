import { afterEach, describe, expect, it, vi } from "vitest";

import { createEvalClient, evalEndpoints } from "../../src/eval/index.js";

const jsonResponse = () =>
  new Response("[]", { headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("evalEndpoints", () => {
  it.each([
    [undefined, { base: "/api/eval" }],
    ["/api", { base: "/api/eval" }],
    ["/api/", { base: "/api/eval" }],
    ["/v1/pelen//", { base: "/v1/pelen/eval" }],
    ["", { base: "/eval" }],
    ["/", { base: "/eval" }],
    ["https://api.example.com/api/", { base: "https://api.example.com/api/eval" }],
  ])("derives endpoints from apiBase %j", (apiBase, expected) => {
    expect(evalEndpoints(apiBase)).toEqual(expected);
  });

  it.each(["/api?x=1", "/api#frag"])("rejects %j with TypeError", (apiBase) => {
    expect(() => evalEndpoints(apiBase)).toThrow(/apiBase/);
    expect(() => evalEndpoints(apiBase)).toThrow(TypeError);
  });
});

describe("createEvalClient defaults", () => {
  it("calls /api/eval/datasets when created without options", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse());

    await createEvalClient({ fetch }).listDatasets();

    expect(fetch.mock.calls[0]![0]).toBe("/api/eval/datasets");
  });

  it("derives the eval root from apiBase", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse());

    await createEvalClient({ apiBase: "/v1", fetch }).listDatasets();

    expect(fetch.mock.calls[0]![0]).toBe("/v1/eval/datasets");
  });

  it("lets an explicit baseUrl win over apiBase", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse());

    await createEvalClient({ baseUrl: "/root/eval/", apiBase: "/ignored", fetch }).listDatasets();

    expect(fetch.mock.calls[0]![0]).toBe("/root/eval/datasets");
  });
});
