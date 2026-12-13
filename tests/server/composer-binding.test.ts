import { afterEach, describe, expect, it, vi } from "vitest";
import { createChatEngine, type ChatEngine } from "../../src/chat/server/chat-engine.js";
import { chatRoute, createPelenServer, type PelenRoute, type PelenRouteContext } from "../../src/server/index.js";
import { fakeAdapter, fakeRouter } from "../chat/server/fakes.js";
import { url } from "./helpers.js";

const get = (path: string) => new Request(url(path));

describe("receiver binding", () => {
  it("calls a class-based Custom Route handler with the route as `this`", async () => {
    class GreetRoute implements PelenRoute {
      readonly method = "GET" as const;
      readonly path = "/greet/:name";
      readonly greeting = "hello";
      handler(_req: Request, { params }: PelenRouteContext<undefined>): Response {
        return Response.json({ text: `${this.greeting} ${params.name}` });
      }
    }
    const pelen = createPelenServer({ routes: [new GreetRoute()] });
    const res = await pelen(get("/api/greet/ada"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "hello ada" });
  });

  it("calls an object-method Custom Route handler with the route as `this`", async () => {
    const route = {
      method: "GET" as const,
      path: "/count",
      hits: 0,
      handler(this: { hits: number }): Response {
        this.hits += 1;
        return Response.json({ hits: this.hits });
      },
    };
    const pelen = createPelenServer({ routes: [route] });
    await pelen(get("/api/count"));
    expect(await (await pelen(get("/api/count"))).json()).toEqual({ hits: 2 });
  });

  it("calls health.details with the health options as `this`", async () => {
    const health = {
      mode: "offline",
      details(this: { mode: string }): Record<string, unknown> {
        return { mode: this.mode };
      },
    };
    const pelen = createPelenServer({ health });
    const res = await pelen(get("/api/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", mode: "offline" });
  });

  it("calls onError with the options object as `this`", async () => {
    const seen: unknown[] = [];
    const options = {
      label: "server-a",
      onError(this: { label: string }): void {
        seen.push(this.label);
      },
      routes: [
        {
          method: "GET" as const,
          path: "/boom",
          handler: (): Response => {
            throw new Error("boom");
          },
        },
      ],
    };
    const res = await createPelenServer(options)(get("/api/boom"));
    expect(res.status).toBe(500);
    expect(seen).toEqual(["server-a"]);
  });
});

describe("onError failures never escape", () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  afterEach(() => unhandled.mockClear());

  const boomRoute = {
    method: "GET" as const,
    path: "/boom",
    handler: (): Response => {
      throw new Error("boom");
    },
  };

  it("swallows a sync throw from onError", async () => {
    const onError = vi.fn(() => {
      throw new Error("logger down");
    });
    const res = await createPelenServer({ onError, routes: [boomRoute] })(get("/api/boom"));
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal");
    expect(onError).toHaveBeenCalledOnce();
  });

  it("swallows a rejection from an async onError (no unhandled rejection)", async () => {
    const onError = vi.fn(async () => {
      throw new Error("async logger down");
    });
    const res = await createPelenServer({ onError, routes: [boomRoute] })(get("/api/boom"));
    expect(res.status).toBe(500);
    expect(onError).toHaveBeenCalledOnce();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("chatRoute engine validation", () => {
  it("throws a TypeError when the engine is missing", () => {
    expect(() => chatRoute({ path: "/c" } as never)).toThrow(TypeError);
  });

  it("throws a TypeError when the engine was not built by createChatEngine", () => {
    const fake = { prepareTurn: () => undefined } as unknown as ChatEngine;
    expect(() => chatRoute({ path: "/c", engine: fake })).toThrow(
      "chatRoute({ engine }) requires an engine created by createChatEngine().",
    );
  });

  it("accepts an engine built by createChatEngine", () => {
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: fakeAdapter([]).adapter });
    expect(() => chatRoute({ path: "/c", engine })).not.toThrow();
  });
});
