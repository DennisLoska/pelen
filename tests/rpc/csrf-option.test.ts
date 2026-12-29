import { createTRPCClient, httpBatchLink, TRPCClientError } from "@trpc/client";
import { describe, expect, it, vi } from "vitest";
import { createChatEngine, memorySessionStore } from "../../src/chat/server/index.js";
import { createEvalEngine, memoryEvalStore } from "../../src/eval/server/index.js";
import {
  createHonoTrpcRoute,
  createPelenFetchHandler,
  createPelenTrpc,
  type CreatePelenFetchHandlerOptions,
} from "../../src/rpc/server/index.js";
import { aiSettingsFeature, chatFeature, createPelenServer, evalFeature } from "../../src/server/index.js";
import { createTestRouter, scriptedProvider } from "../../src/testing/index.js";
import { fakeAdapter, fakeRouter } from "../chat/server/fakes.js";

const PARTNER = "https://partner.example";
const t = createPelenTrpc();
const appRouter = t.router({
  counter: t.router({
    read: t.procedure.query(() => 1),
    bump: t.procedure.mutation(() => 2),
  }),
});
type Csrf = CreatePelenFetchHandlerOptions<typeof appRouter>["csrf"];

function setup(csrf?: Csrf) {
  const createContext = vi.fn(() => ({}));
  const options = { router: appRouter, createContext, ...(csrf !== undefined ? { csrf } : {}) };
  const hono = createHonoTrpcRoute(options);
  return {
    createContext,
    handlers: [createPelenFetchHandler(options), (raw: Request) => hono({ req: { raw } })],
  };
}

const bump = (headers: Record<string, string>): Request =>
  new Request("http://app.local/api/trpc/counter.bump", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: "{}",
  });

describe("createPelenFetchHandler and createHonoTrpcRoute csrf option", () => {
  it.each([
    ["a foreign Origin", { origin: "https://evil.example" }],
    ["Origin: null", { origin: "null" }],
    ["Sec-Fetch-Site: same-site", { origin: "http://app.local:5173", "sec-fetch-site": "same-site" }],
    ["Sec-Fetch-Site: cross-site", { "sec-fetch-site": "cross-site" }],
  ])("handles %s only when opted in", async (_case, headers) => {
    for (const csrf of [undefined, false] as const) {
      for (const handler of setup(csrf).handlers) {
        expect((await handler(bump(headers))).status).toBe(200);
      }
    }
    const { handlers, createContext } = setup({});
    for (const handler of handlers) {
      const res = await handler(bump(headers));
      expect(res.status).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({
        error: {
          message: "Cross-origin requests are not allowed.",
          code: -32003,
          data: { code: "FORBIDDEN", httpStatus: 403 },
        },
      });
    }
    expect(createContext).not.toHaveBeenCalled();
  });

  it("does not read or wait for the body of a rejected request", async () => {
    const pull = vi.fn();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const req = new Request("http://app.local/api/trpc/counter.bump", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
      duplex: "half",
    } as RequestInit);
    expect((await setup({}).handlers[0]!(req)).status).toBe(403);
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("surfaces a FORBIDDEN TRPCClientError to a batching tRPC client", async () => {
    const handler = setup({}).handlers[0]!;
    const client = createTRPCClient<typeof appRouter>({
      links: [
        httpBatchLink({
          url: "http://app.local/api/trpc",
          headers: { origin: "https://evil.example" },
          fetch: (input, init) => handler(new Request(input as string, init as RequestInit)),
        }),
      ],
    });
    const errors = await Promise.all(
      [client.counter.bump.mutate(), client.counter.bump.mutate()].map((call) => call.catch((err: unknown) => err)),
    );
    for (const error of errors) {
      expect(error).toBeInstanceOf(TRPCClientError);
      expect((error as TRPCClientError<typeof appRouter>).data).toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
    }
  });

  it("accepts same-origin, non-browser and allowlisted requests, and guards hosts on GET", async () => {
    const strict = setup({}).handlers[0]!;
    expect((await strict(bump({ origin: "http://app.local" }))).status).toBe(200);
    expect((await strict(bump({}))).status).toBe(200);
    const partner = bump({ origin: PARTNER, "sec-fetch-site": "cross-site" });
    expect((await setup({ allowedOrigins: [PARTNER] }).handlers[0]!(partner)).status).toBe(200);

    const read = () => new Request("http://app.local/api/trpc/counter.read");
    expect((await setup({ allowedHosts: ["app.local"] }).handlers[0]!(read())).status).toBe(200);
    expect((await setup({ allowedHosts: ["other.local"] }).handlers[0]!(read())).status).toBe(403);
  });

  it("validates the option at construction", () => {
    for (const csrf of [null, true, { allowedOrigins: ["https://a.example/"] }, { allowedHosts: ["*"] }]) {
      expect(() => setup(csrf as unknown as Csrf)).toThrow(TypeError);
    }
  });
});

describe("createPelenServer applies its Origin Guard once", () => {
  const { router } = createTestRouter({
    providers: [scriptedProvider("openai", [], { defaultModel: "gpt-4o-mini-transcribe" })],
  });
  const server = createPelenServer({
    router,
    csrf: { allowedOrigins: [PARTNER] },
    chat: chatFeature({
      engine: createChatEngine({
        router: fakeRouter,
        store: memorySessionStore(),
        streamAdapter: fakeAdapter([{ text: "hi", reasoning: "", toolCalls: [], finish: "stop" }]).adapter,
      }),
    }),
    settings: aiSettingsFeature({ ladder: true, models: true, voice: true }),
    eval: evalFeature({ engine: createEvalEngine({ store: memoryEvalStore() }) }),
    routes: [
      {
        method: "POST",
        path: "/trpc/*",
        handler: createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" }),
      },
    ],
  });

  it.each([
    ["chat", "POST", "/chat", { message: { content: "Hi" } }, 200],
    ["chat sessions", "PATCH", "/chat/sessions/missing", { title: "New" }, 404],
    ["settings", "PUT", "/ai/settings", { provider: 1 }, 400],
    ["the settings ladder", "PUT", "/ai/settings/ladder", { provider: 1 }, 400],
    ["the settings ladder models", "POST", "/ai/settings/ladder/models", { provider: 1 }, 400],
    ["the settings models", "PUT", "/ai/settings/models", { provider: 1 }, 400],
    ["the settings voice", "PUT", "/ai/settings/voice", { provider: 1 }, 400],
    ["eval", "POST", "/eval/datasets", { name: "Support" }, 201],
    ["a tRPC Custom Route", "POST", "/trpc/counter.bump", {}, 200],
  ])("lets an allowedOrigins entry reach %s", async (_name, method, path, body, status) => {
    const request = (origin: string) =>
      new Request(`http://app.local/api${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "x-pelen-chat": "1",
          origin,
          "sec-fetch-site": "cross-site",
        },
        body: JSON.stringify(body),
      });
    const allowed = await server(request(PARTNER));
    expect(allowed.status).toBe(status);
    await allowed.text();
    expect((await server(request("https://evil.example"))).status).toBe(403);
  });
});
