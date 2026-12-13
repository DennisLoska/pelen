import { describe, expect, it, vi } from "vitest";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { MOUNT, type InternalRoute, type MountEnv, type MountResult } from "../../src/server/internal.js";
import { chatRoute, createPelenServer, type PelenFeatureName, type PelenRoute } from "../../src/server/index.js";
import { fakeAdapter, fakeRouter, readSSE } from "../chat/server/fakes.js";
import { chatHeaders, chatPost, url } from "./helpers.js";

const handler = () => new Response("ok");

function mountFeature<Name extends PelenFeatureName>(name: Name, mount: (env: MountEnv) => MountResult) {
  return { name, [MOUNT]: mount };
}

function route(feature: PelenFeatureName, methods: InternalRoute["methods"], pattern: string, impl?: InternalRoute["handler"]): InternalRoute {
  return { feature, methods, pattern, maxBodyBytes: 1_048_576, handler: impl ?? (async () => new Response(feature)) };
}

describe("Custom Route shadowing cannot be bypassed with encoded or empty segments", () => {
  const setup = () => {
    const shadow = vi.fn((_req: Request, { params }: { params: Readonly<Record<string, string>> }) => new Response(`shadow:${params.id}`));
    const wildcard = vi.fn(async () => new Response("eval-wildcard"));
    const pelen = createPelenServer({
      routes: [{ method: "DELETE", path: "/eval/datasets/:id", handler: shadow }],
      eval: mountFeature("eval", () => ({
        routes: [route("eval", ["GET", "POST", "PUT", "DELETE"], "/eval/*", wildcard)],
        features: ["eval"],
      })),
    });
    return { pelen, shadow, wildcard };
  };

  it("routes an encoded literal to the shadowing Custom Route", async () => {
    const { pelen, wildcard } = setup();
    const res = await pelen(new Request(url("/api/eval/%64atasets/x"), { method: "DELETE" }));
    expect(await res.text()).toBe("shadow:x");
    expect(wildcard).not.toHaveBeenCalled();
  });

  it.each(["/api/eval//datasets/x", "/api/eval/datasets/x/", "/api/eval/datasets//x"])("404s %s instead of falling through to /eval/*", async (path) => {
    const { pelen, shadow, wildcard } = setup();
    const res = await pelen(new Request(url(path), { method: "DELETE" }));
    expect(res.status).toBe(404);
    expect(shadow).not.toHaveBeenCalled();
    expect(wildcard).not.toHaveBeenCalled();
  });

  it("404s a separator smuggled into the wildcard rest", async () => {
    const { pelen, wildcard } = setup();
    expect((await pelen(new Request(url("/api/eval/datasets%2Fx"), { method: "DELETE" }))).status).toBe(404);
    expect((await pelen(new Request(url("/api/eval/..%2F..%2Fsecrets")))).status).toBe(404);
    expect(wildcard).not.toHaveBeenCalled();
  });
});

describe("feature mounting", () => {
  it("mounts settings first, shares its accessor with chat, and threads ctx through ctxOf", async () => {
    const order: string[] = [];
    const getOverride = () => null;
    let chatEnv: MountEnv | undefined;
    const pelen = createPelenServer<{ userId: string }>({
      authorize: () => ({ userId: "u1" }),
      chat: mountFeature("chat", (env) => {
        order.push("chat");
        chatEnv = env;
        return {
          routes: [route("chat", ["GET"], "/chat/me", async (req) => Response.json(env.ctxOf(req)))],
          features: ["chat", "sessions"],
        };
      }),
      settings: mountFeature("settings", () => {
        order.push("settings");
        return { routes: [], features: ["settings"], settings: { router: fakeRouter, getOverride } };
      }),
    });
    expect(order).toEqual(["settings", "chat"]);
    expect(chatEnv?.settings?.getOverride).toBe(getOverride);
    expect(chatEnv).toMatchObject({ basePath: "/api", heartbeatMs: 15_000, router: undefined });
    expect(await (await pelen(new Request(url("/api/chat/me")))).json()).toEqual({ userId: "u1" });
  });

  it("passes basePath, router and heartbeatMs to features and reports feature errors with ctx", async () => {
    const onError = vi.fn();
    let seen: MountEnv | undefined;
    const pelen = createPelenServer<{ userId: string }>({
      basePath: "/",
      router: fakeRouter,
      heartbeatMs: 0,
      onError,
      authorize: () => ({ userId: "u2" }),
      system: mountFeature("system", (env) => {
        seen = env;
        env.report(new Error("direct"), { feature: "system" });
        return {
          routes: [
            route("system", ["GET"], "/system", async () => {
              throw new Error("sampler sk-test-SECRET");
            }),
          ],
          features: ["system"],
        };
      }),
    });
    expect(seen).toMatchObject({ basePath: "", router: fakeRouter, heartbeatMs: 0 });
    const req = new Request(url("/system"));
    const res = await pelen(req);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("SECRET");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "direct" }), { feature: "system" });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "sampler sk-test-SECRET" }), {
      feature: "system",
      ctx: { userId: "u2" },
      request: req,
    });
  });

  it("applies per-method content types and the chat protocol gate to feature routes", async () => {
    const pelen = createPelenServer({
      chat: mountFeature("chat", () => ({
        routes: [
          {
            ...route("chat", ["POST", "PUT"], "/chat"),
            chatProtocol: true,
            contentTypes: (method) => (method === "POST" ? ["application/json"] : undefined),
          },
        ],
        features: ["chat"],
      })),
    });
    const put = await pelen(new Request(url("/api/chat"), { method: "PUT", headers: { "content-type": "image/png" }, body: "x" }));
    expect(put.status).toBe(200);
    const post = await pelen(new Request(url("/api/chat"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(post.status).toBe(400);
    expect(await pelen(chatPost("/api/chat")).then((r) => r.status)).toBe(200);
  });

  it("answers a sanitized 500 when the pipeline itself throws", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer({
      onError,
      eval: mountFeature("eval", () => ({
        routes: [
          {
            ...route("eval", ["POST"], "/eval/*"),
            contentTypes: () => {
              throw new Error("rule sk-test-SECRET");
            },
          },
        ],
        features: ["eval"],
      })),
    });
    const req = new Request(url("/api/eval/x"), { method: "POST", body: "{}" });
    const res = await pelen(req);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("SECRET");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "rule sk-test-SECRET" }), {
      feature: "server",
      request: req,
    });
  });

  it("rejects a feature route that conflicts with a Custom Route", () => {
    expect(() =>
      createPelenServer({
        routes: [{ method: "GET", path: "/system", handler }],
        system: mountFeature("system", () => ({ routes: [route("system", ["GET"], "/system")], features: ["system"] })),
      }),
    ).toThrow(/conflicts with GET "\/api\/system"/);
  });
});

describe("construction validation", () => {
  const base: PelenRoute = { method: "GET", path: "/a", handler };

  it.each<[string, () => unknown]>([
    ["routes not an array", () => createPelenServer({ routes: {} as never })],
    ["null route", () => createPelenServer({ routes: [null as never] })],
    ["authorize not a function", () => createPelenServer({ authorize: "yes" as never })],
    ["onError not a function", () => createPelenServer({ onError: 1 as never })],
    ["health not an object", () => createPelenServer({ health: "on" as never })],
    ["health.details not a function", () => createPelenServer({ health: { details: {} as never } })],
    ["heartbeatMs not a number", () => createPelenServer({ heartbeatMs: "1" as never })],
    ["contentTypes empty", () => createPelenServer({ routes: [{ ...base, contentTypes: [] }] })],
    ["contentTypes uppercase", () => createPelenServer({ routes: [{ ...base, contentTypes: ["Application/JSON"] }] })],
    ["contentTypes with params", () => createPelenServer({ routes: [{ ...base, contentTypes: ["application/json; charset=utf-8"] }] })],
    ["maxBodyBytes fractional", () => createPelenServer({ routes: [{ ...base, maxBodyBytes: 1.5 }] })],
    ["lowercase method", () => createPelenServer({ routes: [{ ...base, method: "get" as never }] })],
    ["method not string/array", () => createPelenServer({ routes: [{ ...base, method: 1 as never }] })],
    ["non-canonical path", () => createPelenServer({ routes: [{ ...base, path: "/café" }] })],
    ["non-canonical basePath", () => createPelenServer({ basePath: "/a/../b" })],
    ["duplicate across a method list", () => createPelenServer({ routes: [base, { ...base, method: ["POST", "GET"] }] })],
  ])("throws TypeError for %s", (_name, build) => {
    expect(build).toThrow(TypeError);
  });

  it("dedupes repeated methods and freezes the manifest", () => {
    const pelen = createPelenServer({ health: false, routes: [{ ...base, method: ["GET", "GET", "HEAD"] }] });
    expect(pelen.routes).toEqual([{ feature: "route", methods: ["GET", "HEAD"], path: "/api/a", public: false }]);
    expect(Object.isFrozen(pelen.routes)).toBe(true);
    expect(Object.isFrozen(pelen.routes[0])).toBe(true);
    expect(pelen.fetch).toBe(pelen);
  });

  it("maps the root pattern to the Base Path itself in the manifest and router", async () => {
    const atApi = createPelenServer({ health: false, routes: [{ ...base, path: "/" }] });
    expect(atApi.routes[0]?.path).toBe("/api");
    expect((await atApi(new Request(url("/api")))).status).toBe(200);
    const atRoot = createPelenServer({ basePath: "/", health: false, routes: [{ ...base, path: "/" }] });
    expect(atRoot.routes[0]?.path).toBe("/");
    expect((await atRoot(new Request(url("/")))).status).toBe(200);
  });
});

describe("pipeline edges", () => {
  it("reports a throwing health details() as a server error with a sanitized 500", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer({
      onError,
      health: {
        details: () => {
          throw new Error("probe sk-test-SECRET");
        },
      },
    });
    const req = new Request(url("/api/health"));
    const res = await pelen(req);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("SECRET");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "probe sk-test-SECRET" }), {
      feature: "server",
      request: req,
    });
  });

  it("reports a public route error without ctx", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer<{ userId: string }>({
      authorize: () => ({ userId: "u1" }),
      onError,
      routes: [
        {
          method: "GET",
          path: "/open",
          public: true,
          handler: () => {
            throw new Error("open failed");
          },
        },
      ],
    });
    const req = new Request(url("/api/open"));
    expect((await pelen(req)).status).toBe(500);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), { feature: "route", request: req });
  });

  it("treats only public: true as public", async () => {
    const authorize = vi.fn(() => null);
    const pelen = createPelenServer<{ userId: string }>({
      authorize,
      routes: [{ method: "GET", path: "/x", public: "yes" as never, handler }],
    });
    expect((await pelen(new Request(url("/api/x")))).status).toBe(401);
    expect(authorize).toHaveBeenCalledTimes(1);
  });

  it("ignores a non-numeric declared length and checks HEAD against GET-only routes", async () => {
    const pelen = createPelenServer({ routes: [{ method: ["GET", "POST"], path: "/x", maxBodyBytes: 5, handler }] });
    const res = await pelen(new Request(url("/api/x"), { method: "POST", headers: { "content-length": "abc" }, body: "x" }));
    expect(res.status).toBe(200);
    const head = await pelen(new Request(url("/api/x"), { method: "HEAD" }));
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("GET, POST");
  });
});

describe("chatRoute hardening", () => {
  const turn = { text: "hi", reasoning: "", toolCalls: [], finish: "stop" as const };

  it("still enforces the chat protocol header when the route object is spread (gate symbol dropped)", async () => {
    const authorize = vi.fn(() => "u1");
    const engine = createChatEngine<string>({ router: fakeRouter, streamAdapter: fakeAdapter([turn]).adapter });
    const pelen = createPelenServer({ authorize, routes: [{ ...chatRoute({ path: "/c", engine }) }] });
    const res = await pelen(new Request(url("/api/c"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Unsupported chat protocol version.", retryable: false } });
  });

  it("works as a public route and caps the streamed body", async () => {
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: fakeAdapter([turn]).adapter });
    const pelen = createPelenServer<undefined>({
      authorize: () => null,
      routes: [{ ...chatRoute({ path: "/c", engine, maxBodyBytes: 64 }), public: true }],
    });
    const ok = await pelen(chatPost("/api/c"));
    expect(ok.status).toBe(200);
    expect((await readSSE(ok)).map((e) => e.type)).toContain("done");
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: "x".repeat(200) } })));
        controller.close();
      },
    });
    const big = await pelen(
      new Request(url("/api/c"), { method: "POST", headers: chatHeaders, body: stream, duplex: "half" } as RequestInit),
    );
    expect(big.status).toBe(413);
  });
});
