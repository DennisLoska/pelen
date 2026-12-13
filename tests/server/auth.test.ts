/* eslint @typescript-eslint/no-unused-vars: ["error", { "argsIgnorePattern": "^_req$" }] -- Route spies keep the Request parameter even when they must never run. */
import { describe, expect, it, vi } from "vitest";
import { createPelenServer, type PelenRoute } from "../../src/server/index.js";
import { url } from "./helpers.js";

type User = { userId: string };
const echoCtx: PelenRoute<User> = {
  method: ["GET", "POST"],
  path: "/me",
  handler: (_req, { ctx }) => Response.json(ctx ?? null),
};

describe("authorize", () => {
  it("calls authorize exactly once and threads ctx to Custom Routes", async () => {
    const authorize = vi.fn(async (req: Request) => ({ userId: req.headers.get("x-user") ?? "anon" }));
    const pelen = createPelenServer<User>({ authorize, routes: [echoCtx] });
    const res = await pelen(new Request(url("/api/me"), { headers: { "x-user": "u1" } }));
    expect(await res.json()).toEqual({ userId: "u1" });
    expect(authorize).toHaveBeenCalledTimes(1);
  });

  it("keeps ctx distinct across interleaved concurrent requests", async () => {
    const pelen = createPelenServer<User>({
      authorize: async (req) => {
        await new Promise((resolve) => setTimeout(resolve, Number(req.headers.get("x-delay"))));
        return { userId: req.headers.get("x-user")! };
      },
      routes: [
        {
          method: "GET",
          path: "/me",
          handler: async (_req, { ctx }) => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            return Response.json(ctx);
          },
        },
      ],
    });
    const [a, b] = await Promise.all([
      pelen(new Request(url("/api/me"), { headers: { "x-user": "a", "x-delay": "20" } })),
      pelen(new Request(url("/api/me"), { headers: { "x-user": "b", "x-delay": "1" } })),
    ]);
    expect(await a.json()).toEqual({ userId: "a" });
    expect(await b.json()).toEqual({ userId: "b" });
  });

  it("maps null to a uniform 401 with no-store", async () => {
    const pelen = createPelenServer<User>({ authorize: () => null, routes: [echoCtx] });
    const res = await pelen(new Request(url("/api/me")));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "unauthorized", message: "Unauthorized.", retryable: false } });
  });

  it("maps sync and async undefined from a supplied authorize to 401 with no-store (never admits)", async () => {
    const unauthorized = { error: { code: "unauthorized", message: "Unauthorized.", retryable: false } };

    const syncSpy = vi.fn((_req: Request) => Response.json({ ok: true }));
    const syncServer = createPelenServer({
      authorize: () => undefined,
      routes: [{ method: "GET", path: "/me", handler: syncSpy }],
    });
    const syncRes = await syncServer(new Request(url("/api/me")));
    expect(syncRes.status).toBe(401);
    expect(syncRes.headers.get("cache-control")).toBe("no-store");
    expect(await syncRes.json()).toEqual(unauthorized);
    expect(syncSpy).not.toHaveBeenCalled();

    const asyncSpy = vi.fn((_req: Request) => Response.json({ ok: true }));
    const asyncServer = createPelenServer({
      authorize: async () => undefined,
      routes: [{ method: "GET", path: "/me", handler: asyncSpy }],
    });
    const asyncRes = await asyncServer(new Request(url("/api/me")));
    expect(asyncRes.status).toBe(401);
    expect(asyncRes.headers.get("cache-control")).toBe("no-store");
    expect(await asyncRes.json()).toEqual(unauthorized);
    expect(asyncSpy).not.toHaveBeenCalled();

    // An omitted authorize is still an open server: every request is admitted with ctx undefined.
    const openServer = createPelenServer({
      routes: [{ method: "GET", path: "/me", handler: (_req, { ctx }) => Response.json({ ctx: ctx ?? null }) }],
    });
    const openRes = await openServer(new Request(url("/api/me")));
    expect(openRes.status).toBe(200);
    expect(await openRes.json()).toEqual({ ctx: null });
  });

  it.each(["returned", "thrown"])("passes a %s Response through with no-store added", async (mode) => {
    const custom = new Response("nope", { status: 418, headers: { "cache-control": "public, max-age=60", "x-a": "1" } });
    const pelen = createPelenServer<User>({
      authorize: () => {
        if (mode === "thrown") throw custom;
        return custom;
      },
      routes: [echoCtx],
    });
    const res = await pelen(new Request(url("/api/me")));
    expect(res.status).toBe(418);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-a")).toBe("1");
    expect(await res.text()).toBe("nope");
  });

  it("maps a thrown Error to a sanitized 500 and reports it with feature 'server' and the request", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer<User>({
      authorize: () => {
        throw new Error("db sk-test-SECRET");
      },
      onError,
      routes: [echoCtx],
    });
    const req = new Request(url("/api/me"));
    const res = await pelen(req);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Something went wrong.", retryable: false } });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "db sk-test-SECRET" }), {
      feature: "server",
      request: req,
    });
  });

  it("skips authorize for health, version and public routes", async () => {
    const authorize = vi.fn(() => null);
    const pelen = createPelenServer<User>({ authorize, routes: [{ ...echoCtx, path: "/open", public: true }] });
    for (const path of ["/api/health", "/api/version", "/api/open"]) {
      expect((await pelen(new Request(url(path)))).status).toBe(200);
    }
    expect(authorize).not.toHaveBeenCalled();
  });

  it("requires authorize at the type level when Ctx excludes undefined", () => {
    // @ts-expect-error authorize is required when Ctx does not admit undefined
    createPelenServer<User>({});
    createPelenServer<User | undefined>({});
  });

  it("sanitizes a Response thrown by health.details and reports it as a server error", async () => {
    const onError = vi.fn();
    const failure = new Response("internal secret", { status: 418, headers: { "x-secret": "1" } });
    const pelen = createPelenServer({
      health: {
        details: () => {
          throw failure;
        },
      },
      onError,
    });
    const req = new Request(url("/api/health"));
    const res = await pelen(req);
    expect(res.status).toBe(500);
    expect(res.headers.has("x-secret")).toBe(false);
    const text = await res.text();
    expect(text).not.toContain("internal secret");
    expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Something went wrong.", retryable: false } });
    expect(onError).toHaveBeenCalledWith(failure, { feature: "server", request: req });
  });

  it("returns a Response thrown by a Custom Route handler as-is", async () => {
    const teapot = new Response("teapot", { status: 418, headers: { "x-teapot": "1" } });
    const pelen = createPelenServer<User>({
      authorize: () => ({ userId: "u1" }),
      routes: [
        {
          method: "GET",
          path: "/teapot",
          handler: () => {
            throw teapot;
          },
        },
      ],
    });
    const res = await pelen(new Request(url("/api/teapot")));
    expect(res.status).toBe(418);
    expect(res.headers.get("x-teapot")).toBe("1");
    expect(await res.text()).toBe("teapot");
  });

  it("maps a thrown handler Error to a sanitized 500 and reports feature 'route' with ctx", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer<User>({
      authorize: () => ({ userId: "u1" }),
      onError,
      routes: [
        {
          method: "GET",
          path: "/boom",
          handler: () => {
            throw new Error("x sk-test-SECRET");
          },
        },
      ],
    });
    const req = new Request(url("/api/boom"));
    const res = await pelen(req);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Something went wrong.", retryable: false } });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "x sk-test-SECRET" }), {
      feature: "route",
      ctx: { userId: "u1" },
      request: req,
    });
  });

  it("swallows an onError that throws and still answers 500", async () => {
    const pelen = createPelenServer<User>({
      authorize: () => ({ userId: "u1" }),
      onError: () => {
        throw new Error("logger down");
      },
      routes: [
        {
          method: "GET",
          path: "/boom",
          handler: () => {
            throw new Error("handler failed");
          },
        },
      ],
    });
    const res = await pelen(new Request(url("/api/boom")));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: "internal", message: "Something went wrong.", retryable: false } });
  });

  it("gives a public route ctx === undefined even when authorize would return a principal", async () => {
    const authorize = vi.fn(() => ({ userId: "u1" }));
    const pelen = createPelenServer<User>({
      authorize,
      routes: [
        {
          method: "GET",
          path: "/open",
          public: true,
          handler: (_req, { ctx }) => Response.json({ hasCtx: ctx !== undefined, ctx: ctx ?? null }),
        },
      ],
    });
    const res = await pelen(new Request(url("/api/open")));
    expect(await res.json()).toEqual({ hasCtx: false, ctx: null });
    expect(authorize).not.toHaveBeenCalled();
  });
});
