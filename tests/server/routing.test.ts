import { describe, expect, it } from "vitest";
import { PELEN_VERSION } from "../../src/ai/index.js";
import { MOUNT, type InternalRoute } from "../../src/server/internal.js";
import {
  createPelenServer,
  type PelenFeatureName,
  type PelenHttpMethod,
  type PelenRoute,
  type PelenRouteManifestEntry,
} from "../../src/server/index.js";
import { url } from "./helpers.js";

const ok = (body: string) => () => new Response(body);

const handler = () => new Response("ok");

/** A local fake Pelen Feature: reports its name and routes through the internal mount symbol. */
function fakeFeature<Name extends PelenFeatureName>(
  name: Name,
  routes: InternalRoute[] = [],
  features: PelenFeatureName[] = [name],
) {
  return { name, [MOUNT]: () => ({ routes, features }) };
}

/** A fake feature route, matching the internal route shape the composer compiles. */
function featureRoute(
  feature: PelenFeatureName,
  methods: readonly PelenHttpMethod[],
  pattern: string,
  body = "feature",
): InternalRoute {
  return { feature, methods, pattern, maxBodyBytes: 1_048_576, handler: async () => new Response(body) };
}

const healthEntry = (path: string): PelenRouteManifestEntry => ({
  feature: "health",
  methods: ["GET"],
  path,
  public: true,
});

describe("createPelenServer routing", () => {
  it("serves public health and version under the default /api base", async () => {
    const pelen = createPelenServer();
    const health = await pelen(new Request(url("/api/health")));
    expect(health.status).toBe(200);
    expect(health.headers.get("cache-control")).toBe("no-store");
    expect(health.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await health.json()).toEqual({ status: "ok", version: PELEN_VERSION, features: [] });
    expect(await (await pelen.fetch(new Request(url("/api/version")))).json()).toEqual({ version: PELEN_VERSION });
    expect(pelen.basePath).toBe("/api");
    expect(pelen.routes).toEqual([healthEntry("/api/health"), healthEntry("/api/version")]);
  });

  it("returns uniform 404 for unknown paths and paths outside basePath", async () => {
    const pelen = createPelenServer();
    for (const path of ["/api/nope", "/other", "/apix/health", "/api/health/"]) {
      const res = await pelen(new Request(url(path)));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found.", retryable: false } });
    }
  });

  it("returns 405 with Allow for a known path and wrong method (OPTIONS included)", async () => {
    const pelen = createPelenServer({ routes: [{ method: ["GET", "POST"], path: "/thing", handler: ok("t") }] });
    for (const method of ["DELETE", "OPTIONS"]) {
      const res = await pelen(new Request(url("/api/thing"), { method }));
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, POST");
      expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Method not allowed.", retryable: false } });
    }
  });

  it("lets a Custom Route shadow a wildcard and falls through on method mismatch", async () => {
    const pelen = createPelenServer({
      routes: [
        { method: "POST", path: "/eval/copilot", handler: ok("copilot") },
        { method: ["GET", "POST"], path: "/eval/*", handler: (_r, { params }) => new Response(`eval:${params["*"]}`) },
      ],
    });
    expect(await (await pelen(new Request(url("/api/eval/copilot"), { method: "POST" }))).text()).toBe("copilot");
    expect(await (await pelen(new Request(url("/api/eval/copilot")))).text()).toBe("eval:copilot");
  });

  it("normalizes a trailing slash in basePath", () => {
    const pelen = createPelenServer({ basePath: "/api/" });
    expect(pelen.basePath).toBe("/api");
    expect(pelen.routes).toEqual([healthEntry("/api/health"), healthEntry("/api/version")]);
  });

  it('mounts at the root for basePath "/"', async () => {
    const pelen = createPelenServer({ basePath: "/" });
    expect(pelen.basePath).toBe("/");
    expect(pelen.routes).toEqual([healthEntry("/health"), healthEntry("/version")]);
    const health = await pelen(new Request(url("/health")));
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", version: PELEN_VERSION, features: [] });
    expect((await pelen(new Request(url("/api/health")))).status).toBe(404);
  });

  it("removes health and version when health is false", async () => {
    const pelen = createPelenServer({ health: false });
    for (const path of ["/api/health", "/api/version"]) expect((await pelen(new Request(url(path)))).status).toBe(404);
    expect(pelen.routes).toEqual([]);
  });

  it("merges health details without letting them override reserved keys", async () => {
    const pelen = createPelenServer({
      health: { details: () => ({ mode: "offline", status: "hacked", version: "x" }) },
    });
    expect(await (await pelen(new Request(url("/api/health")))).json()).toEqual({
      status: "ok",
      version: PELEN_VERSION,
      features: [],
      mode: "offline",
    });
  });

  it("decodes :param values and 404s on malformed or separator-encoding segments", async () => {
    const seen: Record<string, string>[] = [];
    const pelen = createPelenServer({
      routes: [
        {
          method: "GET",
          path: "/items/:id",
          handler: (_req, { params }) => {
            seen.push({ ...params });
            return new Response("ok");
          },
        },
      ],
    });
    expect((await pelen(new Request(url("/api/items/a%20b%3F")))).status).toBe(200);
    expect(seen[0]?.id).toBe("a b?");
    expect((await pelen(new Request(url("/api/items/%E0%A4%A")))).status).toBe(404);
    // A decoded param never contains a path separator: encoded "/" or "\\" is no match (404).
    expect((await pelen(new Request(url("/api/items/a%2Fb")))).status).toBe(404);
    expect((await pelen(new Request(url("/api/items/a%5Cb")))).status).toBe(404);
    expect(seen).toHaveLength(1);
  });

  it("lists health first, then Custom Routes in array order", () => {
    const pelen = createPelenServer({
      routes: [
        { method: ["GET", "POST"], path: "/b", handler },
        { method: "GET", path: "/a", public: true, handler },
      ],
    });
    expect(pelen.routes).toEqual([
      healthEntry("/api/health"),
      healthEntry("/api/version"),
      { feature: "route", methods: ["GET", "POST"], path: "/api/b", public: false },
      { feature: "route", methods: ["GET"], path: "/api/a", public: true },
    ]);
  });

  it("mounts feature routes after Custom Routes and reports canonical feature order", async () => {
    const pelen = createPelenServer({
      routes: [{ method: "GET", path: "/eval/copilot", handler: ok("custom") }],
      eval: fakeFeature("eval", [featureRoute("eval", ["GET"], "/eval/*", "feature")]),
      system: fakeFeature("system"),
      settings: fakeFeature("settings"),
      chat: fakeFeature("chat", [featureRoute("chat", ["GET", "POST"], "/chat", "chat")], ["chat", "sessions"]),
    });

    expect(await (await pelen(new Request(url("/api/eval/copilot")))).text()).toBe("custom");
    expect(await (await pelen(new Request(url("/api/eval/other")))).text()).toBe("feature");
    expect(await (await pelen(new Request(url("/api/chat"), { method: "POST" }))).text()).toBe("chat");

    const customIndex = pelen.routes.findIndex((entry) => entry.feature === "route");
    const chatIndex = pelen.routes.findIndex((entry) => entry.feature === "chat");
    expect(customIndex).toBeGreaterThan(1);
    expect(chatIndex).toBeGreaterThan(customIndex);
    expect(pelen.routes.find((entry) => entry.feature === "chat")).toEqual({
      feature: "chat",
      methods: ["GET", "POST"],
      path: "/api/chat",
      public: false,
    });
    expect(await (await pelen(new Request(url("/api/health")))).json()).toEqual({
      status: "ok",
      version: PELEN_VERSION,
      features: ["chat", "sessions", "settings", "system", "eval"],
    });
  });

  it("rejects invalid construction options with TypeError", () => {
    const base: PelenRoute = { method: "GET", path: "/a", handler };

    expect(() => createPelenServer({ basePath: "api" })).toThrow(TypeError);
    expect(() => createPelenServer({ basePath: "/a?b" })).toThrow(TypeError);
    expect(() => createPelenServer({ heartbeatMs: -1 })).toThrow(TypeError);
    expect(() => createPelenServer({ heartbeatMs: Number.NaN })).toThrow(TypeError);
    expect(() => createPelenServer({ heartbeatMs: Infinity })).toThrow(TypeError);
    expect(() => createPelenServer({ csrf: { allowedOrigins: ["*"] } })).toThrow(TypeError);
    expect(() =>
      createPelenServer({ routes: [{ method: "GET", path: "/a/:x", handler }, { method: "GET", path: "/a/:y", handler }] }),
    ).toThrow(TypeError);
    expect(() => createPelenServer({ routes: [{ method: "GET", path: "/health", handler }] })).toThrow(TypeError);
    expect(() => createPelenServer({ routes: [{ method: "GET", path: "/a/*/b", handler }] })).toThrow(TypeError);
    expect(() => createPelenServer({ routes: [{ ...base, method: [] as PelenHttpMethod[] }] })).toThrow(TypeError);
    expect(() => createPelenServer({ routes: [{ ...base, method: "TRACE" as PelenHttpMethod }] })).toThrow(TypeError);
    expect(() => createPelenServer({ routes: [{ ...base, maxBodyBytes: 0 }] })).toThrow(TypeError);
    expect(() => createPelenServer({ routes: [{ ...base, handler: "nope" as never }] })).toThrow(TypeError);
    expect(() => createPelenServer({ chat: fakeFeature("system") as never })).toThrow(TypeError);
    expect(() => createPelenServer({ chat: { name: "chat" } as never })).toThrow(TypeError);
  });
});
