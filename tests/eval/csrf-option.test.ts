import { describe, expect, it, vi } from "vitest";
import {
  createEvalEngine,
  createEvalHandler,
  memoryEvalStore,
  type CreateEvalHandlerOptions,
} from "../../src/eval/server/index.js";

const PARTNER = "https://partner.example";

function setup(csrf?: CreateEvalHandlerOptions["csrf"]) {
  const authorize = vi.fn(() => true);
  const engine = createEvalEngine({ store: memoryEvalStore() });
  const handler = createEvalHandler({ engine, authorize, ...(csrf !== undefined ? { csrf } : {}) });
  return { authorize, engine, handler };
}

const createDataset = (headers: Record<string, string>): Request =>
  new Request("http://app.local/api/eval/datasets", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ name: "Support" }),
  });

describe("createEvalHandler csrf option", () => {
  it.each([
    ["a foreign Origin", { origin: "https://evil.example" }],
    ["Origin: null", { origin: "null" }],
    ["Sec-Fetch-Site: same-site", { origin: "http://app.local:5173", "sec-fetch-site": "same-site" }],
    ["Sec-Fetch-Site: cross-site", { "sec-fetch-site": "cross-site" }],
  ])("handles %s only when opted in", async (_case, headers) => {
    for (const csrf of [undefined, false] as const) {
      expect((await setup(csrf).handler(createDataset(headers))).status).toBe(201);
    }

    const { handler, authorize, engine } = setup({});
    const res = await handler(createDataset(headers));
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      error: { code: "forbidden", message: "Cross-origin requests are not allowed.", retryable: false },
    });
    expect(authorize).not.toHaveBeenCalled();
    expect(await engine.listDatasets()).toEqual([]);
  });

  it("does not read or wait for the body of a rejected request", async () => {
    const pull = vi.fn();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const req = new Request("http://app.local/api/eval/datasets", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
      duplex: "half",
    } as RequestInit);
    expect((await setup({}).handler(req)).status).toBe(403);
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("accepts same-origin, non-browser and allowlisted requests", async () => {
    const strict = setup({}).handler;
    expect((await strict(createDataset({ origin: "http://app.local" }))).status).toBe(201);
    expect((await strict(createDataset({}))).status).toBe(201);
    const partner = createDataset({ origin: PARTNER, "sec-fetch-site": "cross-site" });
    expect((await setup({ allowedOrigins: [PARTNER] }).handler(partner)).status).toBe(201);
  });

  it("checks allowedHosts on GET and validates the option at construction", async () => {
    const get = () => new Request("http://app.local/api/eval/datasets");
    expect((await setup({ allowedHosts: ["app.local"] }).handler(get())).status).toBe(200);
    expect((await setup({ allowedHosts: ["other.local"] }).handler(get())).status).toBe(403);
    for (const csrf of [null, true, { allowedOrigins: ["https://a.example/"] }, { allowedHosts: ["*"] }]) {
      expect(() => setup(csrf as unknown as { allowedOrigins: string[] })).toThrow(TypeError);
    }
  });
});
