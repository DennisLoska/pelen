# Repeated Provider Fallback Ladder Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a Route Ladder contain the same provider any number of times, as long as each `(provider, model)` pair is unique, across router, AI Settings, RPC, UI, demo and docs, without changing existing behavior.

**Auto-approved:** auto-approve: true

**Architecture:** `NormalizedRouterConfig` gains `routes` (every step) next to `ladder` (unique provider IDs), and selection, status and catalog read `routes`. AI Settings adds per-step status through the optional `ladderRoutes` snapshot field. The editor gives draft steps a local `id`, so rows no longer use the provider as identity. Wire format, stored JSON and default cooldown scope do not change.

**Tech Stack:** TypeScript (NodeNext), SolidJS 1.9, `@kobalte/core`, Tailwind v4, Zod v4, tRPC v11, Vitest, `@solidjs/testing-library`, `vitest-axe`, Playwright.

**Spec:** `docs/specs/2026-12-25-repeated-provider-fallback-ladder-design.md`. **ADR:** `docs/adr/0028-repeated-providers-in-route-ladder.md`.

---

## Glossary terms and seams preserved

- **Ladder / Route Ladder:** ordered steps; each `(provider, model)` pair at most once.
- **Pinned Route, Quota Scope, Cooldown:** default scope stays the Provider ID.
- **Ladder Override / Ladder Store:** `AiLadderStore` and its JSON format do not change.
- **Eligible Model / Disabled Model:** selection gates do not change.
- **Seams:** `Router.ladderSettings`, `Router.modelSettings`, `CooldownStore`, `AiLadderClient`.

## Rules for every task

- Never write the character U+2014 (emdash).
- `src/ui` may import chat code only through `../../chat/index.js`. `scripts/build-ui.mjs` and `tests/boundaries.test.ts` enforce this.
- The tester writes the failing tests uncommitted. The implementer makes them pass and commits tests and code together.

## File map

| File | Responsibility |
| --- | --- |
| `src/ai/config.ts` | Resolve `fallback` entries to `routes`; own `isRouteId` and `routeKey` for `src/ai` |
| `src/ai/router/selection.ts` | Pair uniqueness, first-step pins, sibling steps |
| `src/ai/status.ts`, `src/ai/catalog.ts`, `src/ai/router/router.ts` | Report every step and list its model |
| `src/chat/ladder-routes.ts` (new) | Pair key, uniqueness and write cap for service and RPC |
| `src/chat/server/ai-settings-service.ts` | Per-step snapshot status, write rules, saved models |
| `src/ui/ai/add-ladder-step.tsx` (new) | "Add fallback step" form, internal to `src/ui` |
| `src/ui/ai/fallback-ladder-editor.tsx` | Step identity, labels, per-step status |

---

## Wave 1: contracts and server (Tasks 1-3)

### Task 1: `@pelen/kit/ai` types, config, builder, catalog, selection and status

**Files:**
- Modify: `src/ai/types.ts:96-97,344-372,782-786,869-874`
- Modify: `src/ai/config.ts:3-14,55-57,271-273,482-498,538-540`
- Modify: `src/ai/builder.ts:18,39-42`
- Modify: `src/ai/catalog.ts:5-7,36-39`
- Modify: `src/ai/router/selection.ts:1-89`
- Modify: `src/ai/status.ts:4,49-64,135-137`
- Modify: `src/ai/router/router.ts:607-635`
- Test: `tests/ai/config.test.ts`, `tests/ai/builder.test.ts`, `tests/ai/catalog.test.ts`, `tests/ai/router/selection.test.ts`, `tests/ai/router/hooks.test.ts`, `tests/ai/status.test.ts`, `tests/ai/discovery.test.ts`

**Preserves:** Ladder, Route Ladder, Pinned Route, Quota Scope, `Router.ladderSettings`.

- [ ] **Step 1: Write the failing tests**

`tests/ai/config.test.ts`, inside `describe("normalizeConfig")`:

```ts
it("resolves Provider IDs and Routes into ordered steps and unique Provider IDs", () => {
  const normalized = normalizeConfig({
    providers: [openaiProvider, anthropicProvider],
    fallback: ["openai", "anthropic", { provider: "openai", model: "gpt-6.2-sol" }],
  });
  expect(normalized.routes).toEqual([
    { provider: "openai", model: "gpt-6-luna" },
    { provider: "anthropic", model: "claude-haiku-5-5" },
    { provider: "openai", model: "gpt-6.2-sol" },
  ]);
  expect(normalized.ladder).toEqual(["openai", "anthropic"]);
});

it("uses each Provider's default Model when fallback is omitted", () => {
  expect(normalizeConfig({ providers: [openaiProvider, anthropicProvider] }).routes).toEqual([
    { provider: "openai", model: "gpt-6-luna" },
    { provider: "anthropic", model: "claude-haiku-5-5" },
  ]);
});
```

Append to `invalidConfigs` in the same file:

```ts
["an empty fallback", { providers: [openaiProvider], fallback: [] }],
["a repeated fallback id", { providers: [openaiProvider], fallback: ["openai", "openai"] }],
["a Route that repeats a default step", { providers: [openaiProvider], fallback: ["openai", { provider: "openai", model: "gpt-6-luna" }] }],
["a blank Route model", { providers: [openaiProvider], fallback: [{ provider: "openai", model: "  " }] }],
["a padded Route model", { providers: [openaiProvider], fallback: [{ provider: "openai", model: " gpt-6-luna" }] }],
["an unknown Route provider", { providers: [openaiProvider], fallback: [{ provider: "missing", model: "gpt-6-luna" }] }],
["a Route outside the Allowlist", { providers: [openaiProvider], fallback: [{ provider: "openai", model: "claude-opus-5-5" }] }],
["a null fallback entry", { providers: [openaiProvider], fallback: [null as never] }],
[
  "a Route without a strict OpenCode Go protocol",
  {
    providers: [opencodeGo({ defaultModel: "glm-5.4", strictProtocols: true, protocols: { "glm-5.4": "openai-chat" } })],
    fallback: [{ provider: "opencode-go", model: "unmapped-model" }],
  },
],
```

`tests/ai/builder.test.ts`, inside `describe("createBuilder")`:

```ts
it("copies Route steps passed to fallback", () => {
  const spy = createSpy();
  const step = { provider: "openai", model: "gpt-6.2-sol" };
  const builder = createBuilder(spy.create).use(openaiProvider).fallback("openai", step);
  step.model = "changed-before-build";
  builder.build();
  step.model = "changed-after-build";
  expect(spy.calls[0]?.fallback).toEqual(["openai", { provider: "openai", model: "gpt-6.2-sol" }]);
});
```

`tests/ai/catalog.test.ts`, inside `describe("router.listModels")`:

```ts
it("lists Models that only a deployment Route references", async () => {
  const router = createRouter({
    providers: [providerFor("alpha", fakeTransport(), { models: [{ id: "alpha-a", name: "Alpha A" }] })],
    fallback: ["alpha", { provider: "alpha", model: "alpha-a" }, { provider: "alpha", model: "alpha-step" }],
  });
  const { models } = await router.listModels();
  expect(models.map((model) => model.id)).toEqual(["alpha-default", "alpha-a", "alpha-step"]);
  expect(models.find((model) => model.id === "alpha-a")).toMatchObject({ name: "Alpha A" });
  expect(models.find((model) => model.id === "alpha-step")).toMatchObject({ provider: "alpha", allowed: true });
});
```

`tests/ai/router/selection.test.ts`: add `Route` to the type import and widen the `build` parameter to `fallback?: readonly (ProviderId | Route)[]`. In the `it.each` table, replace the `"a duplicate provider"` row with:

```ts
[
  "a duplicate provider and model pair",
  [
    { provider: "beta", model: "beta-default" },
    { provider: "beta", model: "beta-default" },
  ],
],
```

Append a new block:

```ts
describe("selectRoutes with a repeated provider", () => {
  const ladder: RouteLadder = [
    { provider: "alpha", model: "alpha-1" },
    { provider: "beta", model: "beta-1" },
    { provider: "alpha", model: "alpha-2" },
  ];
  const config = build([provider("alpha"), provider("beta")]);

  it("walks every step in order", () => {
    expect(selectRoutes(config, { ladder })).toEqual({ routes: ladder, pinned: false });
  });

  it("walks repeated deployment steps", () => {
    const deployed = build([provider("alpha"), provider("beta")], ["alpha", "beta", { provider: "alpha", model: "alpha-2" }]);
    expect(selectRoutes(deployed, {}).routes).toEqual([
      { provider: "alpha", model: "alpha-default" },
      { provider: "beta", model: "beta-default" },
      { provider: "alpha", model: "alpha-2" },
    ]);
  });

  it("uses the first step for a provider-only pin with a request ladder", () => {
    expect(selectRoutes(config, { provider: "alpha", ladder }).routes).toEqual([ladder[0]]);
  });

  it("uses the default model for a provider-only pin without a request ladder", () => {
    const deployed = build([provider("alpha")], [{ provider: "alpha", model: "alpha-2" }]);
    expect(selectRoutes(deployed, { provider: "alpha" }).routes).toEqual([{ provider: "alpha", model: "alpha-default" }]);
  });

  it("resolves a bare model from any step and counts its provider once", () => {
    expect(selectRoutes(config, { model: "alpha-2", ladder }).routes).toEqual([ladder[2]]);
    const deployed = build([provider("alpha"), provider("beta")], ["alpha", "beta", { provider: "alpha", model: "alpha-2" }]);
    expect(selectRoutes(deployed, { model: "alpha-2" }).routes).toEqual([{ provider: "alpha", model: "alpha-2" }]);
  });

  it("keeps the pinned provider's other steps when it repeats", () => {
    expect(selectRoutes(config, { provider: "alpha", model: "alpha-2", fallback: true, ladder }).routes)
      .toEqual([ladder[2], ladder[0], ladder[1]]);
    expect(selectRoutes(config, { provider: "alpha", model: "alpha-3", fallback: true, ladder }).routes)
      .toEqual([{ provider: "alpha", model: "alpha-3" }, ...ladder]);
  });
});
```

`tests/ai/router/hooks.test.ts`: add `Route` to the type import and append:

```ts
describe("repeated provider cooldowns", () => {
  function repeatedRouter(quotaScope?: (route: Route) => string) {
    const recorded = recordHooks();
    const router = createRouter({
      providers: [
        custom({
          id: "primary",
          defaultModel: "model-a",
          transport: fakeTransport({ completions: [{ error: new PelenError("rate_limited") }, { text: "model-b-ok" }] }),
          ...(quotaScope !== undefined ? { quotaScope } : {}),
        }),
        providerFor("secondary", fakeTransport({ completions: [{ text: "secondary-ok" }] })),
      ],
      fallback: ["primary", { provider: "primary", model: "model-b" }, "secondary"],
      hooks: recorded.hooks,
    });
    return { router, recorded };
  }

  it("skips the provider's later steps under the default Quota Scope", async () => {
    const { router, recorded } = repeatedRouter();
    expect((await router.complete(REQUEST)).text).toBe("secondary-ok");
    expect(recorded.events).toContainEqual({
      type: "route-skipped",
      route: { provider: "primary", model: "model-b" },
      reason: "cooldown",
    });
  });

  it("tries the provider's next model under a per-model Quota Scope", async () => {
    const { router, recorded } = repeatedRouter(({ provider, model }) => `${provider}/${model}`);
    expect((await router.complete(REQUEST)).text).toBe("model-b-ok");
    expect(recorded.events.some((event) => event.type === "route-skipped")).toBe(false);
  });
});
```

`tests/ai/status.test.ts`, inside `describe("router.status")`:

```ts
it("reports every step, unique providers, and the first step's model", async () => {
  const alpha = fakeTransport({ supportsProbe: true, probes: ["ready"] });
  const router = createRouter({
    providers: [providerFor("alpha", alpha), providerFor("beta", fakeTransport())],
    fallback: ["alpha", "beta", { provider: "alpha", model: "alpha-2" }],
  });

  const deployment = await router.status();
  expect(deployment.ladder).toEqual(["alpha", "beta"]);
  expect(deployment.routes).toEqual([
    { provider: "alpha", model: "alpha-default" },
    { provider: "beta", model: "beta-default" },
    { provider: "alpha", model: "alpha-2" },
  ]);

  const ladder = [
    { provider: "beta", model: "beta-1" },
    { provider: "alpha", model: "alpha-2" },
    { provider: "beta", model: "beta-2" },
  ];
  const edited = await router.status({ ladder, probe: true });
  expect(edited.ladder).toEqual(["beta", "alpha"]);
  expect(edited.routes).toEqual(ladder);
  expect(edited.providers.map((entry) => [entry.provider, entry.defaultModel])).toEqual([
    ["beta", "beta-1"],
    ["alpha", "alpha-2"],
  ]);
  expect(alpha.probeRequests).toHaveLength(1);
});
```

`tests/ai/discovery.test.ts`, inside `describe("router.ladderSettings surface")`:

```ts
it("adds explicit deployment steps that live discovery missed", async () => {
  const router = buildRouter(
    [custom({
      id: "alpha",
      defaultModel: "alpha-1",
      models: [{ id: "alpha-pinned", name: "Alpha Pinned" }],
      transport: fakeTransport({ listings: [[{ id: "alpha-live" }]] }),
    })],
    { fallback: ["alpha", { provider: "alpha", model: "alpha-pinned" }] },
  );
  const { models } = await settingsOf(router).listProviderModels("alpha");
  expect(models.map((model) => [model.id, model.source])).toEqual([
    ["alpha-live", "live"],
    ["alpha-pinned", "catalog"],
  ]);
  expect(models[1]).toMatchObject({ name: "Alpha Pinned", provider: "alpha", allowed: true });
});
```

- [ ] **Step 2: Verify red**

Run: `npx vitest run --project node tests/ai/config.test.ts tests/ai/builder.test.ts tests/ai/catalog.test.ts tests/ai/router/selection.test.ts tests/ai/router/hooks.test.ts tests/ai/status.test.ts tests/ai/discovery.test.ts`

Expected: FAIL. `normalized.routes` is undefined, Route entries throw `configuration`, and repeated request ladders throw `invalid_request`.

- [ ] **Step 3: Implement types, config and builder**

`src/ai/types.ts`:

```ts
/** Ordered sequence of Routes for automatic routing. A Provider may repeat with different Models; each Provider and Model pair appears once. */
export type RouteLadder = readonly Route[];
```

- `ProviderStatus.defaultModel`: `/** Model of the Provider's first step when {@link StatusOptions.ladder} is set, otherwise its configured default Model. */`
- `RouterStatus`:

```ts
  /** Unique Provider IDs in order of first appearance on the Ladder. */
  ladder?: readonly ProviderId[];
  /** Every Ladder step in order. Absent when a custom Router does not report it. */
  routes?: readonly Route[];
```

- `RouterConfig.fallback`:

```ts
  /**
   * Ladder steps for automatic selection, in Fallback order. A Provider ID uses that Provider's
   * `defaultModel`; a {@link Route} names its Model. Each Provider must be registered, and each
   * Provider and Model pair may appear once.
   * @default undefined, which walks `providers` in registration order.
   */
  fallback?: readonly (ProviderId | Route)[];
```

- `RouterBuilder.fallback`:

```ts
  /**
   * Sets the Ladder order, replacing any earlier call.
   * @param steps - Provider IDs or explicit Routes in Fallback order.
   * @returns The builder.
   */
  fallback(...steps: (ProviderId | Route)[]): RouterBuilder;
```

`src/ai/config.ts`: import `resolveOpenCodeProtocol` from `./providers/opencode-go.js` and add `Route` and `RouteLadder` to the type import. Add `readonly routes: RouteLadder;` to `NormalizedRouterConfig` above `ladder`, then:

```ts
export function isRouteId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

export function routeKey({ provider, model }: Route): string {
  return `${provider}\0${model}`;
}

function resolveStep(
  step: ProviderId | Route,
  providers: ReadonlyMap<ProviderId, NormalizedProviderConfig>,
): Route {
  if (typeof step === "string") {
    const provider = providers.get(step);
    if (provider === undefined) throw new PelenError("configuration");
    return { provider: step, model: provider.defaultModel };
  }
  if (!step || typeof step !== "object" || !isRouteId(step.provider) || !isRouteId(step.model)) {
    throw new PelenError("configuration");
  }
  const provider = providers.get(step.provider);
  if (provider === undefined || !matchesModel(step.model, provider.allow)) throw new PelenError("configuration");
  if (provider.kind === "opencode-go") resolveOpenCodeProtocol(provider, step.model);
  return { provider: step.provider, model: step.model };
}
```

In `snapshotConfig`:

```ts
snapshot.fallback = config.fallback.map((step) => (typeof step === "string" ? step : step && typeof step === "object" ? { ...step } : step));
```

Replace the ladder block at lines 482-498, then add `routes` next to `ladder` in `normalized`:

```ts
const steps = snapshot.fallback ?? normalizedProviders.map((provider) => provider.id);
if (steps.length === 0) throw new PelenError("configuration");
const providersById = new Map(normalizedProviders.map((provider) => [provider.id, provider]));
const routes = steps.map((step) => resolveStep(step, providersById));
if (new Set(routes.map(routeKey)).size !== routes.length) throw new PelenError("configuration");
const ladder = [...new Set(routes.map((route) => route.provider))];
```

`src/ai/builder.ts`: declare `let fallbackOrder: RouterConfig["fallback"];`, import `Route`, and use:

```ts
fallback(...steps: (ProviderId | Route)[]): RouterBuilder {
  fallbackOrder = snapshotConfig({ providers: [], fallback: steps }).fallback;
  return builder;
},
```

- [ ] **Step 4: Implement catalog, selection, status and router**

`src/ai/catalog.ts`: add a third parameter `routes: RouteLadder = []`, import `RouteLadder`, and insert after the `provider.config.models` loop:

```ts
for (const route of routes) {
  if (route.provider === provider.id && !entries.has(route.model)) entries.set(route.model, { id: route.model });
}
```

`src/ai/router/selection.ts`: import `isRouteId`, `matchesModel` and `routeKey` from `../config.js` and delete the local `isRouteId`. In `validateLadder`, replace the seen check:

```ts
const key = routeKey(route);
if (seen.has(key)) {
  throw new PelenError("invalid_request", { hint: "Each Provider and Model pair may appear only once in the Route Ladder." });
}
seen.add(key);
```

Replace `selectRoutes`:

```ts
export function selectRoutes(config: NormalizedRouterConfig, request: RequestOptions): RouteSelection {
  const override = request.ladder;
  if (override !== undefined) validateLadder(config, override);
  const providers = new Map(config.providers.map(provider => [provider.id, provider]));
  // Capture the validated rows before any asynchronous work can change the caller's Ladder.
  const steps = (override ?? config.routes).map(({ provider, model }) => ({ provider, model }));
  let route: Route;
  if (request.provider !== undefined) {
    const provider = providers.get(request.provider);
    if (!provider) throw new PelenError("route_unresolved");
    const prefix = provider.id + "/";
    const selected = override === undefined ? undefined : steps.find(step => step.provider === provider.id)?.model;
    const model = request.model ?? selected ?? provider.defaultModel;
    route = { provider: provider.id, model: request.model?.startsWith(prefix) ? model.slice(prefix.length) : model };
  } else if (request.model !== undefined) {
    const model = request.model;
    const prefixed = config.providers.filter(provider => model.startsWith(provider.id + "/"));
    const owners = prefixed.length > 0 ? prefixed : config.ladder.map(id => providers.get(id)!).filter(provider =>
      steps.some(step => step.provider === provider.id && step.model === model) ||
      provider.defaultModel === model || provider.models?.some(entry => entry.id === model) ||
      (provider.allow !== undefined && matchesModel(model, provider.allow)));
    if (owners.length !== 1) throw new PelenError("route_unresolved");
    const owner = owners[0]!;
    route = { provider: owner.id, model: prefixed.length ? model.slice(owner.id.length + 1) : model };
  } else if (request.fallback === false) {
    return { routes: [steps[0]!], pinned: true };
  } else {
    return { routes: steps, pinned: false };
  }
  if (!route.model) throw new PelenError("route_unresolved");
  if (!matchesModel(route.model, providers.get(route.provider)!.allow)) throw new ModelNotAllowedError(route);
  if (request.fallback !== true) return { pinned: true, routes: [route] };
  // A single step is replaced by the pin. Repeated steps lose only the exact pinned pair.
  const siblings = steps.filter(step => step.provider === route.provider).length;
  const rest = steps.filter(step =>
    step.provider !== route.provider || (siblings > 1 && step.model !== route.model));
  return { pinned: false, routes: [route, ...rest] };
}
```

`src/ai/status.ts`: import `RouteLadder`, rename the fourth parameter to `routes?: RouteLadder`, and replace lines 57-64:

```ts
const steps = options.ladder ?? routes;
const ladderOrder = steps === undefined ? undefined : [...new Set(steps.map(step => step.provider))];
const selectedModels = new Map<ProviderId, string>();
for (const { provider, model } of options.ladder ?? []) {
  if (!selectedModels.has(provider)) selectedModels.set(provider, model);
}
const orderedProviders = options.ladder === undefined
  ? providers
  : [...new Set([
      ...selectedModels.keys(),
      ...(routes ?? []).map(route => route.provider),
      ...providersById.keys(),
    ])].map(id => providersById.get(id)!);
```

Change `selectedModels?.get(provider.id)` to `selectedModels.get(provider.id)`, and build the status with:

```ts
const status: RouterStatus = {
  providers: statuses,
  ...(ladderOrder !== undefined ? { ladder: ladderOrder } : {}),
  ...(steps !== undefined ? { routes: steps.map(({ provider, model }) => ({ provider, model })) } : {}),
};
```

`src/ai/router/router.ts`: pass `config.routes` as the third `buildCatalog` argument and the fourth `buildStatus` argument. Replace `ladderSettings.listProviderModels`:

```ts
async listProviderModels(provider, options) {
  if (!config.ladder.includes(provider)) throw new PelenError("invalid_request");
  const result = await listProviderModels(provider, options);
  const { defaultModel, models: declared = [] } = runtimes.get(provider)!.config;
  const known = new Set([defaultModel, ...result.models.map(entry => entry.id)]);
  const missing = config.routes.filter(route => route.provider === provider && !known.has(route.model));
  if (missing.length === 0) return result;
  return {
    ...result,
    models: [
      ...result.models,
      ...missing.map(({ model }) => ({
        ...declared.find(entry => entry.id === model),
        id: model,
        provider,
        allowed: true,
        source: "catalog" as const,
      })),
    ],
  };
},
```

- [ ] **Step 5: Verify green**

Run the Step 2 command, then `npx vitest run --project node tests/ai tests/boundaries.test.ts` and `npm run typecheck`.

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/ai tests/ai
git commit -m "feat(ai): allow repeated providers with unique models on the ladder"
```

### Task 2: Shared ladder rules, protocol type and `createAiSettingsService`

**Files:**
- Create: `src/chat/ladder-routes.ts`
- Modify: `src/chat/protocol.ts:484-486,622-637`
- Modify: `src/chat/server/ai-settings-service.ts:17-34,391-401,445-467,553-615,903-917`
- Test: `tests/chat/server/ai-settings-ladder.test.ts`, `tests/chat/server/ai-settings.test.ts:60-73`

**Preserves:** AI Settings Snapshot, Ladder Override, Ladder Store, Eligible Model.

- [ ] **Step 1: Write the failing tests**

In `tests/chat/server/ai-settings.test.ts`, add `ladderRoutes` to the exact snapshot assertion after `ladder`:

```ts
ladderRoutes: [
  { provider: "openai", model: "gpt-x", state: "ready" },
  { provider: "anthropic", model: "claude-x", state: "cooldown", cooldownUntil: "2025-01-02T03:04:05.000Z" },
  { provider: "local", model: "local-x", state: "unconfigured" },
],
```

In `tests/chat/server/ai-settings-ladder.test.ts`, import `hasUniqueRoutes`, `isWithinLadderLimit`, `MAX_LADDER_ROUTES`, `maxLadderRouteCount` from `../../../src/chat/ladder-routes.js`, `parseLadderWrite` from `../../../src/chat/server/ai-settings-service.js`, and `inspectableCooldownStore`, `TEST_EPOCH_MS`, `testClock` from `../../../src/testing/index.js`, and append the repeated-provider tests covering:
- Per-step `ladderRoutes` with one step cooling and provider staying `ready`
- All steps cooling reporting soonest expiry on provider status
- Saving and routing a repeated ladder, and rejecting a repeated pair (HTTP 400 `invalid_request`)
- Listing every saved model and missed deployment step
- Custom `Router` without `status.routes` falling back to provider defaults
- `hasUniqueRoutes`, `MAX_LADDER_ROUTES`, `maxLadderRouteCount`, `isWithinLadderLimit`, and `parseLadderWrite` cap boundaries (64 repeated vs 65 repeated vs 65 unique providers).

- [ ] **Step 2: Verify red**

Run: `npx vitest run --project node tests/chat/server/ai-settings-ladder.test.ts tests/chat/server/ai-settings.test.ts`

Expected: FAIL.

- [ ] **Step 3: Implement shared rules and the protocol type**

Create `src/chat/ladder-routes.ts` (not exported from `src/chat/index.ts`):

```ts
import type { AiModelOverride } from "./protocol.js";

/** Steps a Ladder write may contain, unless it names more unique providers. */
export const MAX_LADDER_ROUTES = 64;

/** Identity of one Ladder step. */
export function routeKey({ provider, model }: AiModelOverride): string {
  return `${provider}\0${model}`;
}

/** Whether every provider and model pair appears once. */
export function hasUniqueRoutes(routes: readonly AiModelOverride[]): boolean {
  return new Set(routes.map(routeKey)).size === routes.length;
}

/** Largest accepted write. Ladders with one step per provider were never capped. */
export function maxLadderRouteCount(providerCount: number): number {
  return Math.max(MAX_LADDER_ROUTES, providerCount);
}

/** Whether a Ladder write stays within the step cap. */
export function isWithinLadderLimit(routes: readonly AiModelOverride[]): boolean {
  return routes.length <= maxLadderRouteCount(new Set(routes.map((route) => route.provider)).size);
}
```

In `src/chat/protocol.ts`, add `AiLadderRouteStatus` after `AiProviderStatus` and optional `ladderRoutes?: AiLadderRouteStatus[]` to `AiSettingsSnapshot`.

- [ ] **Step 4: Implement the service**

In `src/chat/server/ai-settings-service.ts`:
- `providerOrder` deduplicates `status.ladder`.
- `deploymentRoutes(status)` returns `status.routes` when present, else `ladder` + `defaultModel`.
- `parseLadderWrite` uses `hasUniqueRoutes` and `isWithinLadderLimit`.
- `assembleAiSettingsSnapshot` computes unique `ladder`, `stepsValidated = saved !== null || status.routes !== undefined`, `providerCooldowns` picking the soonest-ready step's cooldowns, `ladderRoutes` per step, and passes `stepsValidated` into the `effective` loop.
- `service.ladder.models` keeps all saved models for that provider (without calling `router.status()`).

- [ ] **Step 5: Verify green**

Run: `npx vitest run --project node tests/chat tests/server tests/boundaries.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/chat tests/chat tests/server
git commit -m "feat(chat): report and save every step of a repeated-provider ladder"
```

### Task 3: `@pelen/kit/rpc` schemas and exports

**Files:**
- Modify: `src/rpc/schemas.ts:1-39,446-455,483-497,556,588-605`
- Modify: `src/rpc/index.ts:12-14`
- Test: `tests/rpc/ai-ladder.test.ts`, `tests/public-api.test.ts:396-430`

**Preserves:** AI Settings Client, strict write payloads, HTTP and tRPC parity.

- [ ] **Step 1: Write the failing tests**

Update `tests/rpc/ai-ladder.test.ts` (duplicate-pair test cases, fake `validateLadder` pair check, schema/service parity test, `ladderRoutes` snapshot parsing test, repeated-provider roundtrip test) and `tests/public-api.test.ts` (`AiLadderRouteStatusSchema`, `RouterStatus.routes`, `AiLadderRouteStatus`).

- [ ] **Step 2: Verify red**

Run: `npm run build && npx vitest run --project node tests/rpc/ai-ladder.test.ts tests/public-api.test.ts`

Expected: FAIL.

- [ ] **Step 3: Implement**

In `src/rpc/schemas.ts`:
- Replace `hasUniqueProviders` with `hasUniqueRoutes` and `isWithinLadderLimit` imported from `../chat/ladder-routes.js`.
- Add `AiLadderRouteStatusSchema` and export it from `src/rpc/index.ts`.
- Add optional `ladderRoutes: z.array(AiLadderRouteStatusSchema).optional()` to `AiSettingsSnapshotSchema`.

- [ ] **Step 4: Verify green**

Run: `npm run build && npx vitest run --project node tests/rpc tests/public-api.test.ts tests/boundaries.test.ts && npm run typecheck && npm run docs:coverage`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/rpc tests/rpc/ai-ladder.test.ts tests/public-api.test.ts
git commit -m "feat(rpc): accept repeated providers and expose ladder step status"
```

### Wave 1 boundary: T2 merged task review of Tasks 1-3

- [ ] Dispatch `task-reviewer` (`antigravity/gemini-4-neon`, `thought_level=medium`) with `merged-reviewer-prompt.md` over Tasks 1-3 diff.

---

## Wave 2: UI, demo and docs (Tasks 4-6)

### Task 4: `FallbackLadderEditor`, `AiSettingsPanel` and `validate-snapshot`

**Files:**
- Create: `src/ui/ai/add-ladder-step.tsx`
- Modify: `src/ui/ai/fallback-ladder-editor.tsx`
- Modify: `src/ui/ai/ai-settings-panel.tsx:395-400,451-460`
- Modify: `src/ui/ai/validate-snapshot.ts:1-15,99-107,186-203,263-264`
- Modify: `src/ui/ai/merge-models.ts:14-16`
- Test: `tests/ui/fallback-ladder-editor.test.tsx`, `tests/ui/ai-settings.test.tsx`

**Preserves:** Fallback Ladder Editor, existing labels for providers that appear once, semantic tokens, `AiLadderClient`.

- [ ] **Step 1: Write the failing tests**

Update `tests/ui/ai-settings.test.tsx` (duplicate-pair invalid fixtures + `isAiSettingsSnapshot` with repeated providers and `ladderRoutes`, summary line formatting, passing `ladderRoutes` to editor) and `tests/ui/fallback-ladder-editor.test.tsx` (per-step status & unique labels, cooldown hint visibility, move/remove/save plain routes, unused model filtering & row stability, add-step form flow, exhausted provider message, discovery failure refresh, 64-step limit parity with server, read-only hiding).

- [ ] **Step 2: Verify red**

Run: `npx vitest run --project ui tests/ui/fallback-ladder-editor.test.tsx tests/ui/ai-settings.test.tsx`

Expected: FAIL.

- [ ] **Step 3: Implement validation, `AddLadderStep`, `FallbackLadderEditor`, and `AiSettingsPanel`**

- `src/ui/ai/merge-models.ts`: export `MAX_LADDER_ROUTES = 64`.
- `src/ui/ai/validate-snapshot.ts`: update `isRouteList` to use `routeKey`, add `isLadderRouteStatus`, validate optional `ladderRoutes`.
- Create `src/ui/ai/add-ladder-step.tsx` (internal, not exported from `src/ui/index.ts`): responsive inline form with Provider Select, Model Select, Add step, Cancel, loading/error/exhausted states, Refresh models button, focus management.
- `src/ui/ai/fallback-ladder-editor.tsx`: local `DraftStep` (`id` never saved), `routes?: readonly AiLadderRouteStatus[]` prop, `<For each={stepIds()}>`, per-step status and advisory notes, model deduplication across sibling steps, unique labels when repeated, cooldown hint when repeated, "Add fallback step" button + `<AddLadderStep />` + 64-step cap note, keeping "Add back to ladder".
- `src/ui/ai/ai-settings-panel.tsx`: pass `routes={snap().ladderRoutes}` to `<FallbackLadderEditor />` and render `ladderSummary(snap())` (provider-only when unique, `provider/model` when any provider repeats).

- [ ] **Step 4: Verify green**

Run: `npx vitest run --project ui tests/ui/fallback-ladder-editor.test.tsx tests/ui/ai-settings.test.tsx tests/ui/ai-settings-models.test.tsx tests/ui/model-manager.test.tsx && npm run typecheck && npm run lint && npx vitest run --project node tests/boundaries.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui tests/ui
git commit -m "feat(ui): edit repeated providers in the fallback ladder"
```

### Task 5: Testing Kit conformance, demo quota scope, integration and E2E

**Files:**
- Modify: `demo/server/ai/router.ts:3-12,57-79`
- Test: `tests/runtimes/conformance.ts`, `tests/integration/demo-stores.test.ts`, `tests/e2e/settings.e2e.ts`

**Preserves:** Scripted Provider, Quota Scope, Ladder Store, Demo Surface `settings`. Zero test files in `demo/`.

- [ ] **Step 1: Write the tests**

- Add repeated-provider shared-queue conformance case to `tests/runtimes/conformance.ts`.
- Add SQLite repeated-ladder save/reopen/legacy-load and per-model cooldown tests (`pelenloth-local`, `opencode-go`) to `tests/integration/demo-stores.test.ts`.
- Add repeated-provider E2E journey (add `pelenloth-fast-v1`, reorder, save, reload, restart, remove, reset, axe checks) to `tests/e2e/settings.e2e.ts`.

- [ ] **Step 2: Verify red**

Run: `npm run build && npx vitest run --project integration tests/integration/demo-stores.test.ts`

Expected: per-model cooldown tests FAIL.

- [ ] **Step 3: Implement demo `quotaScope`**

In `demo/server/ai/router.ts`, define `const perModelQuota = ({ provider, model }: Route) => `${provider}/${model}`;` and attach it to `go` and `local`.

- [ ] **Step 4: Verify green**

Run: `npx vitest run --project integration && npx vitest run --project node tests/testing/conformance.test.ts && npm run test:runtimes`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add demo/server/ai/router.ts tests/runtimes/conformance.ts tests/integration/demo-stores.test.ts tests/e2e/settings.e2e.ts
git commit -m "feat(demo): use per-model quota scopes and cover repeated ladders"
```

### Task 6: Docs, skills, glossary and generated skill data

**Files:**
- Modify: `site/content/ai.md`, `site/content/chat.md`, `site/content/rpc.md`, `site/content/components.json`
- Modify: `skills/pelen-ai/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `skills/pelen-testing/SKILL.md`
- Modify: `GLOSSARY.md`
- Regenerate: `src/skills/data.ts`
- Test: `tests/skills/skills.test.ts`, `tests/site`, `npm run docs:check`

**Preserves:** Known Model IDs (`glm-5.4`, `deepseek-v4.1-flash`, `claude-sonnet-5-5`, `gpt-6.2-sol`, `gpt-6-luna`), skill size < 12,000 bytes.

- [ ] **Step 1: Update site content, skills, and glossary; run `npm run skills:write`**
- [ ] **Step 2: Verify green**

Run:
```bash
wc -c skills/pelen-ai/SKILL.md skills/pelen-chat/SKILL.md skills/pelen-ui/SKILL.md skills/pelen-testing/SKILL.md
npm run skills:write
npm run build && npm run docs:check && npm run docs:coverage
npx vitest run --project node tests/site tests/skills
npm run site:build && npm run guard:bundle -- --bundle site/dist
```

- [ ] **Step 3: Commit**

```bash
git add site/content skills GLOSSARY.md src/skills/data.ts
git commit -m "docs: document repeated providers on the fallback ladder"
```

### Wave 2 boundary: T2 merged task review of Tasks 4-6

- [ ] Dispatch `task-reviewer` (`antigravity/gemini-4-neon`, `thought_level=medium`) with `merged-reviewer-prompt.md` over Tasks 4-6 diff.
