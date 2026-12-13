# Security, Correctness & Hardening Wave Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve fourteen security, correctness, accessibility, Testing Kit fidelity, and documentation CI issues in one independently verifiable change set.

**Auto-approved:** auto-approve: true

**Architecture:** Preserve the existing Fetch-standard handlers, Pelen Server composition, Router accounting, Solid reactive ownership, Testing Kit instrumentation, and Docs Sync gate architecture. Introduce no public Entry Points, dependencies, storage requirements, or runtime-specific imports into Web Entry Points.

**Tech Stack:** TypeScript, SolidJS 1.9, Vitest Node and jsdom projects, Web-standard Fetch and AbortSignal APIs, ESM `.js` relative imports, Vite, TSDoc, and Node-based Docs Sync scripts.

**Risk tier:** T3

**Specification:** `docs/specs/2026-12-13-security-correctness-wave-design.md` at `43fc4ca`.

**Execution contract:** Each behavior-changing task follows tester RED → implementer GREEN → commit → Stage 1 specification review → Stage 2 quality review. Dispatch fresh reviewers for each stage. Complete a final task review after Task 9. Preserve the user-approved implementation provider overrides and the repository’s reviewer, quota, privacy, and effort rules.

**Planning evidence:** This draft uses the supplied scope, the design worker’s returned specification, the preceding scouts’ source windows, and targeted reads of the [repository source](https://github.com/DennisLoska/pelen) and [package scripts](https://github.com/DennisLoska/pelen/blob/main/package.json). The committed specification was unavailable through the command-free file reader. Line ranges are navigation anchors against the inspected baseline. All test results below are expected outcomes. No commands, tests, edits, or commits were performed while drafting.

## File Map

| Task | Production responsibility | Regression coverage |
|---|---|---|
| 1 | Identity authorization and open-server forwarding | Standalone Chat, Sessions, AI Settings, and composed routes |
| 2 | Origin Guard configuration and request authority validation | Construction, host matching, safe methods, composer integration |
| 3 | Decoded Base Path matching and Starter App CORS | Routing and embedded template synchronization |
| 4 | AI Settings cancellation handling | Pre-abort, disconnect, request-body failure, internal cancellation |
| 5 | Shared settings revision and accessible refresh controls | Controlled overlapping mutations and provider-specific accessible names |
| 6 | Anthropic pagination and external cooldown validation | Both discovery caps, malformed intermediate cursors, invalid external entries |
| 7 | Attempt Trace isolation, usage visibility, Scripted Judge fidelity | Concurrent trace lifecycle, usage accounting, structured failures |
| 8 | Model retirement diagnostic severity | Memory contexts, CLI flag propagation, deterministic dates |
| 9 | Site, packaged skills, generated skill data, changelog | Mechanical synchronization and documentation gates |

**Shared-file sequencing**

- Complete Task 1 before Tasks 2 and 4. Task 2 also changes the composer’s guard invocation. Task 4 revisits the shared settings handler.
- Complete Task 6 before Task 7 because both modify `src/ai/router/router.ts`.
- Complete Task 9 last because it revisits the changelog and regenerates shared skill data.
- Tasks 3, 5, and 8 have independently owned implementation files.
- Keep generated template and skill changes in the same commit as their source changes.
- Never edit a scoped file while a shared-checkout reviewer is evaluating it.

**Excluded work:** Issue #121, publishing `create-pelen`, package version bumps, release tags, deployment, and unrelated refactoring.

### Task 1 — Reject missing authorization identities and preserve open routes

**Issues:** #120

**Files:**

- Modify `src/chat/server/handler.ts:38–45,71–78,298–308,385–403`
- Modify `src/chat/server/sessions-handler.ts:20–28,271–295`
- Modify `src/chat/server/ai-settings.ts:24–32,66–74,216–222,247–266`
- Modify `src/server/internal.ts:49–65` (`MountEnv`, the shared internal contract)
- Modify `src/server/create-pelen-server.ts:248–285`
- Modify `src/server/features/chat.ts:186–218`
- Modify `src/server/features/settings.ts:207–239`
- Modify `src/server/chat-route.ts:84–98`
- Modify `CHANGELOG.md:54–59`
- Test `tests/chat/server/handler.test.ts:10–15`
- Test `tests/chat/server/sessions-and-engine.test.ts:204–245,376–387`
- Test `tests/chat/server/ai-settings.test.ts:144–148`
- Test `tests/server/feature-auth.test.ts:20–104,140–178`
- Test `tests/server/body-cancel.test.ts:18–32`
- Verify `tests/server/auth.test.ts:47–77`

- [ ] **Step 1: Write the failing test**

In `tests/chat/server/handler.test.ts`, inside the existing handler suite, add:

```ts
it.each(["sync", "async"] as const)(
  "rejects a %s undefined authorization result before inference",
  async (kind) => {
    const authorize = vi.fn(
      kind === "sync" ? () => undefined : async () => undefined,
    );
    const handler = createChatHandler({
      router: fakeRouter,
      authorize,
    });
    const response = await handler(req(body()));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "unauthorized", retryable: false },
    });
    expect(authorize).toHaveBeenCalledTimes(1);
  },
);
```

In `tests/chat/server/sessions-and-engine.test.ts`, inside `describe("createChatSessionsHandler")`, add:

```ts
it.each(["sync", "async"] as const)(
  "rejects a %s undefined authorization result before listing sessions",
  async (kind) => {
    const store = memorySessionStore();
    const list = vi.spyOn(store, "list");
    const handler = createChatSessionsHandler({
      store,
      authorize: kind === "sync" ? () => undefined : async () => undefined,
    });

    const response = await handler(new Request("http://local/"));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "unauthorized" },
    });
    expect(list).not.toHaveBeenCalled();
  },
);
```

In `tests/chat/server/ai-settings.test.ts`, beside the existing `null` authorization test, add:

```ts
it.each(["sync", "async"] as const)(
  "rejects a %s undefined authorization result before reading settings",
  async (kind) => {
    const getOverride = vi.fn(() => null);
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({
      router: makeRouter(),
      authorize: kind === "sync" ? () => undefined : async () => undefined,
      getOverride,
      setOverride,
    });

    const response = await handler(request("GET"));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "unauthorized" },
    });
    expect(getOverride).not.toHaveBeenCalled();
    expect(setOverride).not.toHaveBeenCalled();
  },
);
```

In `tests/server/feature-auth.test.ts`, add an open-server regression using the existing helpers:

```ts
it("keeps chat, sessions and settings open when authorize is omitted", async () => {
  const { adapter } = fakeAdapter([turn]);
  const pelen = createPelenServer({
    router: offlineRouter(),
    chat: chatFeature({ streamAdapter: adapter }),
    settings: aiSettingsFeature(),
  });

  const chat = await pelen(chatPost());
  expect(chat.status).toBe(200);
  await chat.text();

  const sessions = await pelen(new Request(url("/api/chat/sessions")));
  expect(sessions.status).toBe(200);

  const settings = await pelen(new Request(url("/api/ai/settings")));
  expect(settings.status).toBe(200);
});
```

In `tests/server/body-cancel.test.ts`, add:

```ts
it("keeps a public chatRoute open on an authenticated server", async () => {
  const authorize = vi.fn(() => null);
  const pelen = createPelenServer<string>({
    authorize,
    routes: [{ ...chatRoute({ path: "/public-chat", engine }), public: true }],
  });

  const response = await pelen(new Request(url("/api/public-chat"), {
    method: "POST",
    headers: chatHeaders,
    body: JSON.stringify({ message: { content: "hello" } }),
  }));

  expect(response.status).toBe(200);
  await response.text();
  expect(authorize).not.toHaveBeenCalled();
});
```

Preserve existing explicit-denial, returned-Response, throwing callback, and single-authorization-call cases.

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/chat/server/handler.test.ts tests/chat/server/sessions-and-engine.test.ts tests/chat/server/ai-settings.test.ts tests/server/auth.test.ts tests/server/feature-auth.test.ts tests/server/body-cancel.test.ts
```

Expected RED: the standalone handlers admit an `undefined` result. The open-server and public-route cases establish required compatibility and must remain green after tightening the standalone gates.

- [ ] **Step 3: Write minimal implementation**

In `handler.ts`, document both authorization option declarations and allow an explicit missing lookup result in their return types:

```ts
/**
 * Resolves the request identity. A configured callback returning `null` or
 * `undefined` rejects the request with HTTP 401.
 * @default undefined — requests proceed with an undefined context.
 */
authorize?: (req: Request) => MaybePromise<Ctx | null | undefined>;
```

Update the local authorization result declaration:

```ts
let authorized: Ctx | null | undefined;
```

Replace the existing null-only conditional, retaining its existing response body:

```ts
if (authorized === null || authorized === undefined) {
  return jsonError(401, {
    code: "unauthorized",
    message: SAFE_CHAT_ERROR_MESSAGES.unauthorized,
    retryable: false,
  });
}
```

Preserve the existing request-body cleanup preceding the unauthorized response.

In `sessions-handler.ts`, preserve custom `Response` handling and update the authorization declaration:

```ts
/**
 * Resolves the session identity. Return `null` or `undefined` for HTTP 401,
 * or a Response to supply a custom denial.
 * @default undefined — requests proceed with an undefined context.
 */
authorize?: (req: Request) => MaybePromise<Ctx | Response | null | undefined>;
```

```ts
let authorized: Ctx | Response | null | undefined;
```

```ts
if (authorized instanceof Response) {
  return withNoStore(authorized);
}
if (authorized === null || authorized === undefined) {
  return jsonError(401, {
    code: "unauthorized",
    message: SAFE_CHAT_ERROR_MESSAGES.unauthorized,
    retryable: false,
  });
}
ctx = authorized;
```

In both settings option declarations use the same identity-returning TSDoc and type as Chat. In the shared `settingsHandler` authorization block use:

```ts
if (opts.authorize !== undefined) {
  const authorized = await opts.authorize(req);
  if (authorized === null || authorized === undefined) {
    return jsonError(401, "unauthorized", ERROR_MESSAGES.unauthorized);
  }
  ctx = authorized;
}
```

Update public handler remarks that describe the 401 response to say `` `null` or `undefined` ``.

In `src/server/internal.ts`, extend `MountEnv`:

```ts
/** Whether the composer requires an identity for mounted features. */
hasAuthorization: boolean;
```

In `create-pelen-server.ts`, add this property to the existing `env: MountEnv` object:

```ts
hasAuthorization: authorize !== undefined,
```

In `features/chat.ts`, retain the existing request-state lookup:

```ts
const ctxOf = (req: Request): Ctx => env.ctxOf(req) as Ctx;
```

Replace both `authorize: ctxOf,` properties with:

```ts
...(env.hasAuthorization ? { authorize: ctxOf } : {}),
```

In `features/settings.ts`, retain:

```ts
const authorize = (req: Request): Ctx => env.ctxOf(req) as Ctx;
```

Replace both unconditional `authorize,` properties with:

```ts
...(env.hasAuthorization ? { authorize } : {}),
```

In `chat-route.ts`, replace `authorize: () => ctx as Ctx,` with:

```ts
...(ctx === undefined ? {} : { authorize: () => ctx as Ctx }),
```

Remove the standalone authorization Known Issue bullet from `CHANGELOG.md:58`. Remove its heading if it has no remaining entries.

Leave System, Eval, and Eval RPC authorization behavior intact. Their documented boolean or void permission contracts allow successful completion without an identity.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/chat/server/handler.test.ts tests/chat/server/sessions-and-engine.test.ts tests/chat/server/ai-settings.test.ts tests/server/auth.test.ts tests/server/feature-auth.test.ts tests/server/body-cancel.test.ts tests/system/system-server.test.ts tests/eval/engine-http-sse.test.ts tests/rpc/eval-rpc.test.ts
```

Expected PASS: configured identity callbacks fail closed, anonymous composition still works, custom responses remain intact, and boolean permission callbacks retain their existing semantics.

- [ ] **Step 5: Commit**

```bash
git add src/chat/server/handler.ts src/chat/server/sessions-handler.ts src/chat/server/ai-settings.ts src/server/internal.ts src/server/create-pelen-server.ts src/server/features/chat.ts src/server/features/settings.ts src/server/chat-route.ts tests/chat/server/handler.test.ts tests/chat/server/sessions-and-engine.test.ts tests/chat/server/ai-settings.test.ts tests/server/feature-auth.test.ts tests/server/body-cancel.test.ts CHANGELOG.md && git commit -m "fix(chat): reject missing authorization identities and preserve open server routes (#120)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 2 — Validate Origin Guard configuration and enforce allowed hosts

**Issues:** #123, #127

**Files:**

- Modify `src/server/types.ts:98–105,340–347`
- Modify `src/server/origin-guard.ts:1–15,76–165`
- Modify `src/server/create-pelen-server.ts:21,186–224,380–387`
- Test `tests/server/origin-guard-edges.test.ts:1–59`
- Test `tests/server/gates.test.ts:1–39`
- Verify `tests/server/csrf.test.ts:1–60`
- Verify `tests/server/routing.test.ts:191–196`

- [ ] **Step 1: Write the failing test**

Append to `tests/server/origin-guard-edges.test.ts`:

```ts
describe("Origin Guard configuration", () => {
  it.each([
    null,
    true,
    0,
    1,
    "",
    "false",
    [],
    new Date(0),
    () => true,
  ])("rejects a non-options value %j", (value) => {
    expect(() => createOriginGuard(value as never)).toThrow(TypeError);
  });

  it("accepts omitted, disabled and plain dictionary configurations", () => {
    expect(() => createOriginGuard(undefined)).not.toThrow();
    expect(() => createOriginGuard(false)).not.toThrow();
    expect(() => createOriginGuard({})).not.toThrow();
    expect(() => createOriginGuard(Object.create(null))).not.toThrow();
  });

  it.each([
    null,
    true,
    "app.local",
    [null],
    [""],
    [" app.local"],
    ["app.local "],
    ["https://app.local"],
    ["user@app.local"],
    ["*.example.com"],
    ["app.local/"],
    ["app.local?x"],
    ["app.local#x"],
    ["app.local,other.local"],
    ["app.local:"],
    ["app.local:65536"],
    ["app.local:abc"],
    ["[::1"],
    ["::1"],
    ["127.1"],
    ["%61pp.local"],
  ])("rejects malformed allowedHosts %j", (value) => {
    expect(() => createOriginGuard({
      allowedHosts: value as never,
    })).toThrow(TypeError);
  });
});

describe("Origin Guard authority checks", () => {
  it.each(["GET", "HEAD", "OPTIONS", "POST", "PUT", "DELETE"])(
    "checks the authority for %s before the origin policy",
    (method) => {
      const guard = createOriginGuard({
        allowedHosts: ["app.local"],
        allowedOrigins: ["https://trusted.example"],
      });

      expect(guard(post({}, method))).toBe(true);
      expect(guard(post({
        host: "rebound.example",
        origin: "https://trusted.example",
        "sec-fetch-site": "same-origin",
      }, method))).toBe(false);
      expect(guard(post({}, method, "https://rebound.example/api"))).toBe(false);
    },
  );

  it("normalizes exact hosts and enforces explicit effective ports", () => {
    const guard = createOriginGuard({
      allowedHosts: ["APP.LOCAL", "127.0.0.1:8080", "[::1]:443"],
    });

    expect(guard(post({}, "GET", "http://app.local:3000/"))).toBe(true);
    expect(guard(post({}, "GET", "http://sub.app.local/"))).toBe(false);
    expect(guard(post({}, "GET", "http://127.0.0.1:8080/"))).toBe(true);
    expect(guard(post({}, "GET", "http://127.0.0.1/"))).toBe(false);
    expect(guard(post({}, "GET", "https://[0:0:0:0:0:0:0:1]/"))).toBe(true);
    expect(guard(post({}, "GET", "http://[::1]/"))).toBe(false);
  });

  it("rejects malformed Host without trusting alternate headers", () => {
    const guard = createOriginGuard({ allowedHosts: ["app.local"] });
    expect(guard(post({
      host: "app.local,other.example",
      "x-forwarded-host": "app.local",
    }, "GET"))).toBe(false);
    expect(guard(post({
      host: "other.example",
      "x-forwarded-host": "app.local",
    }, "GET"))).toBe(false);
  });

  it("snapshots the allowlist and treats an empty list as deny-all", () => {
    const hosts = ["app.local"];
    const guard = createOriginGuard({ allowedHosts: hosts });
    hosts[0] = "other.local";

    expect(guard(post({}, "GET"))).toBe(true);
    expect(guard(post({}, "GET", "http://other.local/"))).toBe(false);
    expect(createOriginGuard({ allowedHosts: [] })(post({}, "GET"))).toBe(false);
    expect(createOriginGuard(false)(post({ host: "other.local" }, "GET"))).toBe(true);
  });

  it("still checks unsafe origins after accepting the authority", () => {
    const guard = createOriginGuard({ allowedHosts: ["app.local"] });
    expect(guard(post({ origin: "https://other.example" }))).toBe(false);
    expect(guard(post({ origin: "http://app.local:3000" }))).toBe(true);
  });
});
```

Add composer-level coverage to `tests/server/gates.test.ts`:

```ts
it("enforces allowedHosts on public GET routes before dispatch", async () => {
  const pelen = createPelenServer({
    csrf: { allowedHosts: ["app.local"] },
  });

  const denied = await pelen(new Request("http://rebound.example/api/health"));
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({
    error: { code: "unauthorized" },
  });

  const allowed = await pelen(new Request("http://app.local/api/health"));
  expect(allowed.status).toBe(200);
});

it("rejects malformed csrf configuration during server construction", () => {
  expect(() => createPelenServer({ csrf: null as never })).toThrow(TypeError);
  expect(() => createPelenServer({ csrf: [] as never })).toThrow(TypeError);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/server/origin-guard-edges.test.ts tests/server/csrf.test.ts tests/server/gates.test.ts tests/server/routing.test.ts
```

Expected RED: malformed option shapes are accepted, unknown `allowedHosts` configuration is ignored, and a disallowed GET reaches the public health endpoint.

- [ ] **Step 3: Write minimal implementation**

Add this field to `PelenCsrfOptions`:

```ts
/**
 * Exact request authorities accepted on every HTTP method, including
 * GET, HEAD and OPTIONS. A hostname without a port accepts any port.
 * An explicit port matches the effective HTTP or HTTPS port.
 *
 * Use hostnames, IPv4 addresses or bracketed IPv6 addresses. An empty
 * array rejects every request. Wildcards and URL components are invalid.
 *
 * @default undefined — no additional authority restriction.
 */
allowedHosts?: readonly string[];
```

Add private helpers before `originMatchesHost` in `origin-guard.ts`:

```ts
interface HostAuthority {
  hostname: string;
  port: number | undefined;
}

function parseAuthority(value: unknown): HostAuthority | undefined {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    BAD_HOST_CHARS.test(value) ||
    /[,*%]/.test(value)
  ) {
    return undefined;
  }

  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]+))?$/i.exec(value);
  if (match === null) return undefined;

  const rawHost = match[1]!;
  const rawPort = match[2];
  const port = rawPort === undefined ? undefined : Number(rawPort);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    return undefined;
  }

  if (!rawHost.startsWith("[")) {
    if (
      rawHost.length > 253 ||
      rawHost.split(".").some((label) =>
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
      )
    ) {
      return undefined;
    }
  }

  try {
    const hostname = new URL(`http://${rawHost}/`).hostname;
    if (!rawHost.startsWith("[") && hostname !== rawHost.toLowerCase()) {
      return undefined;
    }
    return { hostname, port };
  } catch {
    return undefined;
  }
}

function normalizeAllowedHosts(list: readonly string[]): ReadonlySet<string> {
  if (!Array.isArray(list)) {
    throw new TypeError("Invalid csrf.allowedHosts: expected an array of hosts.");
  }
  const hosts = new Set<string>();
  for (const raw of list as readonly unknown[]) {
    const authority = parseAuthority(raw);
    if (authority === undefined) {
      throw new TypeError("Invalid csrf.allowedHosts entry: expected a host with an optional port.");
    }
    hosts.add(authority.port === undefined
      ? authority.hostname
      : `${authority.hostname}:${authority.port}`);
  }
  return hosts;
}

function requestHostAllowed(req: Request, hosts: ReadonlySet<string>): boolean {
  let target: URL;
  try {
    target = new URL(req.url);
  } catch {
    return false;
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") return false;

  const authority = parseAuthority(req.headers.get("host") ?? target.host);
  if (authority === undefined) return false;

  const port = authority.port ?? (target.protocol === "https:" ? 443 : 80);
  return hosts.has(authority.hostname) || hosts.has(`${authority.hostname}:${port}`);
}

function validateGuardOptions(options: unknown): void {
  if (options === undefined || options === false) return;
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Invalid csrf configuration: expected false or a plain object.");
  }
  const prototype: unknown = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid csrf configuration: expected false or a plain object.");
  }
}
```

Replace `createOriginGuard` with:

```ts
export function createOriginGuard(options: false | PelenCsrfOptions | undefined): OriginGuard {
  validateGuardOptions(options);
  if (options === false) return () => true;

  const allowed = normalizeAllowedOrigins(
    options?.allowedOrigins === undefined ? [] : options.allowedOrigins,
  );
  const hosts = options?.allowedHosts === undefined
    ? undefined
    : normalizeAllowedHosts(options.allowedHosts);

  return (req) => {
    if (hosts !== undefined && !requestHostAllowed(req, hosts)) return false;
    if (!isUnsafeMethod(req.method)) return true;

    const origin = req.headers.get("origin");
    if (origin !== null && allowed.has(origin)) return true;

    const site = req.headers.get("sec-fetch-site");
    if (site !== null) return site === "same-origin" || site === "none";
    if (origin === null) return true;
    if (origin === "null") return false;
    return originMatchesHost(origin, req);
  };
}
```

Update the predicate TSDoc and replace the obsolete DNS-rebinding limitation in the factory remarks:

```ts
/**
 * Creates an Origin Guard for every mounted route, including public routes.
 *
 * A configured `allowedHosts` list checks the Host header, or the request
 * URL authority when Host is absent, before any method or Origin exemption.
 * The guard ignores X-Forwarded-Host. Trusted adapters must preserve the
 * authority the deployment intends to validate.
 *
 * GET, HEAD and OPTIONS then pass. Unsafe methods retain the exact
 * allowedOrigins, Fetch Metadata and same-origin checks.
 *
 * @param options - Guard configuration. Pass `false` to disable both checks.
 * @returns A predicate indicating whether the request may proceed.
 * @throws {TypeError} For an invalid configuration, host or origin.
 * @example
 * ```ts
 * const guard = createOriginGuard({ allowedHosts: ["localhost:3000"] });
 * guard(new Request("http://localhost:3000/api/health"));
 * ```
 */
```

In `create-pelen-server.ts`, remove the redundant unsafe-method guard around the Origin Guard call. The predicate owns this decision:

```ts
import { createOriginGuard } from "./origin-guard.js";
```

```ts
if (!guard(req)) {
  cancelBody(req);
  return errorResponse(403, "unauthorized", SERVER_MESSAGES.crossOrigin);
}
```

Update the composer’s construction and request-order TSDoc to describe the optional all-method authority check and the existing unsafe-method origin checks.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/server/origin-guard-edges.test.ts tests/server/csrf.test.ts tests/server/gates.test.ts tests/server/routing.test.ts tests/server/composer-edges.test.ts tests/server/body-cancel.test.ts
```

Expected PASS: invalid configurations throw synchronously, host restrictions apply before method exemptions, malformed authorities fail closed, and existing Origin Guard behavior survives when `allowedHosts` is omitted.

- [ ] **Step 5: Commit**

```bash
git add src/server/types.ts src/server/origin-guard.ts src/server/create-pelen-server.ts tests/server/origin-guard-edges.test.ts tests/server/gates.test.ts && git commit -m "fix(server): validate Origin Guard options and enforce allowed hosts on every method (#123, #127)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 3 — Match decoded Base Paths and disable Starter App CORS

**Issues:** #126, #125

**Files:**

- Modify `src/server/route-pattern.ts:55–102,145–154`
- Modify `templates/app/vite.config.ts:20–27`
- Regenerate `src/cli/template.ts:25`
- Test `tests/server/route-pattern.test.ts:13–17`
- Test `tests/cli/template-sync.test.ts:15–43`
- Verify `tests/server/route-pattern-edges.test.ts:61–107`
- Verify `tests/server/routing.test.ts:52–94`

- [ ] **Step 1: Write the failing test**

Extend `describe("relativePath")`:

```ts
it.each<[string, string, string | null]>([
  ["/caf%c3%a9/chat", "/caf%C3%A9", "/chat"],
  ["/caf%C3%A9/chat", "/caf%c3%a9", "/chat"],
  ["/%61pi/chat", "/api", "/chat"],
  ["/api/chat", "/%61pi", "/chat"],
  ["/v1/%61pi/chat", "/v1/api", "/chat"],
  ["/caf%c3%a9", "/caf%C3%A9", "/"],
  ["/caf%c3%a9/", "/caf%C3%A9", "/"],
  ["/caf%c3%a9/items/a%252Fb", "/caf%C3%A9", "/items/a%252Fb"],
  ["/apix/chat", "/api", null],
  ["/API/chat", "/api", null],
  ["/%ZZ/chat", "/api", null],
  ["/%2F/chat", "/api", null],
  ["/%5C/chat", "/api", null],
  ["/%2e/chat", "/api", null],
  ["/%2e%2e/chat", "/api", null],
  ["/chat", "", "/chat"],
])("resolves %s under %s", (pathname, basePath, expected) => {
  expect(relativePath(pathname, basePath)).toBe(expected);
});

it("leaves the encoded remainder for the route matcher", () => {
  const relative = relativePath("/%61pi/items/a%252Fb", "/api");
  expect(relative).toBe("/items/a%252Fb");
  expect(compilePattern("/items/:id").match(relative!)).toEqual({ id: "a%2Fb" });
});
```

Inside the Starter App suite add:

```ts
it("disables CORS in the source and embedded Vite server configuration", () => {
  const source = readFileSync(resolve(root, "templates/app/vite.config.ts"), "utf8");
  const embedded = TEMPLATE_FILES.find((file) => file.path === "vite.config.ts");

  expect(embedded).toBeDefined();
  expect(embedded!.content).toBe(source);
  expect(source).toMatch(/server:\s*\{[^}]*\bcors:\s*false\b/);
  expect(source).toMatch(/server:\s*\{[^}]*\bhost:\s*"127\.0\.0\.1"/);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/server/route-pattern.test.ts tests/server/route-pattern-edges.test.ts tests/cli/template-sync.test.ts
```

Expected RED: equivalent percent-encoded Base Paths return `null`, and the template lacks an explicit disabled CORS setting.

- [ ] **Step 3: Write minimal implementation**

Replace `relativePath` with:

```ts
export function relativePath(pathname: string, basePath: string): string | null {
  if (basePath === "") return pathname;
  if (!pathname.startsWith("/")) return null;

  const incoming = pathname.slice(1).split("/");
  const prefix = basePath.slice(1).split("/");
  if (incoming.length < prefix.length) return null;

  for (let index = 0; index < prefix.length; index += 1) {
    const actual = decodeSegment(incoming[index]!);
    const expected = decodeSegment(prefix[index]!);
    if (actual === null || expected === null || actual !== expected) return null;
  }

  return `/${incoming.slice(prefix.length).join("/")}`;
}
```

Retain `normalizeBasePath` construction validation and the existing `decodeSegment` helper. The route matcher remains responsible for validating and decoding the unmatched remainder.

Add this public remark:

```ts
/**
 * Matches Base Path segments after percent-decoding each segment separately.
 * The returned remainder retains its original encoding for the route matcher.
 */
```

Integrate the remark into the existing function TSDoc without duplicating its declaration comment.

Change `templates/app/vite.config.ts:25`:

```ts
server: { host: "127.0.0.1", cors: false },
```

Regenerate the embedded Starter App:

```bash
npm run template:write
```

Inspect the generated diff to ensure the Vite configuration remains synchronized and unrelated dependency ranges remain unchanged.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/server/route-pattern.test.ts tests/server/route-pattern-edges.test.ts tests/server/routing.test.ts tests/server/composer-edges.test.ts tests/cli/template-sync.test.ts tests/cli/template-dev-env.test.ts
```

Expected PASS: equivalent encoded prefixes match, segment boundaries remain strict, the remainder is decoded once, and the generated template includes disabled CORS.

- [ ] **Step 5: Commit**

```bash
git add src/server/route-pattern.ts templates/app/vite.config.ts src/cli/template.ts tests/server/route-pattern.test.ts tests/cli/template-sync.test.ts && git commit -m "fix(server): match decoded base path segments and disable starter CORS (#126, #125)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 4 — Handle client cancellation in AI Settings

**Issues:** #145

**Files:**

- Modify `src/chat/server/ai-settings.ts:1–16,45–79,101–124,173–245,247–308,311–368`
- Test `tests/chat/server/ai-settings-ladder.test.ts:1–18,200–260,279–405`
- Test `tests/chat/server/ai-settings.test.ts:215–262,361–438`
- Reuse `src/chat/server/tool-loop.ts:131–153`

- [ ] **Step 1: Write the failing test**

Add the handler import to `tests/chat/server/ai-settings-ladder.test.ts`:

```ts
import { createAiSettingsLadderHandlers } from "../../../src/chat/server/ai-settings.js";
```

Add:

```ts
describe("AI Settings request cancellation", () => {
  function ladderRequest(signal: AbortSignal): Request {
    return new Request("http://local/ai/settings/ladder", {
      method: "PUT",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: "0", routes: null }),
    });
  }

  it("returns a sanitized 499 when the client disconnects during save", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    const onError = vi.fn();

    vi.spyOn(service.ladder!, "save").mockImplementation(async () => {
      controller.abort();
      throw new DOMException("private disconnect details", "AbortError");
    });

    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("private disconnect details");
    expect(onError).not.toHaveBeenCalled();
  });

  it("does not start authorization or save for an already-aborted request", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    controller.abort();

    const authorize = vi.fn(() => alice);
    const onError = vi.fn();
    const save = vi.spyOn(service.ladder!, "save");
    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(authorize).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports an internal AbortError when the request is still active", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    const onError = vi.fn();
    const failure = new DOMException("internal provider timeout", "AbortError");

    vi.spyOn(service.ladder!, "save").mockRejectedValue(failure);

    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("internal provider timeout");
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, alice);
  });

  it("recognizes the request's own non-DOM abort reason", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    const reason = new Error("private cancellation reason");
    const onError = vi.fn();

    vi.spyOn(service.ladder!, "save").mockImplementation(async () => {
      controller.abort(reason);
      throw reason;
    });

    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(499);
    expect(await response.text()).not.toContain(reason.message);
    expect(onError).not.toHaveBeenCalled();
  });
});
```

In `tests/chat/server/ai-settings.test.ts`, add:

```ts
it("suppresses request cancellation during a streamed settings body read", async () => {
  const controller = new AbortController();
  const onError = vi.fn();
  const setOverride = vi.fn();
  const handler = createAiSettingsHandler({
    router: makeRouter(),
    getOverride: () => null,
    setOverride,
    onError,
  });

  const body = new ReadableStream<Uint8Array>({
    pull(stream) {
      controller.abort();
      stream.error(new DOMException("body disconnected", "AbortError"));
    },
  });

  const response = await handler(new Request("http://local/ai-settings", {
    method: "PUT",
    body,
    signal: controller.signal,
    duplex: "half",
  } as RequestInit));

  expect(response.status).toBe(499);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(onError).not.toHaveBeenCalled();
  expect(setOverride).not.toHaveBeenCalled();
});

it("keeps reporting unrelated errors after the request aborts", async () => {
  const controller = new AbortController();
  const failure = new Error("storage failure");
  const onError = vi.fn();

  const handler = createAiSettingsHandler({
    router: makeRouter(),
    getOverride: () => {
      controller.abort();
      throw failure;
    },
    setOverride: () => {},
    onError,
  });

  const response = await handler(new Request("http://local/ai-settings", {
    signal: controller.signal,
  }));

  expect(response.status).toBe(500);
  expect(onError).toHaveBeenCalledExactlyOnceWith(failure, undefined);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/chat/server/ai-settings.test.ts tests/chat/server/ai-settings-ladder.test.ts
```

Expected RED: confirmed disconnects produce 500 or 400 and reach `onError`. Pre-aborted requests begin processing.

- [ ] **Step 3: Write minimal implementation**

Import the existing Web-compatible classifier:

```ts
import { isAbortError } from "./tool-loop.js";
```

Add these private helpers beside `jsonError`:

```ts
function requestCancelled(req: Request, error: unknown): boolean {
  return req.signal.aborted &&
    (isAbortError(error) || error === req.signal.reason);
}

function cancelledResponse(): Response {
  return jsonError(499, "bad_request", "Request cancelled.");
}
```

In `readJsonBody`, replace the body-read catch block:

```ts
} catch (error) {
  if (requestCancelled(req, error)) return cancelledResponse();
  report(error);
  return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
}
```

At the start of the function returned by `settingsHandler`:

```ts
if (req.signal.aborted) return cancelledResponse();
```

Replace its authorization catch block:

```ts
} catch (error) {
  if (requestCancelled(req, error)) return cancelledResponse();
  report(error, ctx);
  return jsonError(500, "internal", ERROR_MESSAGES.internal);
}
```

Immediately after authorization and before invoking `respond`:

```ts
if (req.signal.aborted) return cancelledResponse();
```

At the top of the `respond` catch block:

```ts
if (requestCancelled(req, error)) return cancelledResponse();
```

Preserve the existing `AiSettingsError` mappings. For an unavailable service error carrying an original cause, recognize request cancellation before reporting the cause:

```ts
if (error.code === "unavailable") {
  const cause = Object.hasOwn(error, "cause") ? error.cause : error;
  if (requestCancelled(req, cause)) return cancelledResponse();
  report(cause, ctx);
  return jsonError(503, "unavailable", SERVICE_ERROR_MESSAGES.unavailable);
}
```

In the legacy GET/DELETE handler catch, propagate confirmed cancellation to the shared handler:

```ts
} catch (error) {
  if (serviceBacked || requestCancelled(req, error)) throw error;
  report(error);
  return jsonError(500, "internal", ERROR_MESSAGES.internal);
}
```

After successful body reads and before mutation, check the signal again:

```ts
if (body instanceof Response) return body;
if (req.signal.aborted) return cancelledResponse();
```

Apply this pattern to override PUT, ladder PUT, and models POST.

Add to the public handler remarks and `onError` documentation:

```ts
/**
 * Confirmed client cancellation returns a sanitized HTTP 499 response
 * with `cache-control: no-store` and bypasses `onError`. Internal abort
 * failures while the request remains active follow normal error handling.
 */
```

Use the existing JSON error vocabulary. Do not introduce a new public Chat Error Code.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/chat/server/ai-settings.test.ts tests/chat/server/ai-settings-ladder.test.ts tests/chat/server/handler-hardening.test.ts tests/server/feature-auth.test.ts
```

Expected PASS: confirmed client cancellations return sanitized 499 responses without logging. Internal cancellation, unrelated failures, malformed bodies, conflicts, and unavailable services retain their established behavior.

- [ ] **Step 5: Commit**

```bash
git add src/chat/server/ai-settings.ts tests/chat/server/ai-settings.test.ts tests/chat/server/ai-settings-ladder.test.ts && git commit -m "fix(chat): distinguish settings client disconnects from internal failures (#145)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 5 — Keep concurrent AI Settings revisions consistent and label refresh actions

**Issues:** #144, #148

**Files:**

- Modify `src/ui/ai/create-ai-settings.ts:180–185,255–265,362–386`
- Modify `src/ui/ai/fallback-ladder-editor.tsx:122–137,213–240,372–374`
- Test `tests/ui/ai-settings.test.tsx:1750–1835,1837–1907`
- Test `tests/ui/fallback-ladder-editor.test.tsx:231–279,415–467`
- Verify `src/ui/ai/ai-settings-panel.tsx:400–410`

- [ ] **Step 1: Write the failing test**

Strengthen the existing controlled delayed-write test in `tests/ui/ai-settings.test.tsx`. Immediately after `const staleLadderResult = await delayedLadder;`, add:

```ts
expect(staleLadderResult.ladderSettings?.revision).toBe("rev-2");
expect(staleLadderResult.ladderSettings).toEqual(
  controller.snapshot()?.ladderSettings,
);
expect(staleLadderResult.override).toEqual(rev2OverrideSnapshot.override);
```

Add a second regression beside that test:

```ts
it("returns the accepted revision for the editor's next ladder save", async () => {
  const initial: AiSettingsSnapshot = {
    ...ladderSnapshot,
    ladderSettings: { ...ladderSettings, revision: "base" },
  };
  const delayed: AiSettingsSnapshot = {
    ...ladderSnapshot,
    ladderSettings: { ...ladderSettings, revision: "older" },
  };
  const accepted: AiSettingsSnapshot = {
    ...overrideSnapshot,
    ladderSettings: { ...ladderSettings, revision: "authoritative" },
  };

  let resolveSave!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveSave = resolve;
  });
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(initial))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(Response.json(accepted))
    .mockResolvedValueOnce(Response.json(accepted));

  const controller = createAiSettings({
    endpoint: "/api/ai/settings",
    fetch: fetcher,
  });

  await controller.refresh();
  const saving = controller.ladder!.save({
    expectedRevision: "base",
    routes: ladderSettings.saved,
  });
  await controller.save({ provider: "openai", model: "gpt-x" });
  resolveSave(Response.json(delayed));

  const result = await saving;
  controller.applySnapshot(result);

  expect(result.ladderSettings?.revision).toBe("authoritative");
  expect(controller.snapshot()).toEqual(accepted);

  await controller.ladder!.save({
    expectedRevision: result.ladderSettings!.revision,
    routes: null,
  });

  const init = fetcher.mock.calls[3]![1] as RequestInit;
  expect(JSON.parse(String(init.body))).toEqual({
    expectedRevision: "authoritative",
    routes: null,
  });
});
```

In `tests/ui/fallback-ladder-editor.test.tsx`, replace the exact action query:

```ts
await user.click(within(row).getByRole("button", {
  name: "Refresh models for Anthropic",
}));
```

Add:

```tsx
it("exposes a separate accessible refresh action for each provider", () => {
  const { client } = createClient();
  renderEditor({ client });

  expect(screen.getByRole("button", {
    name: "Refresh models for Anthropic",
  })).toBeInTheDocument();

  expect(screen.getByRole("button", {
    name: "Refresh models for OpenAI",
  })).toBeInTheDocument();

  expect(screen.queryByRole("button", {
    name: "Refresh models",
  })).not.toBeInTheDocument();
});
```

Keep all existing inverse-order, failed-write, forwarded-result, stale-GET, conflict, and target-switch cases.

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/ui/ai-settings.test.tsx tests/ui/fallback-ladder-editor.test.tsx
```

Expected RED: the delayed ladder promise resolves with its discarded response, while the controller retains the accepted override snapshot. Both refresh buttons expose an identical accessible name.

- [ ] **Step 3: Write minimal implementation**

Retain concurrent writes, the existing write sequence, and the `ladderResults` ownership check. Replace the acceptance callback inside `ladder.save`:

```ts
(data) => {
  if (!isAiSettingsSnapshot(data)) {
    throw new Error("Invalid AI settings response.");
  }

  const current = snapshot();
  const superseded = myWriteSeq <= committedWriteSeq;
  const result = { ...(superseded && current !== undefined ? current : data) };

  ladderResults.add(result);
  if (!superseded) commitWrite(result, myWriteSeq);

  return result;
},
```

The existing editor calls `resetDraft(snapshot.ladderSettings ?? props.state)` after a successful save. Returning the accepted snapshot makes that reset use the controller’s revision. Preserve the existing `applySnapshot` WeakSet check so forwarding the response cannot overwrite a subsequent write.

Add this regression for the complementary ordering where the faster override still contains the original ladder revision:

```ts
it("reconciles an accepted override that predates the ladder commit", async () => {
  const initial: AiSettingsSnapshot = {
    ...ladderSnapshot,
    ladderSettings: { ...ladderSettings, revision: "base" },
  };
  const override: AiSettingsSnapshot = {
    ...overrideSnapshot,
    ladderSettings: { ...ladderSettings, revision: "base" },
  };
  const committed: AiSettingsSnapshot = {
    ...ladderSnapshot,
    ladderSettings: { ...ladderSettings, revision: "committed" },
  };
  const authoritative: AiSettingsSnapshot = {
    ...overrideSnapshot,
    ladderSettings: { ...ladderSettings, revision: "committed" },
  };

  let resolveSave!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveSave = resolve;
  });
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(initial))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(Response.json(override))
    .mockResolvedValueOnce(Response.json(authoritative));

  const controller = createAiSettings({
    endpoint: "/api/ai/settings",
    fetch: fetcher,
  });

  await controller.refresh();
  const saving = controller.ladder!.save({
    expectedRevision: "base",
    routes: ladderSettings.saved,
  });
  await controller.save({ provider: "openai", model: "gpt-x" });
  resolveSave(Response.json(committed));

  const result = await saving;
  expect(result).toEqual(authoritative);
  expect(controller.snapshot()).toEqual(authoritative);
  expect(fetcher).toHaveBeenCalledTimes(4);
});
```

Have the tester establish this second RED before implementing the reconciliation path.

Replace the request callback in `ladder.save` with:

```ts
async (target, signal) => {
  myWriteSeq = ++writeSeq;

  let data: unknown;
  if (target.ladder) {
    data = await target.ladder.save(input, signal);
  } else {
    if (target.endpoint === undefined) {
      throw new Error("Ladder editing is unavailable.");
    }
    const endpoint = target.ladderUrl ?? aiSettingsLadderEndpoints(target.endpoint).ladder;
    data = await readLadderJson(
      endpoint,
      "PUT",
      "Could not save the fallback ladder.",
      signal,
      input,
    );
  }

  syncTarget();
  signal.throwIfAborted();

  if (
    isAiSettingsSnapshot(data) &&
    myWriteSeq <= committedWriteSeq &&
    snapshot()?.ladderSettings?.revision === input.expectedRevision &&
    data.ladderSettings !== undefined &&
    data.ladderSettings.revision !== input.expectedRevision
  ) {
    const refreshed = await runRefresh();
    syncTarget();
    signal.throwIfAborted();
    if (!refreshed && snapshot()?.ladderSettings?.revision === input.expectedRevision) {
      throw new Error("Could not reconcile the saved fallback ladder.");
    }
  }

  return data;
},
```

Keep the existing accepted-write freshness check in `runRefresh`. Revision identifiers are opaque. Compare equality only.

The reconciliation GET uses the existing target, disposal, and write sequencing protections. Verify that a failed refresh cannot silently report a successful rebase, and preserve the existing conflict path for a rejected ladder write.

Update the public controller’s ladder remarks:

```ts
/**
 * A successful ladder save returns the accepted settings snapshot used by
 * the controller. An overlapping Model Override cannot leave the editor
 * with a different acknowledged revision.
 */
```

In `fallback-ladder-editor.tsx`, update the existing button:

```tsx
<Button
  variant="outline"
  size="sm"
  class="h-9 justify-self-start"
  aria-label={`Refresh models for ${providerName(provider)}`}
  loading={info()?.refreshing}
  disabled={saving()}
  onClick={() => void loadModels(provider, true)}
>
  Refresh models
</Button>
```

Preserve the visible label, provider discovery behavior, focus handling, and refresh cancellation.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/ui/ai-settings.test.tsx tests/ui/ai-settings-usage.test.tsx tests/ui/fallback-ladder-editor.test.tsx
```

Expected PASS: both write orderings retain the accepted snapshot, stale ladder revisions cannot become the editor’s next base, and the refresh actions have distinct accessible names.

- [ ] **Step 5: Commit**

```bash
git add src/ui/ai/create-ai-settings.ts src/ui/ai/fallback-ladder-editor.tsx tests/ui/ai-settings.test.tsx tests/ui/fallback-ladder-editor.test.tsx && git commit -m "fix(ui): reconcile overlapping settings revisions and label provider refresh actions (#144, #148)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 6 — Stop discovery at its limits and normalize external cooldowns

**Issues:** #149, #91

**Files:**

- Modify `src/ai/transports/anthropic-messages.ts:1230–1285`
- Modify `src/ai/router/router.ts:68–108`
- Test `tests/ai/discovery.test.ts:116–123,339–384`
- Test `tests/ai/router/hooks.test.ts:28–57,169–185`
- Verify `tests/ai/router/complete.test.ts:451–468`
- Verify `tests/ai/transports/anthropic-messages.test.ts:1326–1362,1584–1635`

- [ ] **Step 1: Write the failing test**

Inside `describe("listProviderModels Anthropic")`, add:

```ts
it("returns ten pages without requiring a cursor after the final allowed page", async () => {
  const recording = createRecordingFetch(
    Array.from({ length: 10 }, (_, index) =>
      anthropicPage([{ id: `page-model-${index}` }], {
        hasMore: true,
        ...(index < 9 ? { lastId: `cursor-${index}` } : {}),
      })
    ),
  );

  const settings = settingsOf(buildRouter([
    anthropic({
      apiKey: "test-key",
      defaultModel: "claude-sonnet-5-5",
      fetch: recording.fetch,
    }),
  ]));

  const result = await settings.listProviderModels("anthropic", { refresh: true });

  expect(recording.requests).toHaveLength(10);
  expect(result.issues).toEqual([]);
  expect(result.models).toHaveLength(10);
  expect(result.models.every((model) => model.source === "live")).toBe(true);
  recording.assertExhausted();
});

it("returns the first 1000 items without validating an unused cursor", async () => {
  const recording = createRecordingFetch([
    anthropicPage(
      Array.from({ length: 1001 }, (_, index) => ({ id: `item-${index}` })),
      { hasMore: true },
    ),
  ]);

  const settings = settingsOf(buildRouter([
    anthropic({
      apiKey: "test-key",
      defaultModel: "claude-sonnet-5-5",
      fetch: recording.fetch,
    }),
  ]));

  const result = await settings.listProviderModels("anthropic", { refresh: true });

  expect(recording.requests).toHaveLength(1);
  expect(result.issues).toEqual([]);
  expect(result.models).toHaveLength(1000);
  expect(result.models.some((model) => model.id === "item-1000")).toBe(false);
  recording.assertExhausted();
});

it("still rejects a missing cursor on an intermediate page", async () => {
  const recording = createRecordingFetch([
    anthropicPage([{ id: "intermediate-model" }], { hasMore: true }),
  ]);

  const settings = settingsOf(buildRouter([
    anthropic({
      apiKey: "test-key",
      defaultModel: "claude-sonnet-5-5",
      fetch: recording.fetch,
    }),
  ]));

  const result = await settings.listProviderModels("anthropic", { refresh: true });

  expect(recording.requests).toHaveLength(1);
  expect(result.issues.length).toBeGreaterThan(0);
  recording.assertExhausted();
});
```

In `tests/ai/router/hooks.test.ts`, add:

```ts
it.each([null, false, 42, "bad", {}, { key: 12 }])(
  "ignores a malformed external Cooldown entry %j",
  async (malformed) => {
    const primary = fakeTransport({ completions: [{ text: "ok" }] });
    const recorded = recordHooks();
    const cooldowns: CooldownStore = {
      async get() {
        return malformed as never;
      },
      async set() {},
      async list() {
        return [];
      },
    };

    const router = createRouter({
      providers: [providerFor("primary", primary)],
      cooldowns,
      hooks: recorded.hooks,
    });

    await expect(router.complete(REQUEST)).resolves.toMatchObject({ text: "ok" });
    expect(recorded.events).toContainEqual({
      type: "cooldown-store-error",
      operation: "get",
    });
  },
);

it("preserves a valid local cooldown when the external store returns null", async () => {
  const primary = fakeTransport({
    completions: [{ error: new PelenError("rate_limited") }],
  });
  const secondary = fakeTransport({
    completions: [{ text: "first" }, { text: "second" }],
  });

  const router = createRouter({
    providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
    cooldowns: {
      async get() {
        return null as never;
      },
      async set() {},
      async list() {
        return [];
      },
    },
  });

  await expect(router.complete(REQUEST)).resolves.toMatchObject({ text: "first" });
  await expect(router.complete(REQUEST)).resolves.toMatchObject({ text: "second" });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/ai/discovery.test.ts tests/ai/router/hooks.test.ts tests/ai/router/complete.test.ts
```

Expected RED: discovery reports invalid output on a capped final page, and corrupt external cooldown entries either throw or bypass validation.

- [ ] **Step 3: Write minimal implementation**

Replace the early pagination break immediately before reading `payload.last_id`:

```ts
if (payload.has_more !== true || page === 9 || itemCount >= 1_000) break;
```

Keep the existing item slicing, duplicate-cursor detection, cursor encoding, provider metadata, and loop bounds.

Replace `protectedStore.get`:

```ts
async get(key) {
  let stored: Cooldown | undefined;
  try {
    const candidate: unknown = await external.get(key);
    if (candidate !== undefined) {
      if (
        wellFormed(candidate) &&
        candidate.key === key &&
        Number.isFinite(candidate.until)
      ) {
        stored = candidate;
      } else {
        emit({ type: "cooldown-store-error", operation: "get" });
      }
    }
  } catch {
    emit({ type: "cooldown-store-error", operation: "get" });
  }
  return longer(await local.get(key), stored, clock.now());
},
```

An `undefined` external miss remains a normal miss. A malformed entry cannot suppress the local cooldown. Keep the existing public `CooldownStore` interface.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/ai/discovery.test.ts tests/ai/transports/anthropic-messages.test.ts tests/ai/router/hooks.test.ts tests/ai/router/complete.test.ts tests/ai/router/clock.test.ts tests/ai/cooldowns/memory.test.ts
```

Expected PASS: both discovery limits terminate successfully without another cursor, malformed intermediate pages still fail, and local cooldown protection survives invalid external results.

- [ ] **Step 5: Commit**

```bash
git add src/ai/transports/anthropic-messages.ts src/ai/router/router.ts tests/ai/discovery.test.ts tests/ai/router/hooks.test.ts && git commit -m "fix(ai): stop discovery at pagination limits and guard malformed cooldown reads (#149, #91)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 7 — Restore Testing Kit lifecycle and Router fidelity

**Issues:** #94, #95, #97

**Files:**

- Modify `src/testing/trace.ts:90–105,123–147,185–215,246–285,436–485,555–615`
- Create `src/ai/usage/ledger.ts:1–16` as an internal-only seam
- Modify `src/ai/router/router.ts:25–34,410–436`
- Modify `src/testing/rig.ts:1–32,90–109`
- Modify `src/testing/eval.ts:1–9,158–190,229–253`
- Test `tests/testing/trace.test.ts:148–207`
- Test `tests/testing/rig.test.ts:1–58`
- Test `tests/testing/eval.test.ts:1–8,92–130,171–193,240–259`
- Verify `src/ai/status.ts:107–116`
- Verify `src/ai/config.ts:25–36`

- [ ] **Step 1: Write the failing test**

**#94 — Attempt Trace isolation**

In `tests/testing/trace.test.ts` add:

```ts
it("isolates late pre-clear events from the next visible call", async () => {
  const { recorder, router } = setup(
    scriptedProvider("primary", [
      reply.stream(["old"]),
      reply.stream(["new"]),
    ]),
  );

  const oldStream = router.stream(ask);
  const oldIterator = oldStream[Symbol.asyncIterator]();
  await oldIterator.next();

  recorder.clear();
  expect(recorder.calls).toEqual([]);
  expect(recorder.unattributed).toEqual([]);

  const newStream = router.stream(ask);
  const newIterator = newStream[Symbol.asyncIterator]();

  recorder.hooks.onEvent?.({
    type: "attempt-failed",
    route: { provider: "retired", model: "old-model" },
    code: "timeout",
  });

  expect(recorder.calls).toHaveLength(1);
  expect(recorder.last().events).toEqual([]);
  expect(recorder.unattributed).toEqual([]);

  await oldIterator.return!();
  await newIterator.next();
  await newIterator.return!();

  expect(recorder.last().events.some((event) =>
    "route" in event && event.route.provider === "retired"
  )).toBe(false);
});

it("keeps an unstarted pre-clear stream isolated when iteration begins later", async () => {
  const { recorder, router } = setup(
    scriptedProvider("primary", [reply.stream(["old"]), reply.text("new")]),
  );

  const oldStream = router.stream(ask);
  recorder.clear();

  const iterator = oldStream[Symbol.asyncIterator]();
  await iterator.next();
  await iterator.return!();

  expect(recorder.calls).toEqual([]);
  expect(recorder.unattributed).toEqual([]);

  const result = await router.complete(ask);
  expect(traceOf(result)?.status).toBe("succeeded");
  expect(recorder.calls).toHaveLength(1);
  expect(recorder.last().concurrent).toBe(false);
});

it("preserves same-generation ambiguity after clear", async () => {
  const { recorder, router } = setup(
    scriptedProvider("primary", [
      reply.stream(["one"]),
      reply.stream(["two"]),
    ]),
  );

  recorder.clear();

  const first = router.stream(ask)[Symbol.asyncIterator]();
  const second = router.stream(ask)[Symbol.asyncIterator]();

  recorder.hooks.onEvent?.({
    type: "attempt-start",
    route: primaryRoute,
    attempt: 1,
  });

  expect(recorder.unattributed).toHaveLength(1);
  expect(recorder.calls.every((call) => call.concurrent)).toBe(true);

  await first.return!();
  await second.return!();
});
```

**#95 — Implicit usage ledger**

Extend the stores import in `tests/testing/rig.test.ts`:

```ts
import {
  inspectableCooldownStore,
  recordingUsageLedger,
} from "../../src/testing/stores.js";
```

Add:

```ts
it("omits empty implicit usage while retaining recorded usage inspection", async () => {
  const t = createTestRouter({
    providers: [
      scriptedProvider("primary", [
        reply.text("ok", { usage: { inputTokens: 3, outputTokens: 2 } }),
      ]),
      scriptedProvider("backup", []),
    ],
  });

  const before = await t.router.status();
  expect(before.providers[0]).not.toHaveProperty("usage");
  expect(before.providers[1]).not.toHaveProperty("usage");

  await t.router.complete(ask);

  expect(t.usage.records).toHaveLength(1);
  expect(t.usage.records[0]).toMatchObject({
    provider: "primary",
    inputTokens: 3,
    outputTokens: 2,
  });

  const after = await t.router.status();
  expect(after.providers[0]?.usage).toMatchObject({ requests: 1 });
  expect(after.providers[1]).not.toHaveProperty("usage");
});

it("exposes empty usage when a ledger is explicitly configured", async () => {
  const usage = recordingUsageLedger();
  const t = createTestRouter({
    providers: [scriptedProvider("primary", [reply.text("ok")])],
    usage,
  });

  expect(t.usage).toBe(usage);
  expect((await t.router.status()).providers[0]?.usage).toMatchObject({
    requests: 0,
  });
});

it("retains explicit usage semantics when an implicit ledger is reused", async () => {
  const first = createTestRouter({
    providers: [scriptedProvider("primary", [reply.text("one")])],
  });
  const second = createTestRouter({
    providers: [scriptedProvider("primary", [reply.text("two")])],
    usage: first.usage,
  });

  expect((await first.router.status()).providers[0]).not.toHaveProperty("usage");
  expect((await second.router.status()).providers[0]?.usage).toMatchObject({
    requests: 0,
  });
});
```

**#97 — Scripted Judge failures**

In `tests/testing/eval.test.ts`, extend the error import:

```ts
import { PelenError, RoutesExhaustedError } from "../../src/ai/errors.js";
```

Replace existing assertions for repeated raw `rate_limited` failures with:

```ts
await expect(judge.completeObject(judgeRequest)).rejects.toMatchObject({
  code: "routes_exhausted",
  attempts: [{
    route: { provider: "scripted-judge", model: "test-judge" },
    outcome: "failed",
    code: "rate_limited",
  }],
});
await expect(judge.completeObject(judgeRequest)).rejects.toBeInstanceOf(
  RoutesExhaustedError,
);
```

Add:

```ts
it.each([
  [fail.rateLimited(), "rate_limited"],
  [fail.unavailable(), "provider_unavailable"],
  [fail.timeout(), "timeout"],
] as const)("wraps fallback-eligible scripted failures", async (outcome, code) => {
  const judge = scriptedJudge([outcome]);
  const request = {
    ...judgeRequest,
    provider: "custom-judge",
    model: "judge-model",
  };

  const error = await judge.completeObject(request).catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(RoutesExhaustedError);
  expect(error).toMatchObject({
    code: "routes_exhausted",
    attempts: [{
      route: { provider: "custom-judge", model: "judge-model" },
      outcome: "failed",
      code,
    }],
  });
  expect(judge.calls[0]?.outcome).toBe(outcome.kind);
});

it.each([
  [fail.auth(), "auth"],
  [fail.policy(), "policy"],
  [fail.invalidOutput(), "invalid_output"],
] as const)("preserves terminal scripted failures", async (outcome, code) => {
  const judge = scriptedJudge([outcome]);
  await expect(judge.completeObject(judgeRequest)).rejects.toMatchObject({ code });
});

it("propagates an explicit Error entry unchanged", async () => {
  const error = new PelenError("rate_limited");
  const judge = scriptedJudge([error]);
  await expect(judge.completeObject(judgeRequest)).rejects.toBe(error);
});
```

Keep the existing request-deadline, invalid-output, pre-abort, raw exception, script depletion, and malformed-fixture tests.

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/testing/trace.test.ts tests/testing/rig.test.ts tests/testing/eval.test.ts
```

Expected RED:

- A retired call’s event is attributed to the next visible call.
- Untouched providers expose empty implicit usage.
- Scripted fallback failures escape as individual `PelenError` instances.

- [ ] **Step 3: Write minimal implementation**

**#94 — Separate recorder generations**

In `TraceState`, add:

```ts
generation: number;
```

In `RecorderInternals`, add:

```ts
generation: number;
readonly retired: Set<TraceState>;
```

In `newState`, initialize:

```ts
generation: 0,
```

In `attemptRecorder()` initialization, add:

```ts
generation: 0,
retired: new Set(),
```

Replace `open()`:

```ts
function open(internals: RecorderInternals, method: TracedMethod): TraceState {
  const state = newState(internals.nextId++, method, internals.now(), false);
  state.generation = internals.generation;
  internals.calls.push(state);
  viewOf(state);
  return state;
}
```

Replace `enter()`:

```ts
function enter(internals: RecorderInternals, state: TraceState): void {
  if (state.generation !== internals.generation) {
    internals.retired.add(state);
    return;
  }

  for (const other of internals.inFlight) {
    other.concurrent = state.concurrent = true;
    other.overlaps.add(state);
    state.overlaps.add(other);
  }

  internals.inFlight.add(state);
}
```

Introduce the shared terminal cleanup:

```ts
function leave(internals: RecorderInternals, state: TraceState): void {
  internals.inFlight.delete(state);
  internals.retired.delete(state);
}
```

Replace the existing `internals.inFlight.delete(state)` calls in `succeed()` and `failWith()` with:

```ts
leave(internals, state);
```

Replace `record()`:

```ts
const record = (event: RouterEvent): void => {
  // Router hooks carry no call identifier. During a generation overlap
  // an event cannot be safely assigned to either generation.
  if (internals.retired.size > 0) return;

  const only = internals.inFlight.size === 1
    ? internals.inFlight.values().next().value
    : undefined;

  if (only !== undefined) apply(only, event, internals.now());
  else internals.unattributed.push(event);
};
```

Replace `clear()`:

```ts
clear() {
  internals.generation += 1;
  for (const state of internals.inFlight) {
    internals.retired.add(state);
  }
  internals.inFlight.clear();
  internals.calls.length = 0;
  internals.unattributed.length = 0;
},
```

Retain monotonic call IDs. Initializing a new generation does not establish a new internal call identity namespace.

Update `AttemptRecorder.clear` TSDoc:

```ts
/**
 * Clears visible traces and unattributed events. Previously started calls
 * remain isolated until they settle. Events without a call identifier are
 * discarded while retired and current generations overlap.
 */
clear(): void;
```

User-provided hooks continue receiving events. The recorder avoids inventing attribution where the Router supplies no call identifier.

**#95 — Supply an internal default ledger without changing explicit configuration**

Create `src/ai/usage/ledger.ts`:

```ts
import type { UsageLedger } from "./types.js";

/** @internal Optional default ledger for Router construction. */
export const implicitUsageLedger: unique symbol = Symbol("pelen.implicitUsageLedger");

/** @internal Construction-only usage defaults, outside the public RouterConfig. */
export interface UsageDefaults {
  readonly [implicitUsageLedger]?: UsageLedger;
}
```

In `src/ai/router/router.ts`, add:

```ts
import { implicitUsageLedger, type UsageDefaults } from "../usage/ledger.js";
```

Replace the ledger selection and preserve the explicit configuration test:

```ts
const defaults: RouterConfig & UsageDefaults = input;
const usageLedger: UsageLedger =
  config.usage ?? defaults[implicitUsageLedger] ?? memoryUsageLedger();
const exposeEmptyUsage = config.usage !== undefined || config.budget !== undefined;
```

In `src/testing/rig.ts`, add:

```ts
import { implicitUsageLedger } from "../ai/usage/ledger.js";
```

Retain:

```ts
const usage = usageOption ?? recordingUsageLedger();
```

Replace the base Router construction:

```ts
const routerConfig = {
  ...config,
  providers,
  clock,
  cooldowns,
  hooks: trace.hooks,
  ...(usageOption === undefined
    ? { [implicitUsageLedger]: usage }
    : { usage }),
};
const base = createRouter(routerConfig);
```

The existing Router accounting path records each successful request once. An explicit budget retains its established behavior. The symbol belongs to the constructor input and does not mutate or permanently brand a ledger instance.

Update the `TestRouterOptions.usage` field comment:

```ts
/**
 * Recording Usage Ledger. An explicitly supplied ledger exposes empty
 * provider usage in status. The default ledger remains inspectable and
 * exposes usage after requests have been recorded for that provider.
 * @default recordingUsageLedger()
 */
readonly usage?: RecordingUsageLedger;
```

Keep the new internal file outside all public barrels.

**#97 — Wrap only fallback-eligible scripted outcomes**

In `src/testing/eval.ts`, update imports:

```ts
import { DEFAULT_ROUTING_POLICY } from "../ai/config.js";
import { PelenError, RoutesExhaustedError } from "../ai/errors.js";
```

Immediately after the deadline construction block and before the outcome-processing `try`, initialize:

```ts
let scriptedFailure = false;
```

After the explicit Error-entry check, set:

```ts
if (entry instanceof Error) throw entry;
scriptedFailure = isScriptOutcome(entry) && entry.kind.startsWith("fail.");
call.outcome = isScriptOutcome(entry) ? entry.kind : "value";
```

Replace the outcome-processing catch:

```ts
} catch (error) {
  if (call.outcome === "pending") call.outcome = "error";

  checkDeadline(deadline, signal, route);

  if (
    scriptedFailure &&
    error instanceof PelenError &&
    error.code !== "aborted" &&
    error.code !== "invalid_output" &&
    error.code !== "model_not_allowed" &&
    error.code !== "routes_exhausted" &&
    DEFAULT_ROUTING_POLICY.fallbackOn.includes(error.code)
  ) {
    throw new RoutesExhaustedError([{
      route,
      outcome: "failed",
      code: error.code,
    }]);
  }

  throw error;
} finally {
  deadline.dispose();
}
```

Keep deadline checking before the fallback conversion. This preserves caller cancellation and real request timeout semantics.

Add to `scriptedJudge` TSDoc:

```ts
/**
 * A fallback-eligible `fail.*` outcome exhausts the simulated route and
 * rejects with `RoutesExhaustedError` carrying one failed attempt.
 * Explicit Error entries, terminal failures, validation errors and caller
 * cancellation retain their individual error semantics.
 */
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/testing/trace.test.ts tests/testing/rig.test.ts tests/testing/eval.test.ts tests/testing/outcomes.test.ts tests/ai/status.test.ts tests/ai/router/hooks.test.ts tests/boundaries.test.ts
```

```bash
npm run build:testing
```

Expected PASS: cleared generations remain isolated, same-generation overlap remains observable, implicit usage follows production status semantics, explicit ledgers continue to work, and Scripted Judge exhaustion matches Router attempt metadata.

- [ ] **Step 5: Commit**

```bash
git add src/testing/trace.ts src/ai/usage/ledger.ts src/ai/router/router.ts src/testing/rig.ts src/testing/eval.ts tests/testing/trace.test.ts tests/testing/rig.test.ts tests/testing/eval.test.ts && git commit -m "fix(testing): isolate cleared traces and align usage and judge failures with Router semantics (#94, #95, #97)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 8 — Make model retirement drift non-blocking in ordinary checks

**Issues:** #106

**Files:**

- Modify `scripts/lib/docs-sync/index.d.mts:157–174,217–235`
- Modify `scripts/lib/docs-sync/index.mjs:250–275,294–327,335–395`
- Modify `scripts/docs-check.mjs:44–45,61–69`
- Modify `scripts/lib/docs-sync/gates/model-ids.mjs:112–130`
- Test `tests/docs-sync/model-ids.test.ts:10–18,80–119,158–166`
- Test `tests/docs-sync/cli.test.ts:30–45,47–75,120–140`
- Verify `.github/workflows/ci.yml:46–48`
- Verify `.github/workflows/docs-drift.yml:46–57`

- [ ] **Step 1: Write the failing test**

In `tests/docs-sync/model-ids.test.ts`, change the existing retirement diagnostic expectation to use severity `"warning"`:

```ts
expect(out.map(pick)).toEqual([{
  gate: "model-ids",
  severity: "warning",
  code: "KNOWN_MODELS_STALE",
  file: "src/ai/models.ts",
  line: expectedLine,
  column: undefined,
}]);
```

Add:

```ts
it.each([
  [false, "warning"],
  [true, "error"],
] as const)(
  "uses live=%s to select retirement diagnostic severity",
  async (live, severity) => {
    const table = [
      "export const KNOWN_MODELS = {",
      "  openai: {",
      '    "gpt-6-luna": { lifecycle: "deprecated", retiresOn: "2026-01-01" },',
      "  },",
      "};",
      "",
    ].join("\n");

    const stale = {
      provider: "openai",
      id: "gpt-6-luna",
      lifecycle: "deprecated" as const,
      replacement: "gpt-6.2-sol",
      retiresOn: "2026-01-01",
    };

    const ctx = createMemoryContext({
      files: { "src/ai/models.ts": table },
      now: new Date("2026-01-01T00:00:00Z"),
      live,
      config: {
        modelIds: {
          ...modelIds,
          registry: async () => ({
            ...registry,
            list: () => [stale],
          }),
        },
      },
    });

    const findings = await findingsOf("model-ids", ctx);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity,
      code: "KNOWN_MODELS_STALE",
      subject: "openai/gpt-6-luna",
      line: 3,
    });
  },
);

it("keeps deterministic model errors blocking in ordinary checks", async () => {
  const findings = await scan({
    "docs/a.md": md(["Use gpt-4o-mini."]),
  });
  expect(findings).toContainEqual(expect.objectContaining({
    severity: "error",
    code: "MODEL_DEPRECATED",
  }));
});
```

In `tests/docs-sync/cli.test.ts`, update the existing injected memory-context construction:

```ts
const ctx = createMemoryContext({
  files,
  ...(opts.now ? { now: opts.now } : {}),
  ...(opts.live !== undefined ? { live: opts.live } : {}),
});
```

Add:

```ts
it.each([
  [false, 0, "warning"],
  [true, 1, "error"],
] as const)(
  "passes live=%s to model checks and returns exit code %i",
  async (live, expectedCode, severity) => {
    const modelGate = gate("model-ids", (ctx) => [
      finding({
        code: "KNOWN_MODELS_STALE",
        severity: ctx.live === true ? "error" : "warning",
        subject: "anthropic/claude-opus-4-5",
      }),
    ]);
    const liveGate = gate("site-live", [], false);
    const args = ["--json", "--now", "2027-01-22"];

    if (live) args.push("--live");

    const result = await run(args, [modelGate, liveGate]);
    const report = JSON.parse(result.stdout) as DocsCheckReport;

    expect(result.code).toBe(expectedCode);
    expect(report.ok).toBe(!live);
    expect(report.findings[0]).toMatchObject({
      code: "KNOWN_MODELS_STALE",
      severity,
    });
    expect(liveGate.calls).toHaveLength(live ? 1 : 0);
  },
);
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/docs-sync/model-ids.test.ts tests/docs-sync/cli.test.ts
```

Expected RED: the default retirement diagnostic is an error, and CLI `--live` does not reach the model gate through its context.

- [ ] **Step 3: Write minimal implementation**

In `scripts/lib/docs-sync/index.d.mts`, add this member to `DocsSyncContext`:

```ts
/** Whether this invocation explicitly enables live drift checks. */
live: boolean;
```

Add this member to both `RepoContextOptions` and `MemoryContextOptions`:

```ts
/** Enable live drift checks. Defaults to false. */
live?: boolean;
```

In the `buildContext` JSDoc parameter object, add:

```ts
 *   live: boolean;
```

Update its destructuring signature:

```js
function buildContext({
  repoRoot,
  now,
  live,
  fs,
  packageJson,
  config,
  api,
  importDist,
  fetch,
  exec,
  sleep,
}) {
```

In the constructed context object alongside `now`, add:

```js
live,
```

In both `createMemoryContext` and `createRepoContext`, add the following property to the `buildContext` call:

```js
live: opts.live === true,
```

In `scripts/docs-check.mjs`, replace context construction at line 68:

```js
const ctx = (io.createContext ?? createRepoContext)(io.cwd ?? scriptRoot, {
  ...(now === undefined ? {} : { now }),
  live: values.live === true,
});
```

Preserve existing gate selection, including the addition of `site-live` under `--live`.

In `scripts/lib/docs-sync/gates/model-ids.mjs`, change only the `KNOWN_MODELS_STALE` severity:

```js
severity: ctx.live === true ? "error" : "warning",
```

Keep the date comparison, subject, provider block lookup, file, line, remediation, and diagnostic message stable.

Leave the ordinary PR workflow and weekly drift workflow unchanged. The weekly workflow already supplies `--live`, and the CLI already exits according to `report.ok`.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/docs-sync/model-ids.test.ts tests/docs-sync/cli.test.ts
```

```bash
npm run docs:check -- --gate model-ids --now 2027-01-22 --json
```

Expected PASS: the default pinned-date check reports stale model entries as warnings and exits successfully when no independent errors exist. The isolated CLI test establishes live-mode failure without making a network request. Deterministic model errors retain their existing severity.

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/docs-sync/index.d.mts scripts/lib/docs-sync/index.mjs scripts/docs-check.mjs scripts/lib/docs-sync/gates/model-ids.mjs tests/docs-sync/model-ids.test.ts tests/docs-sync/cli.test.ts && git commit -m "fix(docs-sync): reserve blocking model retirement drift for live checks (#106)"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

### Task 9 — Synchronize documentation, packaged skills, and release notes

**Issues:** #120, #123, #125, #126, #127, #144, #145, #148, #149, #91, #94, #95, #97, #106

**Files:**

- Modify `site/content/server.md:23,84,115–126,142`
- Modify `site/content/chat.md:105–108,198–204`
- Modify `site/content/testing.md:13–33,77–115`
- Modify `skills/pelen-chat/SKILL.md:91–95,158–173,213`
- Modify `skills/pelen-testing/SKILL.md:26–34,38–80`
- Regenerate `src/skills/data.ts` in full
- Modify `CHANGELOG.md:1–59`
- Verify `GLOSSARY.md` definitions for Origin Guard, Attempt Trace, Model Override, and Fallback Ladder
- Verify `package.json:144–160`

**Task type:** Mechanical documentation synchronization and verification. The preceding eight tasks own behavioral regression coverage. This task uses the generated-content synchronization gate as its RED check.

- [ ] **Step 1: Prepare the documentation changes**

Update the existing server authorization explanation in `site/content/server.md`:

```md
Omit `authorize` to run an open server with an undefined context. When
configured, `authorize` must return an identity. Returning `null` or
`undefined` rejects the request with HTTP 401. A public Custom Route skips
authorization. The Origin Guard still applies.
```

Update the Origin Guard section:

```md
### Origin Guard

The Origin Guard checks a configured `csrf.allowedHosts` list on every
HTTP method, including GET, HEAD and OPTIONS. This also covers public
routes and the health and version endpoints.

A host without a port accepts that exact hostname on any port. A host
with a port requires the effective request port to match. Hostnames are
case-insensitive. Use brackets around IPv6 addresses.

The guard reads the Host header when present and otherwise uses the
request URL authority. It ignores X-Forwarded-Host. Configure a trusted
proxy or adapter to preserve the authority you intend to validate.

Omitting `allowedHosts` leaves authority unrestricted. An empty array
rejects every request. Invalid configuration, wildcard entries, schemes,
paths and malformed ports throw TypeError during construction.

After the authority check, safe methods pass. Unsafe methods retain the
existing allowedOrigins, Fetch Metadata and same-origin checks. A rejected
request receives HTTP 403. Setting `csrf: false` disables both checks.
```

Add the following checked example:

````md
```ts
import { createPelenServer } from "@pelen/kit/server";

const server = createPelenServer({
  csrf: {
    allowedHosts: ["app.example.com:443", "localhost:3000", "[::1]:3000"],
    allowedOrigins: ["https://app.example.com"],
  },
});

export default server;
```
````

Add the Base Path note:

```md
Base Path matching decodes each segment separately. Equivalent uppercase
and lowercase hexadecimal percent escapes match the same route. Encoded
path separators and malformed segments remain invalid.
```

Update `site/content/chat.md`:

```md
The standalone Chat, Chat Sessions and AI Settings handlers accept
anonymous requests when `authorize` is omitted. A configured callback
must return an identity. Both `null` and `undefined` produce HTTP 401,
including a missing session lookup.

AI Settings handlers return a sanitized HTTP 499 response when the
request is already aborted or the client disconnects during processing.
Confirmed client cancellation bypasses `onError`. A provider or storage
failure while the request remains active follows normal error handling.
```

Update `site/content/testing.md`:

```md
`createTestRouter` records successful usage in `t.usage.records`.
Without an explicit Usage Ledger or Budget Policy, `router.status()`
omits usage for providers that have no recorded requests. Supplying a
ledger or budget exposes the corresponding empty usage summaries.

`attemptRecorder().clear()` immediately clears visible calls and
unattributed events. Calls started before the clear remain isolated until
they settle. During overlap between recorder generations, events without
a call identifier are discarded to prevent incorrect attribution.
Overlapping calls within one generation retain the usual ambiguity rules.

`scriptedJudge` represents one simulated route. A scripted rate limit,
provider-unavailable failure or timeout exhausts that route and raises
`RoutesExhaustedError` with one failed attempt. Explicit Error entries,
invalid output, terminal failures and request cancellation retain their
individual error behavior.
```

Update `skills/pelen-chat/SKILL.md`:

```md
- Omit `authorize` only for intentionally open Chat, Sessions or AI
  Settings handlers. A configured identity callback returning `null` or
  `undefined` rejects the request with HTTP 401.
- On Pelen Server, configure `csrf.allowedHosts` to restrict the request
  authority on every method. Use exact hostnames or bracketed IPv6
  addresses with optional ports. Configure `allowedOrigins` separately
  for trusted browser origins.
- Preserve the intended Host through trusted proxy adapters. The guard
  ignores X-Forwarded-Host.
- Keep Starter App development bound to loopback with `server.cors: false`.
- A confirmed AI Settings client disconnect produces a sanitized HTTP
  499 response and bypasses `onError`.
```

Update `skills/pelen-testing/SKILL.md`:

```md
- Inspect recorded usage through `t.usage.records`. The default recording
  ledger preserves production status visibility for untouched providers.
  An explicitly supplied ledger or budget exposes empty usage summaries.
- Clear an Attempt Trace with `recorder.clear()`. Earlier calls remain
  isolated while settling. Avoid relying on attribution during overlap
  between recorder generations.
- Assert `RoutesExhaustedError` and inspect `attempts` for fallback-eligible
  `scriptedJudge` failures. Explicit Error entries, invalid output and
  caller cancellation retain their original semantics.
```

Under the existing Unreleased heading in `CHANGELOG.md`, add:

```md
### Security

- Standalone Chat, Sessions and AI Settings handlers reject missing
  authorization identities while intentionally open Pelen Server routes
  remain available (#120).
- The Origin Guard validates configuration and supports an optional
  `allowedHosts` restriction on every HTTP method (#123, #127).
- The Starter App disables development-server CORS (#125).

### Fixed

- Base Path matching accepts equivalent percent-encoded segments (#126).
- Concurrent AI Settings writes keep the panel and ladder editor on the
  same acknowledged revision. Model refresh actions identify their
  provider for assistive technology (#144, #148).
- Confirmed AI Settings client disconnects bypass internal-error
  reporting (#145).
- Anthropic model discovery stops at its pagination limits without
  requiring an unused cursor. Malformed external cooldown entries
  preserve local protection (#149, #91).
- The Testing Kit isolates cleared traces, preserves production usage
  visibility and reports exhausted scripted judge routes (#94, #95, #97).
- Model retirement drift emits a warning during ordinary documentation
  checks and remains an error during live checks (#106).
```

Merge these bullets into existing Unreleased subsections where present.

Read the existing glossary definitions. Update any definition that states safe methods always bypass the entire Origin Guard, clearing discards in-flight attribution immediately, or implicit usage is always visible. Keep existing domain terminology.

- [ ] **Step 2: Verify generated skill data is stale**

With the source skill edits present and generated skill data untouched, run:

```bash
node scripts/build-skills.mjs --check
```

Expected RED: the embedded skill data differs from its source Markdown. This is the intended mechanical synchronization failure.

- [ ] **Step 3: Regenerate packaged skills**

The [root package scripts](https://github.com/DennisLoska/pelen/blob/main/package.json#L145-L160) define `skills:write` as the skill-data generator.

```bash
npm run skills:write
```

Review the generated `src/skills/data.ts` diff. Confirm that embedded Chat and Testing Kit content matches the edited Markdown. Keep generated API reference output untouched.

- [ ] **Step 4: Run mechanical and documentation verification**

```bash
node scripts/build-skills.mjs --check
```

```bash
npm run build && npm run docs:coverage && npm run docs:check
```

```bash
npx vitest run tests/docs-sync/model-ids.test.ts tests/docs-sync/cli.test.ts tests/site/site-docs.test.ts tests/cli/template-sync.test.ts tests/boundaries.test.ts
```

Expected PASS: embedded skills match, the package builds, all public declaration documentation passes, checked examples compile, model lifecycle diagnostics use their intended severity, and documentation synchronization remains green.

- [ ] **Step 5: Commit**

```bash
git add site/content/server.md site/content/chat.md site/content/testing.md skills/pelen-chat/SKILL.md skills/pelen-testing/SKILL.md src/skills/data.ts CHANGELOG.md GLOSSARY.md && git commit -m "docs: synchronize security, settings and Testing Kit guidance"
```

- [ ] Complete Stage 1 specification review, then Stage 2 quality review.

## Final Integration and Verification

- [ ] Dispatch a fresh final task reviewer across the complete implementation diff against the approved specification.
- [ ] Resolve accepted findings through the appropriate tester and implementer sequence.
- [ ] Fetch the current integration branch before final verification.

```bash
git fetch origin main
git status --short
git log --oneline HEAD..origin/main
```

- [ ] If `origin/main` advanced, rebase the feature branch and resolve overlaps with the sibling changes while retaining their intended behavior.

```bash
git rebase origin/main
```

- [ ] Rebuild and verify the resulting HEAD.

```bash
npm run typecheck
npm run lint
npm run build
npm run test
npm run docs:coverage
npm run docs:check
npm run verify:package
```

- [ ] Confirm generated artifacts and working-tree cleanliness.

```bash
node scripts/build-skills.mjs --check
node scripts/build-template.mjs --check
git diff --check
git status --short
git rev-parse HEAD
```

- [ ] Record actual verification evidence, implementation authorship, cumulative dispatch counts, and the verified HEAD in the active oneshot state.
- [ ] Confirm no dependency, package version, release workflow, or publication changes entered the diff.
- [ ] Complete T3 council review with the configured available seats. Obtain a captain ruling for red findings or FAIL votes. Resolve every accepted finding and rerun required checks on the resulting HEAD.
- [ ] Open the PR with the complete security and correctness summary, verification evidence, and individual closing references.

```md
Closes #120
Closes #123
Closes #125
Closes #126
Closes #127
Closes #144
Closes #145
Closes #148
Closes #149
Closes #91
Closes #94
Closes #95
Closes #97
Closes #106
```

- [ ] Complete the CI remediation and merge workflow using the approved release-independent process.
- [ ] Confirm the local HEAD, reviewed HEAD, and remote PR HEAD agree before merging.
- [ ] Release only runtime resources owned by this run.
- [ ] Record the merged PR, final checks, remaining deferred findings, and the absence of release or publication activity.