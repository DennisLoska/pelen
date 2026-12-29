import { describe, expect, it, vi } from "vitest";
import { createAiSettingsService } from "../../../src/chat/server/ai-settings-service.js";
import {
  createAiSettingsHandler,
  createAiSettingsLadderHandlers,
  createAiSettingsModelsHandler,
  createAiSettingsVoiceHandler,
  createChatEngine,
  createChatHandler,
  createChatSessionsHandler,
  createHonoChatRoute,
  memorySessionStore,
} from "../../../src/chat/server/index.js";
import { fakeRouter } from "./fakes.js";

type Csrf = false | { allowedOrigins?: readonly string[]; allowedHosts?: readonly string[] };
type Handler = (req: Request) => Promise<Response>;
interface Options {
  authorize: (req: Request) => null;
  csrf?: Csrf;
}

const ORIGIN = "http://app.local";
const PARTNER = "https://partner.example";
const engine = createChatEngine({ router: fakeRouter, store: memorySessionStore() });
const service = createAiSettingsService({
  router: fakeRouter,
  getOverride: () => null,
  setOverride: () => {},
});

// `authorize` returns null, so 401 proves that a request got past the Origin Guard.
const handlers: [name: string, method: string, path: string, create: (options: Options) => Handler][] = [
  ["createChatHandler({ engine })", "POST", "/", (o) => createChatHandler({ engine, ...o })],
  ["createChatHandler({ router })", "POST", "/", (o) => createChatHandler({ router: fakeRouter, ...o })],
  [
    "createHonoChatRoute",
    "POST",
    "/",
    (o) => {
      const route = createHonoChatRoute({ engine, ...o });
      return (raw) => route({ req: { raw } });
    },
  ],
  ["createChatSessionsHandler PATCH", "PATCH", "/s1", (o) => createChatSessionsHandler({ engine, ...o })],
  ["createChatSessionsHandler DELETE", "DELETE", "/s1", (o) => createChatSessionsHandler({ engine, ...o })],
  [
    "createAiSettingsHandler (callbacks)",
    "PUT",
    "/",
    (o) => createAiSettingsHandler({ router: fakeRouter, getOverride: () => null, setOverride: () => {}, ...o }),
  ],
  ["createAiSettingsHandler (service)", "DELETE", "/", (o) => createAiSettingsHandler({ service, ...o })],
  ["createAiSettingsLadderHandlers().ladder", "PUT", "/", (o) => createAiSettingsLadderHandlers({ service, ...o }).ladder],
  ["createAiSettingsLadderHandlers().models", "POST", "/", (o) => createAiSettingsLadderHandlers({ service, ...o }).models],
  ["createAiSettingsModelsHandler", "PUT", "/", (o) => createAiSettingsModelsHandler({ service, ...o })],
  ["createAiSettingsVoiceHandler", "PUT", "/", (o) => createAiSettingsVoiceHandler({ service, ...o })],
];

const send = (method: string, path: string, headers: Record<string, string> = {}): Request =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(method === "GET" ? {} : { body: "{}" }),
  });

const CROSS_ORIGIN: [name: string, headers: Record<string, string>][] = [
  ["a foreign Origin", { origin: "https://evil.example" }],
  ["Origin: null", { origin: "null" }],
  ["another localhost port", { origin: "http://app.local:5173", "sec-fetch-site": "same-site" }],
  ["Sec-Fetch-Site: cross-site", { "sec-fetch-site": "cross-site" }],
];

describe.each(handlers)("csrf option of %s", (_name, method, path, create) => {
  const setup = (csrf?: Csrf) => {
    const authorize = vi.fn(() => null);
    return { authorize, handler: create({ authorize, ...(csrf !== undefined ? { csrf } : {}) }) };
  };

  it.each(CROSS_ORIGIN)("accepts %s when omitted or false", async (_case, headers) => {
    for (const csrf of [undefined, false] as const) {
      const { handler, authorize } = setup(csrf);
      expect((await handler(send(method, path, headers))).status).toBe(401);
      expect(authorize).toHaveBeenCalledTimes(1);
    }
  });

  it.each(CROSS_ORIGIN)("rejects %s with csrf: {} before authorize and the body", async (_case, headers) => {
    const { handler, authorize } = setup({});
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const pull = vi.fn();
    const req = new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
      duplex: "half",
    } as RequestInit);

    const res = await handler(req);

    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      error: { code: "unauthorized", message: "Cross-origin requests are not allowed.", retryable: false },
    });
    expect(authorize).not.toHaveBeenCalled();
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("accepts same-origin, non-browser and allowlisted requests", async () => {
    const strict = setup({}).handler;
    expect((await strict(send(method, path, { origin: ORIGIN }))).status).toBe(401);
    expect((await strict(send(method, path, { "sec-fetch-site": "same-origin" }))).status).toBe(401);
    expect((await strict(send(method, path))).status).toBe(401);

    const partner = send(method, path, { origin: PARTNER, "sec-fetch-site": "cross-site" });
    expect((await setup({ allowedOrigins: [PARTNER] }).handler(partner)).status).toBe(401);
  });

  it("validates the option when the handler is created", () => {
    for (const csrf of [null, true, [], { allowedOrigins: ["https://*.example"] }, { allowedHosts: ["http://x"] }]) {
      expect(() => setup(csrf as unknown as Csrf)).toThrow(TypeError);
    }
  });
});

describe("csrf.allowedHosts on safe methods", () => {
  it.each([
    ["createChatSessionsHandler", (o: Options) => createChatSessionsHandler({ engine, ...o })],
    ["createAiSettingsHandler", (o: Options) => createAiSettingsHandler({ service, ...o })],
  ])("%s rejects a GET for another host", async (_name, create) => {
    const authorize = vi.fn(() => null);
    const get = () => send("GET", "/");
    expect((await create({ authorize, csrf: { allowedHosts: ["app.local"] } })(get())).status).toBe(401);
    expect((await create({ authorize, csrf: { allowedHosts: ["other.local"] } })(get())).status).toBe(403);
    expect(authorize).toHaveBeenCalledTimes(1);
  });
});
