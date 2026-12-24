# Dynamic Provider Models & Disabled Models Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show live, policy-allowed models from every registered provider across AI Settings, let users save any of them as a Model Override or Ladder route, and persist per-principal Disabled Models that are enforced on selection writes.

**Architecture:** The Router gains `modelSettings` (policy check plus discovery), which shares one discovery cache with `ladderSettings`. A `models` surface sits beside `ladder` on the service, HTTP, tRPC and client layers. `snapshot.modelSettings` is the capability signal: without it, the UI behaves as it does today and sends no extra requests. `createAiSettings` owns one shared discovery cache and an optimistic toggle queue used by `<ModelPicker>`, `<FallbackLadderEditor>` and `<ModelManager>`. Disabled Models gate selection writes only (ADR 0026); the Router never filters at request time, and the Allowlist stays the hard boundary.

**Tech Stack:** TypeScript, SolidJS 1.9, @kobalte/core, Tailwind v4, Zod v4, tRPC v11, Vitest, Playwright, Node/SQLite (demo only)

**Spec:** `docs/specs/2026-12-23-dynamic-provider-models-design.md` · **ADR:** `docs/adr/0026-disabled-models-selection-gate.md`

## Global rules

- Run `npm run verify:plan` before Task 1.
- Never commit keys, `.env`, databases or `auth.json`. Never forward raw provider errors, credentials or upstream URLs.
- V7 (live provider, release, deploy) is not authorized.
- `demo/` contains zero test files.
- Every new public export and member needs TSDoc per `docs/tsdoc-style.md`. Optional non-callable members of `*Options` types need `@default`.
- Use GLOSSARY terms exactly: Disabled Model, Disabled Model Store, Model Manager, Eligible Model, Model Override, Ladder Override, Route Ladder, Allowlist, Quick Picks, AI Settings Snapshot/Service/Client, Endpoint Helpers.
- The `integration` project resolves `@pelen/kit*` to `dist/`, so run `npm run build` first.

## File Structure

| File | Action | Responsibility |
| --- | --- | --- |
| `src/ai/types.ts` | Modify | `RouterModelSettings`, `Router.modelSettings` |
| `src/ai/discovery.ts` | Modify | Discovery for all registered providers; `allowsRoute` policy check |
| `src/ai/router/router.ts` | Modify | Expose `modelSettings`; restrict `ladderSettings` discovery to the Ladder |
| `src/testing/trace.ts` | Modify | Forward both settings objects through `traceRouter` |
| `src/chat/protocol.ts` | Modify | Model settings types and client contract |
| `src/chat/endpoints.ts` | Modify | `aiSettingsModelsEndpoint` |
| `src/chat/server/disabled-model-store.ts` | Create | Disabled Model Store seam and memory store |
| `src/chat/server/ai-settings-service.ts` | Modify | `models` service, selection validation, snapshot slice |
| `src/chat/server/ai-settings.ts` | Modify | Models handler, error messages, signal forwarding |
| `src/chat/server/index.ts` | Modify | Public exports |
| `src/server/features/settings.ts` | Modify | `models` option and route mount |
| `src/rpc/schemas.ts`, `types.ts`, `client.ts`, `index.ts` | Modify | Schemas, structural client type, adapter, exports |
| `src/rpc/server/routers/ai-settings.ts` | Modify | `models` sub-router |
| `src/ui/ai/discovery-labels.ts` | Create | Shared source labels and issue messages |
| `src/ui/ai/merge-models.ts` | Create | Pure merge, ordering and optimistic-toggle helpers |
| `src/ui/ai/create-models-controller.ts` | Create | Discovery cache and sequential toggle queue |
| `src/ui/ai/validate-snapshot.ts` | Modify | Validate `modelSettings` |
| `src/ui/ai/create-ai-settings.ts` | Modify | Transport, `controller.models`, reconciliation |
| `src/ui/ai/model-manager.tsx` | Create | `<ModelManager>` |
| `src/ui/ai/model-picker.tsx` | Modify | Source badges, discovery status, clearing vanished selections |
| `src/ui/ai/fallback-ladder-editor.tsx` | Modify | Shared cache, disabled filtering, Add back |
| `src/ui/ai/ai-settings-panel.tsx` | Modify | Wiring and controlled mode |
| `src/ui/index.ts` | Modify | Public exports |
| `demo/server/db/database.ts`, `db/pelen-stores.ts`, `app.ts`, `ai/local-provider.ts` | Modify | Table, store, wiring, live-only model |
| `site/content/*`, `skills/*/SKILL.md` | Modify | Docs and public skills |
| `tests/**` | Create/Modify | Listed per task |

---

## Task 1: Router-wide model settings (implementer)

**Files:**
- Modify: `src/ai/types.ts`, `src/ai/discovery.ts`, `src/ai/router/router.ts`, `src/testing/trace.ts`
- Test: `tests/ai/discovery.test.ts`, `tests/testing/trace.test.ts`

`src/ai/index.ts` already has `export type * from "./types.js"`, so it needs no edit.

**Seams preserved:** Allowlist, Route Ladder, credential-scoped cache, and per-caller lookups for credential-less custom providers (`tests/ai/discovery.test.ts:1213`).

- [ ] **Step 1: Write the failing tests**

Append to `tests/ai/discovery.test.ts`:

```ts
describe("router.modelSettings", () => {
  const modelSettingsOf = (router: Router) => {
    if (router.modelSettings === undefined) throw new Error("router.modelSettings is not implemented");
    return router.modelSettings;
  };

  it("discovers models for a registered provider that is not on the Ladder", async () => {
    const router = buildRouter(
      [
        custom({ id: "alpha", defaultModel: "alpha-1", transport: fakeTransport() }),
        custom({
          id: "beta",
          defaultModel: "beta-1",
          transport: fakeTransport({ listings: [[{ id: "beta-1" }, { id: "beta-live" }]] }),
        }),
      ],
      { fallback: ["alpha"] },
    );

    const result = await modelSettingsOf(router).listProviderModels("beta");
    expect(result.models.map((model) => [model.id, model.source])).toEqual([
      ["beta-1", "live"],
      ["beta-live", "live"],
    ]);
    await expect(settingsOf(router).listProviderModels("beta")).rejects.toMatchObject({ code: "invalid_request" });
    await expect(modelSettingsOf(router).listProviderModels("ghost")).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("shares one cached upstream request with ladderSettings", async () => {
    const recording = createRecordingFetch([openaiPage(["gpt-6-luna", "gpt-6.2-sol"])]);
    const router = buildRouter([
      openai({ apiKey: "sk-shared", defaultModel: "gpt-6-luna", fetch: recording.fetch }),
    ]);

    const first = await modelSettingsOf(router).listProviderModels("openai");
    const second = await settingsOf(router).listProviderModels("openai");
    expect(second).toEqual(first);
    expect(recording.requests).toHaveLength(1);
  });

  it("checks registration, the Allowlist and OpenCode protocols without I/O", () => {
    const recording = createRecordingFetch([]);
    const settings = modelSettingsOf(buildRouter([
      openai({ apiKey: "sk-allows", defaultModel: "gpt-6-luna", allow: ["gpt-6*"], fetch: recording.fetch }),
      opencodeGo({ apiKey: "go-allows", defaultModel: "glm-5.4", fetch: recording.fetch }),
    ]));

    expect(settings.allows({ provider: "openai", model: "gpt-6.2-sol" })).toBe(true);
    expect(settings.allows({ provider: "openai", model: "o-blocked" })).toBe(false);
    expect(settings.allows({ provider: "opencode-go", model: "glm-5.4" })).toBe(true);
    expect(settings.allows({ provider: "ghost", model: "gpt-6-luna" })).toBe(false);
    expect(recording.requests).toHaveLength(0);
  });

  it("returns false when an Allowlist matcher throws", () => {
    const settings = modelSettingsOf(buildRouter([
      custom({
        id: "alpha",
        defaultModel: "alpha-1",
        allow: [(model) => {
          if (model !== "alpha-1") throw new Error("matcher failed");
          return true;
        }],
        transport: fakeTransport(),
      }),
    ]));
    expect(settings.allows({ provider: "alpha", model: "alpha-1" })).toBe(true);
    expect(settings.allows({ provider: "alpha", model: "alpha-2" })).toBe(false);
  });
});
```

Append to `tests/testing/trace.test.ts`:

```ts
describe("traceRouter settings", () => {
  it("forwards ladderSettings and modelSettings", () => {
    const clock = testClock();
    const recorder = attemptRecorder({ now: clock.now });
    const base = createRouter({ providers: [scriptedProvider("primary", [])], clock, hooks: recorder.hooks });
    const traced = traceRouter(base, recorder);
    expect(base.modelSettings).toBeDefined();
    expect(traced.modelSettings).toBe(base.modelSettings);
    expect(traced.ladderSettings).toBe(base.ladderSettings);
  });

  it("omits both when the wrapped Router has neither", () => {
    const clock = testClock();
    const recorder = attemptRecorder({ now: clock.now });
    const base = createRouter({ providers: [scriptedProvider("primary", [])], clock, hooks: recorder.hooks });
    const traced = traceRouter({ ...base, ladderSettings: undefined, modelSettings: undefined }, recorder);
    expect(traced).not.toHaveProperty("ladderSettings");
    expect(traced).not.toHaveProperty("modelSettings");
  });
});
```

- [ ] **Step 2: Run red**

```bash
npx vitest run --project node tests/ai/discovery.test.ts tests/testing/trace.test.ts
```

Expected: the new cases fail with `router.modelSettings is not implemented` or undefined settings.

- [ ] **Step 3: Implement**

`src/ai/types.ts`: change the summary of `ProviderModelDiscoveryOptions` to "Options for provider model discovery through {@link RouterModelSettings} or {@link RouterLadderSettings}." and of `ProviderModelDiscovery` to "Eligible Models and discovery issues for a registered Provider." After `RouterLadderSettings` add:

```ts
/** Router operations used to select Models from any registered Provider. */
export interface RouterModelSettings {
  /**
   * Checks a Route against deployment policy without performing I/O.
   * @param route - Route to check.
   * @returns Whether the Provider is registered and its Allowlist and protocol rules accept the Model.
   */
  allows(route: Route): boolean;
  /**
   * Discovers Eligible Models for any registered Provider.
   * @param provider - Provider whose Models to list.
   * @param options - Refresh and cancellation options.
   * @returns Resolves to the Models and any discovery issues.
   * @throws {@link PelenError} with code `"invalid_request"` when the Provider is not registered.
   */
  listProviderModels(
    provider: ProviderId,
    options?: ProviderModelDiscoveryOptions,
  ): Promise<ProviderModelDiscovery>;
}
```

In `Router`, after `ladderSettings`:

```ts
  /** Policy checks and Eligible Model discovery for every registered Provider, when implemented by the Router. */
  readonly modelSettings?: RouterModelSettings;
```

`src/ai/discovery.ts`: import `Route` and `RouterModelSettings` in place of `RouterLadderSettings`, then replace `createModelDiscovery`:

```ts
/** Checks registration, the Allowlist and OpenCode protocol rules. Never performs I/O. */
export function allowsRoute(
  providers: ReadonlyMap<ProviderId, RuntimeProvider>,
  route: Route,
): boolean {
  const provider = providers.get(route.provider);
  if (provider === undefined) return false;
  try {
    if (!matchesModel(route.model, provider.config.allow)) return false;
    if (provider.config.kind === "opencode-go") resolveOpenCodeProtocol(provider.config, route.model);
    return true;
  } catch {
    return false;
  }
}

export function createModelDiscovery(
  providers: ReadonlyMap<ProviderId, RuntimeProvider>,
  clock: Clock,
): RouterModelSettings["listProviderModels"] {
  const lookups = new Map(
    [...providers].map(([id, provider]) => [id, providerDiscovery(provider, clock)] as const),
  );
  return async (provider, options) => {
    const lookup = lookups.get(provider);
    if (lookup === undefined) throw new PelenError("invalid_request");
    return lookup(options);
  };
}
```

`src/ai/router/router.ts`: import `allowsRoute` with `createModelDiscovery`, call `createModelDiscovery(runtimes, config.clock)`, and replace the `ladderSettings` member. It stays `async` so an off-Ladder provider rejects instead of throwing synchronously:

```ts
    ladderSettings: {
      validateLadder(ladder) { validateLadder(config, ladder); },
      async listProviderModels(provider, options) {
        if (!config.ladder.includes(provider)) throw new PelenError("invalid_request");
        return listProviderModels(provider, options);
      },
    },
    modelSettings: {
      allows: (route) => allowsRoute(runtimes, route),
      listProviderModels,
    },
```

`src/testing/trace.ts`, in the returned object after `usage`:

```ts
    ...(router.ladderSettings !== undefined ? { ladderSettings: router.ladderSettings } : {}),
    ...(router.modelSettings !== undefined ? { modelSettings: router.modelSettings } : {}),
```

- [ ] **Step 4: Run green**

```bash
npx vitest run --project node tests/ai tests/testing tests/boundaries.test.ts
npm run typecheck
```

- [ ] **Step 5: Commit**

```bash
git add src/ai/types.ts src/ai/discovery.ts src/ai/router/router.ts src/testing/trace.ts tests/ai/discovery.test.ts tests/testing/trace.test.ts
git commit -m "feat(ai): add router-wide model settings and discovery"
```

---

## Task 2: Chat protocol types and endpoint (implementer)

**Files:**
- Modify: `src/chat/protocol.ts`, `src/chat/endpoints.ts`
- Test: `tests/chat/endpoints.test.ts`

`src/chat/index.ts` re-exports both modules with `export *`, so it needs no edit.

**Seams preserved:** `src/chat` stays isomorphic (no external, `ai` or Node imports). `chatEndpoints` still returns exactly four keys.

- [ ] **Step 1: Write the failing test**

Add `aiSettingsModelsEndpoint`, `type AiModelsClient` and `type AiModelSettings` to the import in `tests/chat/endpoints.test.ts`, then append:

```ts
describe("aiSettingsModelsEndpoint", () => {
  it.each([
    ["/api/ai/settings", "/api/ai/settings/models"],
    ["/custom/ai/settings//", "/custom/ai/settings/models"],
    ["https://example.test/ai/settings/", "https://example.test/ai/settings/models"],
  ])("derives the models endpoint from %j", (endpoint, expected) => {
    expect(aiSettingsModelsEndpoint(endpoint)).toBe(expected);
  });

  it.each(["", "   ", "/api/ai/settings?x=1", "/api/ai/settings#top"])("rejects %j with TypeError", (endpoint) => {
    expect(() => aiSettingsModelsEndpoint(endpoint)).toThrow(TypeError);
    expect(() => aiSettingsModelsEndpoint(endpoint)).toThrow(/settingsEndpoint/);
  });

  it("keeps the model surfaces optional", () => {
    expectTypeOf<AiSettingsSnapshot["modelSettings"]>().toEqualTypeOf<AiModelSettings | undefined>();
    expectTypeOf<AiSettingsClient["models"]>().toEqualTypeOf<AiModelsClient | undefined>();
  });
});
```

- [ ] **Step 2: Run red**

```bash
npx vitest run --project node tests/chat/endpoints.test.ts
```

Expected: `aiSettingsModelsEndpoint is not a function`.

- [ ] **Step 3: Implement**

`src/chat/protocol.ts`, after `AiLadderClient`:

```ts
/** Route that cannot currently be disabled because active settings reference it. */
export interface AiModelInUse extends AiModelOverride {
  /** Active routing setting that references this Route. */
  usedBy: "override" | "ladder";
}

/** Model discovery and Disabled Model state included in an {@link AiSettingsSnapshot}. */
export interface AiModelSettings {
  /** Whether the server persists changes to Disabled Models. */
  editable: boolean;
  /** Disabled Models of the principal. */
  disabled: readonly AiModelOverride[];
  /** Routes in use. A Route used by the Model Override and the Route Ladder appears twice. */
  inUse: readonly AiModelInUse[];
}

/** Payload for enabling or disabling one provider model. */
export interface AiModelEnabledWrite {
  /** Provider ID. */
  provider: string;
  /** Model ID on that provider. */
  model: string;
  /** Whether the model can be selected. */
  enabled: boolean;
}

/** Client for discovering Eligible Models across providers and changing Disabled Models. */
export interface AiModelsClient {
  /** Lists Eligible Models for `provider`; `signal` cancels the request. */
  list(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  /** Refreshes live discovery for `provider` and resolves to the updated {@link AiProviderModels}. */
  refresh(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  /** Enables or disables one model and resolves to the updated {@link AiSettingsSnapshot}. */
  setEnabled(input: AiModelEnabledWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
}
```

Add to `AiSettingsSnapshot` and `AiSettingsClient` respectively:

```ts
  /** Optional model discovery and Disabled Model state when the server supports it. */
  modelSettings?: AiModelSettings;
```

```ts
  /** Optional {@link AiModelsClient} for discovering Eligible Models and changing Disabled Models. */
  models?: AiModelsClient;
```

`src/chat/endpoints.ts`: move the existing validation and trimming out of `aiSettingsLadderEndpoints` into this private helper, call it from both functions, and add the new export:

```ts
function settingsBase(settingsEndpoint: string): string {
  if (settingsEndpoint.trim() === "") {
    throw new TypeError(
      `settingsEndpoint must not be empty or whitespace-only (received ${JSON.stringify(settingsEndpoint)}).`,
    );
  }
  if (settingsEndpoint.includes("?") || settingsEndpoint.includes("#")) {
    throw new TypeError(
      `settingsEndpoint must not contain "?" or "#" (received ${JSON.stringify(settingsEndpoint)}).`,
    );
  }
  return settingsEndpoint.replace(/\/+$/, "");
}

/**
 * Derives the model discovery and Disabled Model endpoint from an AI Settings endpoint URL or path.
 *
 * @param settingsEndpoint - Non-empty AI Settings endpoint path or absolute URL; trailing slashes
 *   are ignored.
 * @returns The models endpoint URL.
 * @remarks Throws a `TypeError` when `settingsEndpoint` is empty, whitespace-only, or contains `?`
 *   or `#`.
 * @example
 * ```ts
 * import { aiSettingsModelsEndpoint, chatEndpoints } from "@pelen/kit/chat";
 *
 * const models = aiSettingsModelsEndpoint(chatEndpoints("/api").aiSettings);
 * // "/api/ai/settings/models"
 * ```
 */
export function aiSettingsModelsEndpoint(settingsEndpoint: string): string {
  return `${settingsBase(settingsEndpoint)}/models`;
}
```

- [ ] **Step 4: Run green**

```bash
npx vitest run --project node tests/chat/endpoints.test.ts tests/boundaries.test.ts
npm run typecheck
```

- [ ] **Step 5: Commit**

```bash
git add src/chat/protocol.ts src/chat/endpoints.ts tests/chat/endpoints.test.ts
git commit -m "feat(chat): add model settings protocol and endpoint helper"
```

---

## Task 3: Disabled Model Store and AI Settings Service (implementer-deep)

**Files:**
- Create: `src/chat/server/disabled-model-store.ts`
- Modify: `src/chat/server/ai-settings-service.ts`, `src/chat/server/index.ts`
- Test: create `tests/chat/server/disabled-model-store.test.ts`; modify `tests/chat/server/ai-settings-ladder.test.ts`, `tests/chat/server/ai-settings.test.ts`

**Seams preserved:** `setOverride` calls `router.listModels()` once and persists only after the snapshot is assembled. A Router without `modelSettings` behaves as before. The Ladder revision guard is unchanged.

- [ ] **Step 1: Write the failing tests**

Create `tests/chat/server/disabled-model-store.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { memoryDisabledModelStore } from "../../../src/chat/server/index.js";

const route = { provider: "alpha", model: "alpha-live" };

describe("memoryDisabledModelStore", () => {
  it("disables and re-enables models idempotently", async () => {
    const store = memoryDisabledModelStore();
    await store.setDisabled(undefined, route, true);
    await store.setDisabled(undefined, route, true);
    expect(await store.list(undefined)).toEqual([route]);
    await store.setDisabled(undefined, route, false);
    await store.setDisabled(undefined, route, false);
    expect(await store.list(undefined)).toEqual([]);
  });

  it("does not expose its internal state", async () => {
    const store = memoryDisabledModelStore();
    await store.setDisabled(undefined, route, true);
    const listed = await store.list(undefined);
    (listed[0] as { model: string }).model = "changed";
    expect(await store.list(undefined)).toEqual([route]);
  });
});
```

Add `type AiDisabledModelStore` to the server import and `ProviderModelDiscoveryIssue` to the `ai/types` import in `tests/chat/server/ai-settings-ladder.test.ts`, then append:

```ts
function principalDisabledStore(): AiDisabledModelStore<UserCtx> {
  const rows = new Map<string, AiModelOverride[]>();
  return {
    list: ({ userId }) => rows.get(userId) ?? [],
    setDisabled({ userId }, route, disabled) {
      const others = (rows.get(userId) ?? []).filter(
        (row) => row.provider !== route.provider || row.model !== route.model,
      );
      rows.set(userId, disabled ? [...others, route] : others);
    },
  };
}

function makeModelsService(
  state: FakeLadderState,
  opts: {
    ladder?: boolean;
    store?: AiDisabledModelStore<UserCtx> | null;
    issues?: ProviderModelDiscoveryIssue[];
  } = {},
) {
  const base = makeLadderRouter(state);
  const router: Router = {
    ...base,
    modelSettings: {
      allows: ({ provider, model }) =>
        (state.allow[provider] ?? []).some((pattern) => matchesPattern(pattern, model)),
      async listProviderModels(provider, options) {
        const result = await base.ladderSettings!.listProviderModels(provider, options);
        return { ...result, issues: opts.issues ?? [] };
      },
    },
  };
  const overrides = new Map<string, AiModelOverride>();
  const store = opts.store === undefined ? principalDisabledStore() : opts.store;
  const service = createAiSettingsService<UserCtx>({
    router,
    getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
    setOverride: (ctx, override) => {
      if (override === null) overrides.delete(ctx.userId);
      else overrides.set(ctx.userId, override);
    },
    ...(opts.ladder === false ? {} : { ladderStore: createTestLadderStore() }),
    ...(store === null ? {} : { disabledModelStore: store }),
    quickPicks: [{ id: "a", label: "A", provider: "alpha", model: "alpha-default" }],
    now: fixedNow,
  });
  return { service, overrides, router };
}

const live = { provider: "alpha", model: "alpha-live" };

describe("AI Settings model settings", () => {
  it("reports editable state and in-use Routes", async () => {
    const { service, overrides } = makeModelsService(makeState());
    overrides.set("alice", live);
    expect((await service.get(alice)).modelSettings).toEqual({
      editable: true,
      disabled: [],
      inUse: [
        { ...live, usedBy: "override" },
        { provider: "alpha", model: "alpha-default", usedBy: "ladder" },
        { provider: "beta", model: "beta-default", usedBy: "ladder" },
      ],
    });
  });

  it("saves a discovered override and reports it as ready, without a Ladder Store", async () => {
    const { service } = makeModelsService(makeState(), { ladder: false, store: null });
    const saved = await service.setOverride(alice, live);
    expect(saved.effective).toEqual(live);
    expect(saved.effectiveStatus).toEqual({ state: "ready" });
    expect(saved.modelSettings?.editable).toBe(false);
    expect(service.ladder).toBeUndefined();
  });

  it("rejects disabled, unknown, disallowed and unverified overrides", async () => {
    const { service } = makeModelsService(makeState());
    await service.models!.setEnabled(alice, { ...live, enabled: false });
    await expect(service.setOverride(alice, live)).rejects.toMatchObject({ code: "model_disabled", status: 400 });
    await expect(service.setOverride(bob, live)).resolves.toMatchObject({ override: live });
    for (const route of [
      { provider: "alpha", model: "alpha-missing" },
      { provider: "alpha", model: "other" },
      { provider: "ghost", model: "x" },
    ]) {
      await expect(service.setOverride(alice, route)).rejects.toMatchObject({ code: "unknown_model", status: 400 });
    }

    const flaky = makeModelsService(makeState(), { issues: ["timeout"] });
    await expect(
      flaky.service.setOverride(alice, { provider: "alpha", model: "alpha-missing" }),
    ).rejects.toMatchObject({ code: "unavailable", status: 503 });
  });

  it("filters Disabled Models from the catalog, Quick Picks and Ladder options", async () => {
    const { service } = makeModelsService(makeState());
    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "beta", model: "beta-default" }],
    });
    const snapshot = await service.models!.setEnabled(alice, {
      provider: "alpha", model: "alpha-default", enabled: false,
    });
    expect(snapshot.catalog.map((entry) => entry.model)).toEqual(["beta-default"]);
    expect(snapshot.quickPicks).toEqual([]);
    expect((await service.ladder!.models(alice, "alpha")).models.map((entry) => entry.model)).toEqual(["alpha-live"]);
    expect((await service.models!.list(alice, "alpha")).models.map((entry) => entry.model)).toEqual([
      "alpha-default", "alpha-live",
    ]);
    await expect(service.ladder!.save(alice, {
      expectedRevision: "1",
      routes: [{ provider: "alpha", model: "alpha-default" }],
    })).rejects.toMatchObject({ code: "model_disabled" });

    // Reset stays available as the recovery path.
    const reset = await service.ladder!.save(alice, { expectedRevision: "1", routes: null });
    expect(reset.modelSettings?.inUse).toContainEqual({
      provider: "alpha", model: "alpha-default", usedBy: "ladder",
    });
  });

  it("blocks disabling in-use and unknown models, and always allows re-enabling", async () => {
    const { service } = makeModelsService(makeState());
    await expect(
      service.models!.setEnabled(alice, { provider: "beta", model: "beta-default", enabled: false }),
    ).rejects.toMatchObject({ code: "model_in_use", status: 409 });
    await expect(
      service.models!.setEnabled(alice, { provider: "alpha", model: "alpha-missing", enabled: false }),
    ).rejects.toMatchObject({ code: "unknown_model", status: 400 });
    await expect(
      service.models!.setEnabled(alice, { provider: "alpha", model: "alpha-retired", enabled: true }),
    ).resolves.toMatchObject({ modelSettings: { disabled: [] } });
  });

  it.each([
    { provider: "alpha", model: "alpha-live" },
    { provider: "alpha", model: "alpha-live", enabled: "no" },
    { provider: " alpha", model: "alpha-live", enabled: true },
    { provider: "alpha", model: "alpha-live", enabled: true, extra: 1 },
  ])("rejects malformed writes %j", async (input) => {
    const { service } = makeModelsService(makeState());
    await expect(service.models!.setEnabled(alice, input as never)).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("sanitizes store failures and never writes after cancellation", async () => {
    const setDisabled = vi.fn();
    const failing = makeModelsService(makeState(), {
      store: { list: () => { throw new Error("db sk-SECRET"); }, setDisabled },
    });
    await expect(failing.service.get(alice)).rejects.toMatchObject({
      code: "unavailable", status: 503, message: "Model settings are temporarily unavailable.",
    });

    const { service } = makeModelsService(makeState(), { store: { list: () => [], setDisabled } });
    const reason = new DOMException("cancelled", "AbortError");
    await expect(
      service.models!.setEnabled(alice, { ...live, enabled: false }, AbortSignal.abort(reason)),
    ).rejects.toBe(reason);
    expect(setDisabled).not.toHaveBeenCalled();
  });
});
```

Append to `tests/chat/server/ai-settings.test.ts` (add `createAiSettingsService` and `memoryDisabledModelStore` to its imports if missing):

```ts
describe("Disabled Model Store configuration", () => {
  it("rejects a store for a Router without modelSettings", () => {
    expect(() =>
      createAiSettingsService({ router: makeRouter(), disabledModelStore: memoryDisabledModelStore() }),
    ).toThrow(TypeError);
  });

  it("omits the models surface for a Router without modelSettings", async () => {
    const service = createAiSettingsService({ router: makeRouter() });
    expect(service.models).toBeUndefined();
    expect(await service.get(undefined)).not.toHaveProperty("modelSettings");
  });
});
```

- [ ] **Step 2: Run red**

```bash
npx vitest run --project node tests/chat/server/disabled-model-store.test.ts tests/chat/server/ai-settings-ladder.test.ts tests/chat/server/ai-settings.test.ts
```

- [ ] **Step 3: Implement**

Create `src/chat/server/disabled-model-store.ts`:

```ts
import type { AiModelOverride } from "../protocol.js";

type MaybePromise<T> = T | Promise<T>;

/**
 * Persistence seam for a principal's Disabled Models.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiDisabledModelStore<Ctx = undefined> {
  /** Lists the principal's Disabled Models. */
  list(ctx: Ctx): MaybePromise<readonly AiModelOverride[]>;
  /** Disables or re-enables one model; repeating a call has no further effect. */
  setDisabled(ctx: Ctx, model: AiModelOverride, disabled: boolean): MaybePromise<void>;
}

/**
 * Creates a single-tenant Disabled Model Store held in memory.
 *
 * @typeParam Ctx - Request context accepted by the store.
 * @returns A store that starts with every model enabled.
 * @remarks Every context shares the same state, which is lost on restart. Multi-tenant
 * applications should supply a custom {@link AiDisabledModelStore} keyed by the principal in `ctx`.
 * @example
 * ```ts
 * import { memoryDisabledModelStore } from "@pelen/kit/chat/server";
 *
 * const store = memoryDisabledModelStore();
 * await store.setDisabled(undefined, { provider: "openai", model: "gpt-6-luna" }, true);
 * ```
 */
export function memoryDisabledModelStore<Ctx = undefined>(): AiDisabledModelStore<Ctx> {
  const models = new Map<string, AiModelOverride>();
  return {
    list: () => [...models.values()].map((model) => ({ ...model })),
    setDisabled(_ctx, { provider, model }, disabled) {
      const key = `${provider}\0${model}`;
      if (disabled) models.set(key, { provider, model });
      else models.delete(key);
    },
  };
}
```

In `src/chat/server/ai-settings-service.ts`, make these changes.

1. Types and messages. Import `RouterModelSettings`, `AiModelEnabledWrite`, `AiModelInUse` and `AiDisabledModelStore`.

```ts
export type AiSettingsErrorCode =
  | "invalid_request"
  | "unknown_model"
  | "model_disabled"
  | "model_in_use"
  | "conflict"
  | "unavailable";

/**
 * Principal-scoped model discovery and Disabled Model operations for the AI Settings Service.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiModelsService<Ctx = undefined> {
  /** Whether a Disabled Model Store is configured, so changes can be persisted. */
  readonly editable: boolean;
  /** Lists every Eligible Model of a registered Provider, including Disabled Models. */
  list(
    ctx: Ctx,
    provider: string,
    options?: {
      /** Whether to request a refresh of the Provider's model inventory. */
      refresh?: boolean;
      /** Signal that cancels the caller's discovery lookup. */
      signal?: AbortSignal;
    },
  ): Promise<AiProviderModels>;
  /**
   * Enables or disables one model and resolves to the updated snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"model_in_use"` for a model that active settings reference, `"unknown_model"` for a model that is not an Eligible Model, `"invalid_request"` for malformed input, or `"unavailable"` when the store or provider check fails.
   */
  setEnabled(ctx: Ctx, input: AiModelEnabledWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
}
```

Extend `SERVICE_ERROR_MESSAGES`:

```ts
  modelDisabled: "This model is disabled. Enable it in Settings first.",
  modelInUse: "This model is in use. Change the active route first.",
  unverifiedModel: "Could not verify this model with its provider. Try again.",
  modelSettingsUnavailable: "Model settings are temporarily unavailable.",
  modelsNotFound: "AI Settings model management is unavailable.",
```

Add to `CreateAiSettingsServiceOptions`:

```ts
  /**
   * Store that enables persisted Disabled Models for this service.
   * @default undefined — models can be discovered but not disabled.
   */
  disabledModelStore?: AiDisabledModelStore<Ctx>;
```

In `AiSettingsService`, change `setOverride` to `(ctx: Ctx, override: AiModelOverride, signal?: AbortSignal)`. Extend its `@throws` text with `"model_disabled"` and `"unavailable"`. Add:

```ts
  /** Model discovery and Disabled Model operations, available when the Router has model settings. */
  models?: AiModelsService<Ctx>;
```

2. Helpers, placed near `catalogAllows` and `parseLadderWrite`:

```ts
function includesRoute(routes: readonly AiModelOverride[], route: AiModelOverride): boolean {
  return routes.some((entry) => entry.provider === route.provider && entry.model === route.model);
}

/** @internal Validates and copies a Disabled Model write payload. */
export function parseModelEnabledWrite(value: unknown): AiModelEnabledWrite | null {
  if (
    !hasOnlyFields(value, "provider", "model", "enabled") ||
    !isLadderId(value.provider) ||
    !isLadderId(value.model) ||
    typeof value.enabled !== "boolean"
  ) return null;
  return { provider: value.provider, model: value.model, enabled: value.enabled };
}

function modelSettingsUnavailable(cause: unknown): AiSettingsError {
  return new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.modelSettingsUnavailable, 503, cause);
}

function modelDisabled(): AiSettingsError {
  return new AiSettingsError("model_disabled", SERVICE_ERROR_MESSAGES.modelDisabled);
}

/** Throws the client-safe error for a model that could not be confirmed. */
function requireKnown(verdict: "ok" | "disabled" | "unverified" | "unknown"): void {
  if (verdict === "disabled") throw modelDisabled();
  if (verdict === "unverified") {
    throw new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.unverifiedModel, 503);
  }
  if (verdict === "unknown") {
    throw new AiSettingsError("unknown_model", SERVICE_ERROR_MESSAGES.unknownModel);
  }
}

interface SnapshotModels {
  editable: boolean;
  disabled: readonly AiModelOverride[];
  allows: RouterModelSettings["allows"];
}
```

3. `assembleAiSettingsSnapshot` takes a sixth parameter, `models?: SnapshotModels`. Inside it:

```ts
  const selectable = (route: AiModelOverride): boolean =>
    models === undefined || !includesRoute(models.disabled, route);
  const catalog = rawCatalog.models
    .filter((entry) => entry.allowed === true)
    .map(toCatalogModel)
    .filter(selectable);
```

Change the `getRouteStatus` call in the loop to:

```ts
    const policyValidated = pinned === undefined
      ? saved !== null
      : cleanOverride !== null && models?.allows(route) === true;
    const routeStatus = getRouteStatus(route, policyValidated);
```

Before `return`, build `inUse`. In the returned object, filter Quick Picks and add the slice:

```ts
  const inUse: AiModelInUse[] = [
    ...(cleanOverride !== null ? [{ ...cleanOverride, usedBy: "override" as const }] : []),
    ...automaticRoutes.map((route) => ({ ...cloneOverride(route), usedBy: "ladder" as const })),
  ];
```

```ts
    quickPicks: (opts.quickPicks ?? []).filter(selectable).map(cloneQuickPick),
    ...(ladderSettings !== undefined ? { ladderSettings } : {}),
    ...(models !== undefined
      ? { modelSettings: { editable: models.editable, disabled: models.disabled.map(cloneOverride), inUse } }
      : {}),
```

`buildAiSettingsSnapshot` passes `undefined` for `ladderSettings`, then:

```ts
    router.modelSettings === undefined
      ? undefined
      : { editable: false, disabled: [], allows: (route) => router.modelSettings!.allows(route) },
```

4. In `createAiSettingsService`, after the Ladder Store check:

```ts
  const { disabledModelStore } = opts;
  const modelSettings = router.modelSettings;
  if (disabledModelStore !== undefined && modelSettings === undefined) {
    throw new TypeError("A Disabled Model Store requires a Router with model settings.");
  }

  const readDisabled = async (ctx: Ctx): Promise<readonly AiModelOverride[]> => {
    if (disabledModelStore === undefined) return [];
    try {
      return (await disabledModelStore.list(ctx)).map(cloneOverride);
    } catch (error) {
      throw modelSettingsUnavailable(error);
    }
  };

  /** Decides whether a Route may be selected. Only the last step can contact a provider. */
  async function checkSelectable(
    route: AiModelOverride,
    retained: readonly AiModelOverride[],
    catalog: Catalog,
    disabled: readonly AiModelOverride[],
    discovery: Pick<RouterModelSettings, "listProviderModels"> | undefined,
    signal: AbortSignal | undefined,
  ): Promise<"ok" | "disabled" | "unverified" | "unknown"> {
    if (includesRoute(retained, route)) return "ok";
    if (includesRoute(disabled, route)) return "disabled";
    if (catalogAllows(catalog, route)) return "ok";
    if (discovery === undefined || modelSettings?.allows(route) === false) return "unknown";

    const result = await discovery.listProviderModels(route.provider, { signal });
    // A cancelled lookup resolves to a Catalog fallback with a "timeout" issue.
    signal?.throwIfAborted();
    if (result.models.some((entry) =>
      entry.allowed && entry.provider === route.provider && entry.id === route.model)) return "ok";
    return result.issues.some((issue) =>
      issue === "rate_limited" || issue === "timeout" || issue === "unavailable") ? "unverified" : "unknown";
  }
```

The `snapshot` helper takes a fifth parameter, `disabled: readonly AiModelOverride[]`, and passes this to both `assembleAiSettingsSnapshot` calls (with `undefined` for `ladderSettings` in the first):

```ts
    const models = modelSettings === undefined ? undefined : {
      editable: disabledModelStore !== undefined,
      disabled,
      allows: (route: AiModelOverride) => modelSettings.allows(route),
    };
```

`get`, `resetOverride` and `ladder.save` add `readDisabled(ctx)` to their existing `Promise.all` and pass the result to `snapshot`. In `setOverride(ctx, override, signal)`, replace the catalog block:

```ts
      const [catalog, disabled, current] = await Promise.all([
        router.listModels(),
        readDisabled(ctx),
        modelSettings === undefined ? null : getOverride(ctx),
      ]);
      // Keeping the active override is fine, but never past a changed Allowlist.
      const retained =
        current !== null && (catalogAllows(catalog, current) || modelSettings?.allows(current) === true)
          ? [current]
          : [];
      requireKnown(await checkSelectable(candidate, retained, catalog, disabled, modelSettings, signal));

      const [status, stored] = await Promise.all([router.status(), readLadder(ctx)]);
      const updated = await snapshot(status, catalog, candidate, stored, disabled);
      signal?.throwIfAborted();
      await opts.setOverride(ctx, candidate);
      return updated;
```

In `ladder.save`, replace the eligibility block:

```ts
        if (write.routes !== null) {
          const defaults = deploymentRoutes(status);
          const retained = [
            ...(current.routes ?? []),
            ...(validSavedRoutes(settings, current.routes) ?? defaults),
          ];
          await Promise.all(write.routes.map(async (route) => {
            if (includesRoute(defaults, route) && !includesRoute(disabled, route)) return;
            const verdict = await checkSelectable(
              route, retained, catalog, disabled, modelSettings ?? settings, signal,
            );
            if (verdict === "disabled") throw modelDisabled();
            if (verdict !== "ok") throw invalidRequest();
          }));
        }
```

In `ladder.models`, read `stored` and `disabled` together, move the `saved` lookup above the list, and extend the filter:

```ts
        const [stored, disabled] = await Promise.all([readStoredLadder(ladderStore, ctx), readDisabled(ctx)]);
        const saved = stored.routes?.find((route) => route.provider === provider);
        const models: AiProviderModelOption[] = discovery.models
          .filter((entry) => entry.allowed && entry.provider === provider && isLadderId(entry.id))
          .filter((entry) => entry.id === saved?.model || !includesRoute(disabled, { provider, model: entry.id }))
          .map((entry) => ({ ...toCatalogModel(entry), source: entry.source }));
```

After the Ladder block, add:

```ts
  if (modelSettings !== undefined) {
    service.models = {
      editable: disabledModelStore !== undefined,

      async list(_ctx, provider, options) {
        if (!isLadderId(provider)) throw invalidRequest();
        let discovery;
        try {
          discovery = await modelSettings.listProviderModels(provider, {
            refresh: options?.refresh,
            signal: options?.signal,
          });
        } catch (error) {
          if (isInvalidLadderError(error)) throw invalidRequest();
          throw error;
        }
        options?.signal?.throwIfAborted();
        return {
          provider,
          models: discovery.models
            .filter((entry) => entry.allowed && entry.provider === provider && isLadderId(entry.id))
            .map((entry) => ({ ...toCatalogModel(entry), source: entry.source })),
          issues: [...discovery.issues],
          checkedAt: discovery.checkedAt,
        };
      },

      async setEnabled(ctx, input, signal) {
        if (disabledModelStore === undefined) throw new Error("disabledModelStore is not configured.");
        const write = parseModelEnabledWrite(input);
        if (write === null) throw invalidRequest();
        signal?.throwIfAborted();

        const route = { provider: write.provider, model: write.model };
        if (!write.enabled) {
          const [status, catalog, override, stored, disabled] = await Promise.all([
            router.status(), router.listModels(), getOverride(ctx), readLadder(ctx), readDisabled(ctx),
          ]);
          const current = await snapshot(status, catalog, override, stored, disabled);
          if (includesRoute(current.modelSettings?.inUse ?? [], route)) {
            throw new AiSettingsError("model_in_use", SERVICE_ERROR_MESSAGES.modelInUse, 409);
          }
          // An already disabled model is retained, so repeating the write succeeds.
          requireKnown(await checkSelectable(route, disabled, catalog, [], modelSettings, signal));
          signal?.throwIfAborted();
        }

        try {
          await disabledModelStore.setDisabled(ctx, route, !write.enabled);
        } catch (error) {
          throw modelSettingsUnavailable(error);
        }
        return service.get(ctx);
      },
    };
  }
```

Update the `createAiSettingsService` `@remarks`: it also throws `TypeError` for a Disabled Model Store without Router model settings, and Model Overrides are checked against the Catalog, Disabled Models and live discovery.

`src/chat/server/index.ts`: export `type AiModelsService` from the service module, and `memoryDisabledModelStore` and `type AiDisabledModelStore` from `./disabled-model-store.js`.

- [ ] **Step 4: Run green**

```bash
npx vitest run --project node tests/chat tests/server tests/rpc tests/boundaries.test.ts
npm run typecheck
```

If an exact snapshot assertion built on a real Router now also contains `modelSettings`, add the exact expected value. Do not loosen the assertion.

- [ ] **Step 5: Commit**

```bash
git add src/chat/server tests/chat/server
git commit -m "feat(chat): persist disabled models and validate discovered selections"
```

---

## Task 4: HTTP handler and Pelen Server feature (implementer)

**Files:**
- Modify: `src/chat/server/ai-settings.ts`, `src/chat/server/index.ts`, `src/server/features/settings.ts`, `tests/server/ladder-settings-feature.test.ts`
- Test: create `tests/chat/server/ai-settings-models.test.ts`, `tests/server/models-settings-feature.test.ts`

**Seams preserved:** `src/server` imports leaf modules only. Authorization, Origin Guard, JSON gate, 16 KiB cap, `no-store` and 499 behavior are unchanged.

- [ ] **Step 1: Write the failing tests**

Create `tests/chat/server/ai-settings-models.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import type { AiSettingsSnapshot } from "../../../src/chat/protocol.js";
import {
  AiSettingsError,
  createAiSettingsHandler,
  createAiSettingsModelsHandler,
  type AiModelsService,
  type AiSettingsService,
} from "../../../src/chat/server/index.js";

const ENDPOINT = "http://local/ai/settings/models";
const snapshot: AiSettingsSnapshot = {
  source: "defaults", effective: null, override: null, ladder: [], providers: [], catalog: [], quickPicks: [],
  modelSettings: { editable: true, disabled: [], inUse: [] },
  updatedAt: "2025-02-03T04:05:06.000Z",
};
const inventory = { provider: "alpha", models: [], issues: [], checkedAt: null };
const write = { provider: "alpha", model: "alpha-live", enabled: false };

function serviceWith(models?: Partial<AiModelsService>): AiSettingsService {
  return {
    get: async () => snapshot,
    setOverride: async () => snapshot,
    resetOverride: async () => snapshot,
    ...(models === undefined ? {} : {
      models: { editable: true, list: async () => inventory, setEnabled: async () => snapshot, ...models },
    }),
  };
}

const send = (method: string, body?: unknown, query = "") =>
  new Request(`${ENDPOINT}${query}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });

describe("createAiSettingsModelsHandler", () => {
  it("lists, refreshes and updates models with the request signal", async () => {
    const list = vi.fn<AiModelsService["list"]>(async () => inventory);
    const setEnabled = vi.fn<AiModelsService["setEnabled"]>(async () => snapshot);
    const handler = createAiSettingsModelsHandler({ service: serviceWith({ list, setEnabled }) });

    const get = send("GET", undefined, "?provider=alpha");
    const listed = await handler(get);
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("no-store");
    expect(list).toHaveBeenLastCalledWith(undefined, "alpha", { signal: get.signal });

    const post = send("POST", { provider: "alpha" });
    expect((await handler(post)).status).toBe(200);
    expect(list).toHaveBeenLastCalledWith(undefined, "alpha", { refresh: true, signal: post.signal });

    const put = send("PUT", write);
    expect(await (await handler(put)).json()).toEqual(snapshot);
    expect(setEnabled).toHaveBeenCalledWith(undefined, write, put.signal);
  });

  it("rejects malformed requests before calling the service", async () => {
    const list = vi.fn<AiModelsService["list"]>(async () => inventory);
    const setEnabled = vi.fn<AiModelsService["setEnabled"]>(async () => snapshot);
    const handler = createAiSettingsModelsHandler({ service: serviceWith({ list, setEnabled }) });
    for (const req of [
      send("GET"),
      send("GET", undefined, "?provider=a&provider=b"),
      send("POST", { provider: "alpha", extra: true }),
      send("PUT", { provider: "alpha", model: "alpha-live" }),
      send("PUT", { ...write, extra: true }),
    ]) {
      expect((await handler(req)).status).toBe(400);
    }
    expect((await handler(send("PUT", { ...write, pad: "x".repeat(16_500) }))).status).toBe(413);
    const wrongMethod = await handler(send("DELETE"));
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("GET, POST, PUT");
    expect(list).not.toHaveBeenCalled();
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it("answers 404 after authorization when the surface is unavailable or read-only", async () => {
    const missing = createAiSettingsModelsHandler({ service: serviceWith() });
    const response = await missing(send("GET", undefined, "?provider=alpha"));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { message: "AI Settings model management is unavailable." },
    });

    const readOnly = createAiSettingsModelsHandler({ service: serviceWith({ editable: false }) });
    expect((await readOnly(send("GET", undefined, "?provider=alpha"))).status).toBe(200);
    expect((await readOnly(send("PUT", write))).status).toBe(404);

    const denied = createAiSettingsModelsHandler({ service: serviceWith(), authorize: () => null });
    expect((await denied(send("GET", undefined, "?provider=alpha"))).status).toBe(401);
  });

  it.each([
    ["model_in_use", "This model is in use. Change the active route first.", 409, false],
    ["unknown_model", "Unknown or disallowed model.", 400, false],
    ["unavailable", "Model settings are temporarily unavailable.", 503, true],
  ] as const)("answers %s with its own message", async (code, message, status, retryable) => {
    const cause = new Error("db sk-STORE-SECRET");
    const onError = vi.fn();
    const handler = createAiSettingsModelsHandler({
      onError,
      service: serviceWith({
        setEnabled: async () => { throw new AiSettingsError(code, message, status, cause); },
      }),
    });
    const response = await handler(send("PUT", write));
    const text = await response.text();
    expect(response.status).toBe(status);
    expect(JSON.parse(text)).toMatchObject({ error: { message, retryable } });
    expect(text).not.toContain("sk-STORE-SECRET");
    expect(onError).toHaveBeenCalledTimes(status === 503 ? 1 : 0);
  });

  it("answers 499 for a cancelled write without reporting it", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const handler = createAiSettingsModelsHandler({
      onError,
      service: serviceWith({
        setEnabled: async (_ctx, _input, signal) => {
          controller.abort();
          signal!.throwIfAborted();
          return snapshot;
        },
      }),
    });
    const response = await handler(new Request(send("PUT", write), { signal: controller.signal }));
    expect(response.status).toBe(499);
    expect(onError).not.toHaveBeenCalled();
  });

  it("forwards the request signal to setOverride", async () => {
    const setOverride = vi.fn<AiSettingsService["setOverride"]>(async () => snapshot);
    const handler = createAiSettingsHandler({ service: { ...serviceWith(), setOverride } });
    const req = send("PUT", { provider: "alpha", model: "alpha-live" });
    await handler(req);
    expect(setOverride).toHaveBeenCalledWith(undefined, { provider: "alpha", model: "alpha-live" }, req.signal);
  });
});
```

Create `tests/server/models-settings-feature.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { custom, pelen as createRouter, type Transport } from "../../src/ai/index.js";
import { memoryDisabledModelStore } from "../../src/chat/server/disabled-model-store.js";
import { aiSettingsFeature, createPelenServer } from "../../src/server/index.js";
import { url } from "./helpers.js";

const transport: Transport = {
  complete: async (req) => ({ route: req.route, text: "ok", toolCalls: [], finishReason: "stop" }),
  async *stream(req) {
    yield { type: "finish", route: req.route, reason: "stop" };
  },
  listModels: async () => [{ id: "alpha-1" }, { id: "alpha-live" }],
};
const router = createRouter({
  providers: [custom({ id: "alpha", defaultModel: "alpha-1", transport })],
});
const MODELS = "/api/ai/settings/models";
const put = (body: unknown, contentType = "application/json") =>
  new Request(url(MODELS), { method: "PUT", headers: { "content-type": contentType }, body: JSON.stringify(body) });
const off = { provider: "alpha", model: "alpha-live", enabled: false };
const custom_ = { getOverride: () => null, setOverride: () => {} };

describe("aiSettingsFeature models", () => {
  it("persists changes by default with in-memory overrides", async () => {
    const server = createPelenServer({ router, settings: aiSettingsFeature() });
    expect(server.routes.find((route) => route.path === MODELS)?.methods).toEqual(["GET", "POST", "PUT"]);

    const listed = await server(new Request(url(`${MODELS}?provider=alpha`)));
    expect(await listed.json()).toMatchObject({ models: [{ model: "alpha-1" }, { model: "alpha-live" }] });

    expect((await server(put(off))).status).toBe(200);
    const settings = await server(new Request(url("/api/ai/settings")));
    expect(await settings.json()).toMatchObject({
      modelSettings: { editable: true, disabled: [{ provider: "alpha", model: "alpha-live" }] },
    });
    expect((await server(put({ ...off, model: "alpha-1" }))).status).toBe(409);
    expect((await server(put(off, "text/plain"))).status).toBe(415);
  });

  it("stays read-only for custom overrides until a store is supplied", async () => {
    const readOnly = createPelenServer({ router, settings: aiSettingsFeature(custom_) });
    expect((await readOnly(new Request(url(`${MODELS}?provider=alpha`)))).status).toBe(200);
    expect((await readOnly(put(off))).status).toBe(404);

    const store = memoryDisabledModelStore();
    const editable = createPelenServer({ router, settings: aiSettingsFeature({ ...custom_, models: { store } }) });
    expect((await editable(put(off))).status).toBe(200);
    expect(await store.list(undefined)).toEqual([{ provider: "alpha", model: "alpha-live" }]);
  });

  it("supports Routers without model settings unless models is requested", () => {
    const legacy = { ...router, modelSettings: undefined };
    const server = createPelenServer({ router: legacy, settings: aiSettingsFeature() });
    expect(server.routes.some((route) => route.path === MODELS)).toBe(false);
    expect(() => createPelenServer({ router: legacy, settings: aiSettingsFeature({ models: true }) })).toThrow(TypeError);
  });

  it.each([false, null, {}, { store: {} }])("rejects models: %j", (models) => {
    expect(() => aiSettingsFeature({ models: models as never })).toThrow(TypeError);
  });
});
```

In `tests/server/ladder-settings-feature.test.ts`, import `aiSettingsModelsEndpoint` and add this entry to the exact route map at line 184:

```ts
        [aiSettingsModelsEndpoint(c.aiSettings)]: ["GET", "POST", "PUT"],
```

- [ ] **Step 2: Run red**

```bash
npx vitest run --project node tests/chat/server/ai-settings-models.test.ts tests/server/models-settings-feature.test.ts tests/server/ladder-settings-feature.test.ts
```

- [ ] **Step 3: Implement**

`src/chat/server/ai-settings.ts`: import `parseModelEnabledWrite`. In `settingsHandler`, replace the two fixed-message returns:

```ts
          return jsonError(503, "unavailable", error.message);
        }
        if (error.code === "conflict" || error.code === "model_in_use") {
          return jsonError(409, "bad_request", error.message);
        }
```

Pass the signal: `await service.setOverride(ctx, body as AiModelOverride, req.signal)`. Then add:

```ts
/**
 * Creates a Fetch-standard handler for discovering Eligible Models and changing Disabled Models.
 *
 * `GET ?provider=<id>` lists a provider's models, `POST { provider }` refreshes them, and
 * `PUT { provider, model, enabled }` enables or disables one model and returns the updated snapshot.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Shared AI Settings Service, authorization, logging and body size limit.
 * @returns An {@link AiSettingsHandler}.
 * @remarks Server-only. Returns 404 after authorization when the service has no model settings, and
 * for `PUT` when it has no Disabled Model Store. Disabling a model in use returns 409. Confirmed
 * client cancellations return 499 and bypass `onError`. Every response uses `cache-control: no-store`.
 * @example
 * ```ts
 * import { createAiSettingsModelsHandler } from "@pelen/kit/chat/server";
 * import type { AiSettingsService } from "@pelen/kit/chat/server";
 *
 * declare const service: AiSettingsService;
 * export const models = createAiSettingsModelsHandler({ service });
 * ```
 */
export function createAiSettingsModelsHandler<Ctx = undefined>(
  opts: CreateAiSettingsServiceHandlerOptions<Ctx>,
): AiSettingsHandler {
  const maxBytes = opts.maxBodyBytes ?? MAX_BODY_BYTES;
  const notFound = () => jsonError(404, "bad_request", SERVICE_ERROR_MESSAGES.modelsNotFound);
  const invalidRequest = () => jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);

  return settingsHandler(opts, ["GET", "POST", "PUT"], async (req, ctx, report) => {
    const models = opts.service.models;
    if (models === undefined || (req.method === "PUT" && !models.editable)) return notFound();

    let result: unknown;
    if (req.method === "GET") {
      const providers = new URL(req.url).searchParams.getAll("provider");
      const provider = providers[0];
      if (providers.length !== 1 || !isLadderId(provider)) return invalidRequest();
      result = await models.list(ctx, provider, { signal: req.signal });
    } else {
      const body = await readJsonBody(req, maxBytes, report);
      if (body instanceof Response) return body;
      if (req.signal.aborted) return cancelledResponse();
      if (req.method === "POST") {
        if (!hasOnlyFields(body, "provider") || !isLadderId(body.provider)) return invalidRequest();
        result = await models.list(ctx, body.provider, { refresh: true, signal: req.signal });
      } else {
        const input = parseModelEnabledWrite(body);
        if (input === null) return invalidRequest();
        result = await models.setEnabled(ctx, input, req.signal);
      }
    }
    if (req.signal.aborted) return cancelledResponse();
    return jsonResponse(200, result);
  });
}
```

Export it from `src/chat/server/index.ts`. If an existing stub assertion on `setOverride` lists exact arguments, add `expect.any(AbortSignal)` as the third.

`src/server/features/settings.ts`: import `aiSettingsModelsEndpoint` from `../../chat/endpoints.js`, `createAiSettingsModelsHandler` from `../../chat/server/ai-settings.js`, and `memoryDisabledModelStore` and `type AiDisabledModelStore` from `../../chat/server/disabled-model-store.js`. Add to `AiSettingsFeatureCommonOptions`:

```ts
  /**
   * Persists Disabled Models changed through `PUT {basePath}/ai/settings/models`. Pass `true` for a
   * single-tenant in-memory store, or `{ store }` for a principal-keyed `AiDisabledModelStore`
   * (from `@pelen/kit/chat/server`). Model discovery works without it.
   * @default undefined — in memory when `getOverride` and `setOverride` are omitted; otherwise read-only.
   */
  models?:
    | true
    | {
        /** Persistence store for the principal's Disabled Models. */
        store: AiDisabledModelStore<Ctx>;
      };
```

Validate after `ladder`:

```ts
  if (opts.models !== undefined && opts.models !== true) {
    if (
      typeof opts.models !== "object" ||
      opts.models === null ||
      typeof opts.models.store?.list !== "function" ||
      typeof opts.models.store?.setDisabled !== "function"
    ) {
      throw new TypeError("aiSettingsFeature: models must be true or { store }.");
    }
  }
```

In `[MOUNT]`, after `ladderStore`. The implicit store requires `router.modelSettings`, so custom Routers without it keep mounting:

```ts
      const disabledModelStore: AiDisabledModelStore<Ctx> | undefined =
        typeof opts.models === "object"
          ? opts.models.store
          : opts.models === true || (!hasGet && !hasSet && router.modelSettings !== undefined)
            ? memoryDisabledModelStore<Ctx>()
            : undefined;
```

Pass `...(disabledModelStore !== undefined ? { disabledModelStore } : {})` to the service. After the Ladder routes:

```ts
      if (service.models !== undefined) {
        const models = createAiSettingsModelsHandler<Ctx>({
          service,
          ...(env.hasAuthorization ? { authorize } : {}),
          onError,
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
        });
        routes.push({
          feature: "settings",
          methods: ["GET", "POST", "PUT"],
          pattern: aiSettingsModelsEndpoint(SETTINGS_PATH),
          contentTypes: (method) => (method === "GET" ? undefined : JSON_ONLY),
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
          handler: (req) => models(req),
        });
      }
```

Update the feature's TSDoc: the new route, the multi-user warning (`models: { store }`), and the new `TypeError` cases.

- [ ] **Step 4: Run green**

```bash
npx vitest run --project node tests/chat/server tests/server tests/boundaries.test.ts
npm run typecheck
```

- [ ] **Step 5: Commit**

```bash
git add src/chat/server src/server/features/settings.ts tests/chat/server tests/server
git commit -m "feat(server): serve model discovery and disabled model changes"
```

---

## Task 5: RPC schemas, procedures and client (implementer)

**Files:**
- Modify: `src/rpc/schemas.ts`, `src/rpc/types.ts`, `src/rpc/client.ts`, `src/rpc/index.ts`, `src/rpc/server/routers/ai-settings.ts`
- Test: create `tests/rpc/ai-models.test.ts`; rerun `tests/rpc/ai-ladder.test.ts`

**Seams preserved:** Structural clients without `models` still work. A real tRPC client is a proxy, so its `models` always exists; `snapshot.modelSettings` is the capability signal.

- [ ] **Step 1: Write the failing test**

Create `tests/rpc/ai-models.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import type { AiSettingsSnapshot } from "../../src/chat/protocol.js";
import { AiSettingsError, type AiModelsService, type AiSettingsService } from "../../src/chat/server/index.js";
import {
  AiModelEnabledWriteSchema,
  AiModelSettingsSchema,
  AiSettingsSnapshotSchema,
  createPelenClient,
  trpcAiSettingsClient,
  type AiSettingsTrpcClientLike,
} from "../../src/rpc/index.js";
import {
  createAiSettingsTrpcRouter,
  createPelenFetchHandler,
  createPelenRouter,
} from "../../src/rpc/server/index.js";

interface UserCtx { userId: string }

const modelSettings = {
  editable: true,
  disabled: [{ provider: "alpha", model: "alpha-old" }],
  inUse: [{ provider: "alpha", model: "alpha-1", usedBy: "ladder" as const }],
};
const snapshot: AiSettingsSnapshot = {
  source: "defaults", effective: null, override: null, ladder: ["alpha"],
  providers: [{ id: "alpha", state: "ready" }], catalog: [], quickPicks: [], modelSettings,
  updatedAt: "2025-02-03T04:05:06.000Z",
};
const inventory = {
  provider: "alpha",
  models: [{ provider: "alpha", model: "alpha-1", capabilities: [], source: "live" as const }],
  issues: [],
  checkedAt: null,
};
const write = { provider: "alpha", model: "alpha-live", enabled: false };

function stack(
  models?: Partial<AiModelsService<UserCtx>>,
  setOverride: AiSettingsService<UserCtx>["setOverride"] = async () => snapshot,
) {
  const service: AiSettingsService<UserCtx> = {
    get: async () => snapshot,
    setOverride,
    resetOverride: async () => snapshot,
    ...(models === undefined ? {} : {
      models: { editable: true, list: async () => inventory, setEnabled: async () => snapshot, ...models },
    }),
  };
  const router = createPelenRouter({ aiSettings: createAiSettingsTrpcRouter({ service }) });
  const handler = createPelenFetchHandler({
    router, endpoint: "/api/trpc", createContext: (): UserCtx => ({ userId: "alice" }),
  });
  const client = createPelenClient<typeof router>({
    url: "http://local/api/trpc",
    fetch: (input, init) => handler(new Request(input, init)),
  });
  return trpcAiSettingsClient(client);
}

describe("AI model settings RPC", () => {
  it("validates model settings and strict writes", () => {
    expect(AiModelSettingsSchema.parse(modelSettings)).toEqual(modelSettings);
    expect(AiSettingsSnapshotSchema.parse(snapshot).modelSettings).toEqual(modelSettings);
    expect(AiModelEnabledWriteSchema.safeParse(write).success).toBe(true);
    for (const bad of [
      { ...write, extra: 1 }, { ...write, provider: " alpha" }, { ...write, enabled: "no" }, { provider: "alpha" },
    ]) {
      expect(AiModelEnabledWriteSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("lists, refreshes and updates models", async () => {
    const list = vi.fn<AiModelsService<UserCtx>["list"]>(async () => inventory);
    const setEnabled = vi.fn<AiModelsService<UserCtx>["setEnabled"]>(async () => snapshot);
    const ai = stack({ list, setEnabled });
    expect(await ai.models!.list("alpha")).toEqual(inventory);
    await ai.models!.refresh("alpha");
    expect(list.mock.calls.map((call) => call[2]?.refresh === true)).toEqual([false, true]);
    expect((await ai.models!.setEnabled(write)).modelSettings).toEqual(modelSettings);
    expect(setEnabled).toHaveBeenCalledWith({ userId: "alice" }, write, expect.any(AbortSignal));
  });

  it("answers NOT_FOUND when unavailable or read-only", async () => {
    await expect(stack().models!.list("alpha")).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    const readOnly = stack({ editable: false });
    await expect(readOnly.models!.list("alpha")).resolves.toEqual(inventory);
    await expect(readOnly.models!.setEnabled(write)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it.each([
    ["model_in_use", 409, "CONFLICT"],
    ["model_disabled", 400, "BAD_REQUEST"],
    ["unavailable", 503, "SERVICE_UNAVAILABLE"],
  ] as const)("maps %s", async (code, status, expected) => {
    const fail = async () => { throw new AiSettingsError(code, "Safe message.", status, new Error("sk-SECRET")); };
    const ai = stack({ setEnabled: fail }, fail);
    for (const call of [ai.models!.setEnabled(write), ai.save({ provider: "alpha", model: "alpha-live" })]) {
      await expect(call).rejects.toMatchObject({ message: "Safe message.", data: { code: expected } });
    }
  });

  it("forwards signals and omits models for legacy clients", async () => {
    const legacy = {
      get: { query: async () => snapshot },
      setOverride: { mutate: async () => snapshot },
      resetOverride: { mutate: async () => snapshot },
    };
    const models = {
      list: { query: vi.fn(async () => inventory) },
      refresh: { mutate: vi.fn(async () => inventory) },
      setEnabled: { mutate: vi.fn(async () => snapshot) },
    };
    const client: AiSettingsTrpcClientLike = { aiSettings: { ...legacy, models } };
    const ai = trpcAiSettingsClient(client);
    const { signal } = new AbortController();
    await ai.models!.list("alpha", signal);
    await ai.models!.refresh("alpha", signal);
    await ai.models!.setEnabled(write, signal);
    expect(models.list.query).toHaveBeenCalledWith({ provider: "alpha" }, { signal });
    expect(models.refresh.mutate).toHaveBeenCalledWith({ provider: "alpha" }, { signal });
    expect(models.setEnabled.mutate).toHaveBeenCalledWith(write, { signal });
    expect(trpcAiSettingsClient({ aiSettings: legacy }).models).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run red**

```bash
npx vitest run --project node tests/rpc/ai-models.test.ts
```

- [ ] **Step 3: Implement**

`src/rpc/schemas.ts`, after `AiProviderModelsInputSchema` (import the three protocol types):

```ts
/** Zod v4 schema for an {@link AiModelInUse}. */
export const AiModelInUseSchema = AiModelOverrideSchema.extend({
  usedBy: z.enum(["override", "ladder"]),
}) satisfies z.ZodType<AiModelInUse>;

/** Zod v4 schema for {@link AiModelSettings}. */
export const AiModelSettingsSchema = z.object({
  editable: z.boolean(),
  disabled: z.array(AiModelOverrideSchema).readonly(),
  inUse: z.array(AiModelInUseSchema).readonly(),
}) satisfies z.ZodType<AiModelSettings, AiModelSettings>;

/** Zod v4 schema for an {@link AiModelEnabledWrite} payload with strict keys and trimmed IDs. */
export const AiModelEnabledWriteSchema = z.strictObject({
  provider: trimmedLadderId,
  model: trimmedLadderId,
  enabled: z.boolean(),
}) satisfies z.ZodType<AiModelEnabledWrite, AiModelEnabledWrite>;
```

Add `modelSettings: AiModelSettingsSchema.optional(),` to `AiSettingsSnapshotSchema`, and export the three schemas from `src/rpc/index.ts`.

`src/rpc/types.ts`, inside `aiSettings` after `ladder`:

```ts
    /** Optional nested sub-client for discovering Eligible Models and changing Disabled Models. */
    models?: {
      /** Query procedure listing Eligible Models for one provider. */
      list: {
        /** Resolves to the Eligible Models and discovery metadata for `input.provider`. */
        query(input: { provider: string }, opts?: TrpcCallOptions): Promise<AiProviderModels>;
      };
      /** Mutation procedure refreshing Eligible Models for one provider. */
      refresh: {
        /** Refreshes live model discovery for `input.provider`. */
        mutate(input: { provider: string }, opts?: TrpcCallOptions): Promise<AiProviderModels>;
      };
      /** Mutation procedure enabling or disabling one model. */
      setEnabled: {
        /** Saves the change and resolves to the updated {@link AiSettingsSnapshot}. */
        mutate(input: AiModelEnabledWrite, opts?: TrpcCallOptions): Promise<AiSettingsSnapshot>;
      };
    };
```

`src/rpc/client.ts`, before `return result` (and mention `models` in the TSDoc):

```ts
  if (client.aiSettings.models !== undefined) {
    const modelsProc = client.aiSettings.models;
    result.models = {
      list(provider: string, signal?: AbortSignal) {
        return modelsProc.list.query({ provider }, signal ? { signal } : undefined);
      },
      refresh(provider: string, signal?: AbortSignal) {
        return modelsProc.refresh.mutate({ provider }, signal ? { signal } : undefined);
      },
      setEnabled(input: AiModelEnabledWrite, signal?: AbortSignal) {
        return modelsProc.setEnabled.mutate(input, signal ? { signal } : undefined);
      },
    };
  }
```

`src/rpc/server/routers/ai-settings.ts`: map `conflict` and `model_in_use` to `CONFLICT`. Change `setOverride` to `async ({ ctx, input, signal })` and pass `signal`. Add the helper and sub-router, and update the TSDoc procedure and error lists:

```ts
const MODELS_NOT_AVAILABLE_MESSAGE = "AI Settings model management is unavailable.";

function requireModelsService<Ctx>(service: AiSettingsService<Ctx>, write = false) {
  if (service.models === undefined || (write && !service.models.editable)) {
    throw new TRPCError({ code: "NOT_FOUND", message: MODELS_NOT_AVAILABLE_MESSAGE });
  }
  return service.models;
}
```

```ts
    models: t.router({
      list: t.procedure
        .input(AiProviderModelsInputSchema)
        .output(AiProviderModelsSchema)
        .query(async ({ ctx, input, signal }) => {
          try {
            const models = requireModelsService(opts.service);
            return await models.list(resolveServiceContext<Ctx>(ctx), input.provider, { signal });
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      refresh: t.procedure
        .input(AiProviderModelsInputSchema)
        .output(AiProviderModelsSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const models = requireModelsService(opts.service);
            return await models.list(resolveServiceContext<Ctx>(ctx), input.provider, { refresh: true, signal });
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      setEnabled: t.procedure
        .input(AiModelEnabledWriteSchema)
        .output(AiSettingsSnapshotSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const models = requireModelsService(opts.service, true);
            return await models.setEnabled(resolveServiceContext<Ctx>(ctx), input, signal);
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),
    }),
```

- [ ] **Step 4: Run green**

```bash
npx vitest run --project node tests/rpc tests/boundaries.test.ts
npm run typecheck
```

- [ ] **Step 5: Commit**

```bash
git add src/rpc tests/rpc/ai-models.test.ts
git commit -m "feat(rpc): expose model discovery and disabled models over tRPC"
```

---

## Task 6: Shared UI model state (implementer-deep)

**Files:**
- Create: `src/ui/ai/discovery-labels.ts`, `src/ui/ai/merge-models.ts`, `src/ui/ai/create-models-controller.ts`
- Modify: `src/ui/ai/validate-snapshot.ts`, `src/ui/ai/create-ai-settings.ts`, `src/ui/ai/fallback-ladder-editor.tsx` (label imports only), `src/ui/index.ts`
- Test: create `tests/ui/ai-settings-models.test.tsx`

**Invariants:**
- The snapshot signal always holds the raw server value. Optimistic toggles are an overlay, so rollback means dropping the overlay entry. With no overlay, the raw object itself is returned.
- A toggle response never changes `committedWriteSeq`; otherwise an overlapping override save would discard its own result.
- The controller works without a reactive owner, so it uses plain functions instead of `createMemo`.

- [ ] **Step 1: Write the failing test**

Create `tests/ui/ai-settings-models.test.tsx`:

```tsx
import { createRoot } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import type {
  AiModelsClient, AiProviderModels, AiSettingsClient, AiSettingsSnapshot,
} from "../../src/chat/index.js";
import { createAiSettings, type CreateAiSettingsOptions } from "../../src/ui/ai/create-ai-settings.js";
import { keepOrder, routeKey, selectableModels } from "../../src/ui/ai/merge-models.js";
import { isAiSettingsSnapshot } from "../../src/ui/ai/validate-snapshot.js";
import { defaultsSnapshot } from "./fixtures/ai-settings.js";

const mini = { provider: "openai", model: "gpt-mini" };
const managed: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  modelSettings: {
    editable: true, disabled: [], inUse: [{ provider: "anthropic", model: "claude-x", usedBy: "ladder" }],
  },
};
const withDisabled = (disabled: { provider: string; model: string }[]): AiSettingsSnapshot => ({
  ...managed,
  catalog: managed.catalog.filter((row) => !disabled.some((item) => routeKey(item) === routeKey(row))),
  modelSettings: { ...managed.modelSettings!, disabled },
});
const inventory = (provider: string, ...ids: string[]): AiProviderModels => ({
  provider, issues: [], checkedAt: "2026-12-23T10:00:00.000Z",
  models: ids.map((model) => ({ provider, model, capabilities: [], source: "live" })),
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function setup(models: Partial<AiModelsClient> = {}, client: Partial<AiSettingsClient> = {}) {
  const get = vi.fn(async () => managed);
  const settings = createRoot(() => createAiSettings({
    client: {
      get, save: async () => managed, reset: async () => managed,
      models: {
        list: async (provider) => inventory(provider),
        refresh: async (provider) => inventory(provider),
        setEnabled: async () => managed,
        ...models,
      },
      ...client,
    },
  }));
  return { settings, get };
}

describe("model helpers", () => {
  it("merges discovery after the catalog, annotates sources and hides Disabled Models", () => {
    const rows = selectableModels(withDisabled([mini]), (provider) => ({
      loading: false, refreshing: false, failed: false,
      ...(provider === "openai" ? { result: inventory("openai", "gpt-x", "gpt-mini", "gpt-new") } : {}),
    }));
    expect(rows.map((row) => [row.model, row.source])).toEqual([
      ["claude-x", undefined], ["claude-sonnet", undefined], ["gpt-x", "live"],
      ["deepseek-v4", undefined], ["gpt-new", "live"],
    ]);
  });

  it("keeps known rows in place when a provider answers late", () => {
    const [a, b, c] = ["a", "b", "c"].map((model) => ({ provider: "p", model }));
    expect(keepOrder([routeKey(a!), routeKey(c!)], [a!, b!, c!])).toEqual([a, c, b]);
  });

  it.each([
    { editable: "yes", disabled: [], inUse: [] },
    { editable: true, disabled: [{ provider: "openai" }], inUse: [] },
    { editable: true, disabled: [], inUse: [{ ...mini, usedBy: "chat" }] },
  ])("rejects malformed modelSettings %j", (modelSettings) => {
    expect(isAiSettingsSnapshot({ ...managed, modelSettings })).toBe(false);
    expect(isAiSettingsSnapshot(managed)).toBe(true);
  });
});

describe("controller.models", () => {
  it("is absent when the client has no models transport", () => {
    expect(setup({}, { models: undefined }).settings.models).toBeUndefined();
  });

  it("loads each provider once and keeps results when a refresh fails", async () => {
    const list = vi.fn(async (provider: string) => inventory(provider, "one"));
    const refresh = vi.fn(async (): Promise<AiProviderModels> => { throw new Error("down"); });
    const { settings } = setup({ list, refresh });
    settings.models!.ensure(["openai", "anthropic"]);
    settings.models!.ensure(["openai"]);
    expect(settings.models!.entry("openai").loading).toBe(true);
    await vi.waitFor(() => expect(settings.models!.entry("openai").result?.models).toHaveLength(1));
    expect(list).toHaveBeenCalledTimes(2);
    await settings.models!.refresh("openai");
    expect(settings.models!.entry("openai")).toMatchObject({ failed: true, refreshing: false });
    expect(settings.models!.entry("openai").result?.models).toHaveLength(1);
  });

  it("applies a change optimistically and commits the server snapshot", async () => {
    const response = deferred<AiSettingsSnapshot>();
    const { settings } = setup({ setEnabled: () => response.promise });
    await settings.refresh();
    const done = settings.models!.setEnabled({ ...mini, enabled: false });
    expect(settings.models!.pending(mini)).toBe(true);
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([mini]);
    expect(settings.snapshot()?.catalog.some((row) => row.model === "gpt-mini")).toBe(false);
    expect(settings.snapshot()?.quickPicks.some((row) => row.model === "gpt-mini")).toBe(false);
    response.resolve(withDisabled([mini]));
    expect(await done).toBe(true);
    expect(settings.models!.pending(mini)).toBe(false);
    expect(settings.snapshot()).toEqual(withDisabled([mini]));
  });

  it("sends changes one at a time in click order", async () => {
    const first = deferred<AiSettingsSnapshot>();
    const setEnabled = vi.fn<AiModelsClient["setEnabled"]>()
      .mockReturnValueOnce(first.promise).mockResolvedValueOnce(managed);
    const { settings } = setup({ setEnabled });
    await settings.refresh();
    const a = settings.models!.setEnabled({ ...mini, enabled: false });
    const b = settings.models!.setEnabled({ ...mini, enabled: true });
    await vi.waitFor(() => expect(setEnabled).toHaveBeenCalledTimes(1));
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([]);
    first.resolve(withDisabled([mini]));
    await Promise.all([a, b]);
    expect(setEnabled.mock.calls.map(([input]) => input.enabled)).toEqual([false, true]);
  });

  it.each([
    [Object.assign(new Error("x"), { status: 409 }), "This model is in use. Change the active route first."],
    [Object.assign(new Error("x"), { data: { code: "CONFLICT" } }), "This model is in use. Change the active route first."],
    [new Error("raw sk-SECRET"), "Could not update this model. Try again."],
  ])("reverts a failed change, explains it and reloads once", async (error, message) => {
    const { settings, get } = setup({ setEnabled: async () => { throw error; } });
    await settings.refresh();
    expect(await settings.models!.setEnabled({ ...mini, enabled: false })).toBe(false);
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([]);
    expect(settings.models!.error("openai")).toBe(message);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(settings.error()).toBe(false);
  });

  it("keeps an overlapping override save and reconciles once", async () => {
    const response = deferred<AiSettingsSnapshot>();
    const pinned: AiSettingsSnapshot = {
      ...managed, source: "override",
      override: { provider: "openai", model: "gpt-x" }, effective: { provider: "openai", model: "gpt-x" },
    };
    const { settings, get } = setup({ setEnabled: () => response.promise }, { save: async () => pinned });
    await settings.refresh();
    const done = settings.models!.setEnabled({ ...mini, enabled: false });
    await settings.save({ provider: "openai", model: "gpt-x" });
    response.resolve(withDisabled([mini])); // Built before the override was saved.
    await done;
    expect(settings.snapshot()?.override).toEqual(pinned.override);
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([mini]);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it("uses the derived HTTP endpoint and clears the cache when the endpoint changes", async () => {
    const calls: string[] = [];
    const options = {
      endpoint: "/one/ai/settings",
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push(`${init?.method} ${String(input)}`);
        return Response.json(String(input).includes("/models") ? inventory("openai", "gpt-new") : managed);
      }) as typeof fetch,
    };
    const settings = createRoot(() => createAiSettings(options as CreateAiSettingsOptions));
    settings.models!.ensure(["openai"]);
    await vi.waitFor(() => expect(settings.models!.entry("openai").result).toBeDefined());
    options.endpoint = "/two/ai/settings";
    await settings.refresh();
    expect(settings.models!.entry("openai").result).toBeUndefined();
    expect(calls).toEqual(["GET /one/ai/settings/models?provider=openai", "GET /two/ai/settings"]);
  });
});
```

- [ ] **Step 2: Run red**

```bash
npx vitest run --project ui tests/ui/ai-settings-models.test.tsx
```

- [ ] **Step 3: Implement**

`src/ui/ai/discovery-labels.ts`: move `sourceLabels` and `issueMessages` verbatim out of `fallback-ladder-editor.tsx`, export both, and import them there.

`src/ui/ai/merge-models.ts`:

```ts
import type {
  AiCatalogModel,
  AiModelEnabledWrite,
  AiModelOverride,
  AiProviderModels,
  AiProviderModelSource,
  AiSettingsSnapshot,
} from "../../chat/index.js";

/** Catalog row annotated with its discovery source when a provider reported it. */
export type SelectableModel = AiCatalogModel & { source?: AiProviderModelSource };

export function routeKey({ provider, model }: AiModelOverride): string {
  return `${provider}\0${model}`;
}

/** Merges catalog rows with discovered models, without Disabled Models. */
export function selectableModels(
  snapshot: AiSettingsSnapshot,
  entryFor: (provider: string) => { result?: AiProviderModels },
): SelectableModel[] {
  const disabled = new Set(snapshot.modelSettings?.disabled.map(routeKey));
  const rows = new Map<string, SelectableModel>();
  for (const row of snapshot.catalog) rows.set(routeKey(row), row);
  for (const { id } of snapshot.providers) {
    for (const option of entryFor(id).result?.models ?? []) {
      const key = routeKey(option);
      const known = rows.get(key);
      rows.set(key, known === undefined ? option : { ...known, source: option.source });
    }
  }
  return [...rows].filter(([key]) => !disabled.has(key)).map(([, row]) => row);
}

/** Keeps rows that were already shown in place and appends new ones. */
export function keepOrder<T extends AiModelOverride>(previous: readonly string[], rows: readonly T[]): T[] {
  const rank = new Map(previous.map((key, index) => [key, index]));
  return rows
    .map((row, index) => ({ row, order: rank.get(routeKey(row)) ?? previous.length + index }))
    .sort((a, b) => a.order - b.order)
    .map(({ row }) => row);
}

/** Applies unconfirmed changes to a snapshot. Returns the same object when there are none. */
export function applyModelToggles(
  snapshot: AiSettingsSnapshot,
  toggles: ReadonlyMap<string, AiModelEnabledWrite>,
): AiSettingsSnapshot {
  if (snapshot.modelSettings === undefined || toggles.size === 0) return snapshot;
  const visible = (route: AiModelOverride): boolean => toggles.get(routeKey(route))?.enabled !== false;
  return {
    ...snapshot,
    catalog: snapshot.catalog.filter(visible),
    quickPicks: snapshot.quickPicks.filter(visible),
    modelSettings: {
      ...snapshot.modelSettings,
      disabled: [
        ...snapshot.modelSettings.disabled.filter((route) => !toggles.has(routeKey(route))),
        ...[...toggles.values()]
          .filter((toggle) => !toggle.enabled)
          .map(({ provider, model }) => ({ provider, model })),
      ],
    },
  };
}
```

`src/ui/ai/create-models-controller.ts`:

```ts
import { batch, createSignal, untrack } from "solid-js";
import type {
  AiModelEnabledWrite,
  AiModelOverride,
  AiModelsClient,
  AiProviderModels,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { applyModelToggles, routeKey } from "./merge-models.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Discovery state of one provider in an {@link AiModelsController}. */
export interface AiProviderDiscoveryState {
  /** Latest valid discovery result. */
  result?: AiProviderModels;
  /** Whether the first lookup is in flight. */
  loading: boolean;
  /** Whether a user-requested refresh is in flight. */
  refreshing: boolean;
  /** Whether the latest lookup failed. */
  failed: boolean;
}

/** Shared reactive model discovery cache and Disabled Model changes for AI Settings components. */
export interface AiModelsController {
  /** Reads the discovery state of `provider` reactively. */
  entry(provider: string): AiProviderDiscoveryState;
  /** Loads providers that have not been requested yet, in parallel. */
  ensure(providers: readonly string[]): void;
  /** Refreshes one provider; failures are reported through {@link AiModelsController.entry}. */
  refresh(provider: string): Promise<void>;
  /** Changes one model optimistically and resolves to whether the server accepted it. */
  setEnabled(input: AiModelEnabledWrite): Promise<boolean>;
  /** Whether a change to this model is waiting for the server. */
  pending(route: AiModelOverride): boolean;
  /** Message for the latest failed change of `provider`, if any. */
  error(provider: string): string | undefined;
}

/** Connects the controller to the state that owns the AI Settings Snapshot. */
export interface ModelsControllerHost {
  /** Returns the current transport, resetting the controller first if the target changed. */
  client(): AiModelsClient | undefined;
  snapshot(): AiSettingsSnapshot | undefined;
  /** Runs before a write and returns a version passed to `commit`. */
  begin(): number;
  commit(snapshot: AiSettingsSnapshot, version: number): void;
  /** Runs when the queue is empty; `failed` reports whether any write in it failed. */
  settled(failed: boolean): void;
}

export interface InternalModelsController extends AiModelsController {
  view(snapshot: AiSettingsSnapshot): AiSettingsSnapshot;
  busy(): boolean;
  reset(): void;
}

const IDLE: AiProviderDiscoveryState = Object.freeze({ loading: false, refreshing: false, failed: false });

function isConflict(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const { status, data } = cause as { status?: unknown; data?: { code?: unknown } };
  return status === 409 || data?.code === "CONFLICT";
}

function withEntry<V>(map: ReadonlyMap<string, V>, key: string, value: V | undefined): ReadonlyMap<string, V> {
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

export function createModelsController(host: ModelsControllerHost): InternalModelsController {
  const [entries, setEntries] = createSignal<ReadonlyMap<string, AiProviderDiscoveryState>>(new Map());
  const [toggles, setToggles] = createSignal<ReadonlyMap<string, AiModelEnabledWrite>>(new Map());
  const [errors, setErrors] = createSignal<ReadonlyMap<string, string>>(new Map());
  const lookups = new Map<string, { refresh: boolean; request: AbortController; done: Promise<void> }>();
  const writes = new Set<AbortController>();
  let generation = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let queued = 0;
  let failed = false;
  let cached: {
    raw: AiSettingsSnapshot;
    toggles: ReadonlyMap<string, AiModelEnabledWrite>;
    value: AiSettingsSnapshot;
  } | undefined;

  const load = (provider: string, refresh: boolean): Promise<void> => {
    const client = host.client();
    if (client === undefined) return Promise.resolve();
    const active = lookups.get(provider);
    if (active !== undefined && (active.refresh || !refresh)) return active.done;
    active?.request.abort();

    const run = generation;
    const previous = untrack(entries).get(provider)?.result;
    const lookup = { refresh, request: new AbortController(), done: Promise.resolve() };
    lookups.set(provider, lookup);
    setEntries((map) => withEntry(map, provider, {
      result: previous, loading: !refresh, refreshing: refresh, failed: false,
    }));
    lookup.done = (async () => {
      let next: AiProviderDiscoveryState;
      try {
        const { signal } = lookup.request;
        const result = await (refresh ? client.refresh(provider, signal) : client.list(provider, signal));
        if (!isAiProviderModels(result, provider)) throw new Error("Invalid provider models response.");
        next = { ...IDLE, result };
      } catch {
        next = { ...IDLE, result: previous, failed: true };
      }
      host.client();
      if (run !== generation || lookups.get(provider) !== lookup) return;
      lookups.delete(provider);
      setEntries((map) => withEntry(map, provider, next));
    })();
    return lookup.done;
  };

  const send = async (write: AiModelEnabledWrite, run: number): Promise<boolean> => {
    const client = host.client();
    if (run !== generation || client === undefined) return false;
    const key = routeKey(write);
    const request = new AbortController();
    writes.add(request);
    const version = host.begin();
    // A newer click on the same model keeps its own optimistic state.
    const settle = () => setToggles((map) => (map.get(key) === write ? withEntry(map, key, undefined) : map));
    let ok = false;
    try {
      const data = await client.setEnabled({ ...write }, request.signal);
      if (!isAiSettingsSnapshot(data)) throw new Error("Invalid AI settings response.");
      host.client();
      if (run !== generation) return false;
      batch(() => {
        host.commit(data, version);
        settle();
      });
      ok = true;
    } catch (cause) {
      host.client();
      if (run !== generation) return false;
      failed = true;
      batch(() => {
        settle();
        setErrors((map) => withEntry(map, write.provider, isConflict(cause)
          ? "This model is in use. Change the active route first."
          : "Could not update this model. Try again."));
      });
    } finally {
      writes.delete(request);
    }
    queued -= 1;
    if (queued === 0) {
      const anyFailed = failed;
      failed = false;
      host.settled(anyFailed);
    }
    return ok;
  };

  return {
    entry: (provider) => entries().get(provider) ?? IDLE,
    ensure: (providers) => untrack(() => {
      host.client();
      for (const provider of providers) {
        if (!entries().has(provider)) void load(provider, false);
      }
    }),
    refresh: (provider) => untrack(() => load(provider, true)),
    setEnabled: ({ provider, model, enabled }) => untrack(() => {
      if (host.client() === undefined || host.snapshot()?.modelSettings?.editable !== true) {
        return Promise.resolve(false);
      }
      const write = { provider, model, enabled };
      const run = generation;
      batch(() => {
        setToggles((map) => withEntry(map, routeKey(write), write));
        setErrors((map) => withEntry(map, provider, undefined));
      });
      queued += 1;
      const result = queue.then(() => send(write, run));
      queue = result.catch(() => false);
      return result;
    }),
    pending: (route) => toggles().has(routeKey(route)),
    error: (provider) => errors().get(provider),
    view(raw) {
      const current = toggles();
      if (cached === undefined || cached.raw !== raw || cached.toggles !== current) {
        cached = { raw, toggles: current, value: applyModelToggles(raw, current) };
      }
      return cached.value;
    },
    busy: () => queued > 0,
    reset() {
      generation += 1;
      queued = 0;
      failed = false;
      queue = Promise.resolve();
      const requests = [...[...lookups.values()].map(({ request }) => request), ...writes];
      lookups.clear();
      writes.clear();
      batch(() => {
        setEntries(new Map());
        setToggles(new Map());
        setErrors(new Map());
      });
      for (const request of requests) request.abort();
    },
  };
}
```

`src/ui/ai/validate-snapshot.ts`: add `isModelSettings` and check it in `isAiSettingsSnapshot` with `(value.modelSettings === undefined || isModelSettings(value.modelSettings)) &&`. Do not use `isRouteList`: it rejects repeated providers.

```ts
function isModelSettings(value: unknown): value is AiModelSettings {
  return (
    isRecord(value) &&
    typeof value.editable === "boolean" &&
    Array.isArray(value.disabled) &&
    value.disabled.every(isModelOverride) &&
    Array.isArray(value.inUse) &&
    value.inUse.every(
      (route: unknown) =>
        isRecord(route) && isModelOverride(route) && (route.usedBy === "override" || route.usedBy === "ladder"),
    )
  );
}
```

`src/ui/ai/create-ai-settings.ts`:

1. Add to the endpoint and API Base option variants, and `modelsEndpoint?: undefined;` ("Not used when requests go through the client.") to the client variant:

```ts
      /**
       * Endpoint override for model discovery and Disabled Model changes.
       * @default undefined — derives the URL from the AI Settings endpoint.
       */
      modelsEndpoint?: string;
```

2. Add to `AiSettingsController`:

```ts
  /**
   * Shared model discovery and Disabled Model changes when the transport supports them.
   * Use it only when the snapshot contains `modelSettings`.
   */
  readonly models?: AiModelsController;
```

3. `readTarget` also returns `models: client.models` and `providerModelsUrl: undefined` in client mode, or `models: undefined` and `providerModelsUrl: opts?.modelsEndpoint` otherwise. `syncTarget` compares both, and calls `models.reset()` and sets `reconcileNeeded = false` right after `abortRequests()`. `dispose` calls `models.reset()`. Change `readLadderJson`'s `signal` parameter to `AbortSignal | undefined`.

4. After `readSettingsSnapshot`, add:

```ts
  let ladderWrites = 0;
  let reconcileNeeded = false;

  const providerModelsUrl = (): string =>
    activeTarget.providerModelsUrl ?? aiSettingsModelsEndpoint(activeTarget.endpoint ?? "");
  // The models controller validates every response.
  const httpModels: AiModelsClient = {
    list: async (provider, signal) => (await readLadderJson(
      `${providerModelsUrl()}?provider=${encodeURIComponent(provider)}`,
      "GET", "Could not load provider models.", signal,
    )) as AiProviderModels,
    refresh: async (provider, signal) => (await readLadderJson(
      providerModelsUrl(), "POST", "Could not refresh provider models.", signal, { provider },
    )) as AiProviderModels,
    setEnabled: async (input, signal) => (await readLadderJson(
      providerModelsUrl(), "PUT", "Could not update the model.", signal, input,
    )) as AiSettingsSnapshot,
  };

  /** Reads the snapshot once, after every overlapping write has finished. */
  const settleReconcile = (): void => {
    if (disposed || !reconcileNeeded || ladderWrites > 0 || activeMutationController || models.busy()) return;
    reconcileNeeded = false;
    const target = syncTarget();
    abortGet();
    const request = new AbortController();
    activeGetController = request;
    const version = snapshotVersion;
    void readSettingsSnapshot(target, request.signal)
      .then((data) => {
        syncTarget();
        if (activeGetController === request && version === snapshotVersion) commitReconciled(data);
      })
      .catch(() => {
        // The last confirmed snapshot stays visible.
      })
      .finally(() => {
        if (activeGetController === request) activeGetController = undefined;
      });
  };

  const models = createModelsController({
    client() {
      const target = syncTarget();
      if (disposed) return undefined;
      return target.client === undefined ? httpModels : target.models;
    },
    snapshot,
    begin() {
      abortGet();
      setLoading(false);
      return snapshotVersion;
    },
    commit(data, version) {
      const current = snapshot();
      if (
        current === undefined ||
        (version === snapshotVersion && !activeMutationController && ladderWrites === 0)
      ) {
        commitReconciled(data);
        return;
      }
      // Another write overlapped, so take only the model state from this response.
      reconcileNeeded = true;
      commitReconciled({
        ...current,
        catalog: data.catalog,
        quickPicks: data.quickPicks,
        modelSettings: data.modelSettings,
      });
    },
    settled(failed) {
      reconcileNeeded ||= failed;
      settleReconcile();
    },
  });
```

5. In `ladder.save`, assign the existing `withLadderAbort(...)` promise to `pending` instead of returning it directly. This does not change the returned promise's timing:

```ts
      ladderWrites += 1;
      const settled = (): void => {
        ladderWrites -= 1;
        settleReconcile();
      };
      pending.then(settled, settled);
      return pending;
```

6. In `runMutate`'s `finally`, call `settleReconcile()` after `setSaving(false)`.

7. In the controller object, expose the overlaid snapshot and the getter. Internal code keeps reading the raw `snapshot`.

```ts
    snapshot: () => {
      const raw = snapshot();
      return raw === undefined ? undefined : models.view(raw);
    },
```

```ts
    get models() {
      const client = currentClient();
      return client === undefined || client.models !== undefined ? models : undefined;
    },
```

`src/ui/index.ts`: export `type AiModelsController` and `type AiProviderDiscoveryState` from `./ai/create-models-controller.js`.

- [ ] **Step 4: Run green**

```bash
npx vitest run --project ui tests/ui/ai-settings-models.test.tsx tests/ui/ai-settings.test.tsx tests/ui/fallback-ladder-editor.test.tsx
npm run typecheck
```

The existing request-count and overlapping-save tests must pass unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/ui tests/ui/ai-settings-models.test.tsx
git commit -m "feat(ui): add shared model discovery and disabled model state"
```

---

## Task 7: Model Manager and AI Settings components (implementer-deep)

**Files:**
- Create: `src/ui/ai/model-manager.tsx`
- Modify: `src/ui/ai/merge-models.ts`, `model-picker.tsx`, `fallback-ladder-editor.tsx`, `ai-settings-panel.tsx`, `src/ui/index.ts`
- Test: create `tests/ui/model-manager.test.tsx`; modify `tests/ui/ai-settings.test.tsx`, `tests/ui/fallback-ladder-editor.test.tsx`

**Accessibility rules:** Locked switches use `aria-disabled` and stay focusable. Only refresh completions and accepted changes are announced. Rows iterate over string keys, so late discovery never recreates a focused row.

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/model-manager.test.tsx`:

```tsx
import { render, screen, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiModelSettings, AiProviderModels } from "../../src/chat/index.js";
import type { AiModelsController, AiProviderDiscoveryState } from "../../src/ui/ai/create-models-controller.js";
import { ModelManager } from "../../src/ui/ai/model-manager.js";

const CHECKED_AT = "2026-12-23T10:00:00.000Z";
const providers = [
  { id: "openai", label: "OpenAI", state: "ready" as const },
  { id: "anthropic", label: "Anthropic", state: "ready" as const },
];
const inventory = (provider: string, models: string[]): AiProviderModels => ({
  provider, issues: [], checkedAt: CHECKED_AT,
  models: models.map((model) => ({ provider, model, capabilities: [], source: "live" })),
});
const settings: AiModelSettings = {
  editable: true,
  disabled: [{ provider: "openai", model: "gpt-retired" }],
  inUse: [
    { provider: "openai", model: "gpt-6-luna", usedBy: "override" },
    { provider: "openai", model: "gpt-6-luna", usedBy: "ladder" },
  ],
};

function setup(modelSettings = settings, patch: Partial<AiModelsController> = {}) {
  const [entries, setEntries] = createSignal<Record<string, Partial<AiProviderDiscoveryState>>>({
    openai: { result: inventory("openai", ["gpt-6-luna", "gpt-6.2-sol"]) },
    anthropic: { result: inventory("anthropic", ["claude-sonnet-5-5"]) },
  });
  const models: AiModelsController = {
    entry: (id) => ({ loading: false, refreshing: false, failed: false, ...entries()[id] }),
    ensure: vi.fn(),
    refresh: vi.fn(async () => {}),
    setEnabled: vi.fn(async () => true),
    pending: () => false,
    error: () => undefined,
    ...patch,
  };
  const view = render(() => (
    <ModelManager providers={providers} catalog={[]} modelSettings={modelSettings} models={models} />
  ));
  return { ...view, models, setEntries, user: userEvent.setup() };
}

describe("ModelManager", () => {
  it("lists discovered and saved models with enabled counts", async () => {
    const { container } = setup();
    const openai = screen.getByRole("region", { name: "OpenAI models" });
    expect(openai).toHaveTextContent("2 of 3 enabled");
    expect(within(openai).getByText("gpt-retired").closest("li")).toHaveTextContent("Saved");
    expect(within(openai).getByRole("time")).toHaveAttribute("datetime", CHECKED_AT);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("changes a model and announces the result", async () => {
    const { models, user } = setup();
    await user.click(screen.getByRole("switch", { name: "Enable gpt-6.2-sol from OpenAI" }));
    expect(models.setEnabled).toHaveBeenCalledWith({ provider: "openai", model: "gpt-6.2-sol", enabled: false });
    expect(await screen.findByText("gpt-6.2-sol disabled.")).toBeInTheDocument();
  });

  it("keeps an in-use switch focusable, explained and inert", async () => {
    const { models, user } = setup();
    const locked = screen.getByRole("switch", { name: "Enable gpt-6-luna from OpenAI" });
    expect(locked).toHaveAttribute("aria-disabled", "true");
    expect(locked).toHaveAccessibleDescription(
      "Used by the active model override. Used by the fallback ladder. Change the ladder first.",
    );
    locked.focus();
    expect(locked).toHaveFocus();
    await user.click(locked);
    await user.keyboard("{Enter}");
    expect(models.setEnabled).not.toHaveBeenCalled();
  });

  it("lets a disabled model that is in use be enabled again", async () => {
    const route = { provider: "openai", model: "gpt-6-luna" };
    const { models, user } = setup({ editable: true, disabled: [route], inUse: [{ ...route, usedBy: "ladder" }] });
    const control = screen.getByRole("switch", { name: "Enable gpt-6-luna from OpenAI" });
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(control.closest("li")).toHaveTextContent("Disabled");
    await user.click(control);
    expect(models.setEnabled).toHaveBeenCalledWith({ ...route, enabled: true });
  });

  it("searches, and reports a failed change inside its provider", async () => {
    const { user } = setup(settings, { error: (id) => (id === "openai" ? "Could not update this model. Try again." : undefined) });
    expect(within(screen.getByRole("region", { name: "OpenAI models" })).getByRole("alert"))
      .toHaveTextContent("Could not update this model. Try again.");
    await user.type(screen.getByLabelText("Search models"), "sonnet");
    expect(screen.getByText("claude-sonnet-5-5")).toBeInTheDocument();
    expect(screen.queryByText("gpt-6.2-sol")).not.toBeInTheDocument();
  });

  it("refreshes every shown provider and announces completion once", async () => {
    const { models, user } = setup();
    await user.click(screen.getByRole("button", { name: "Refresh models" }));
    expect(models.refresh).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Models refreshed.")).toBeInTheDocument();
  });

  it("hides switches but keeps the list focusable when read-only", async () => {
    const { container } = setup({ ...settings, editable: false });
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "OpenAI model list" })).toHaveAttribute("tabindex", "0");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps focus and row order when discovery finishes", () => {
    const { setEntries } = setup();
    const control = screen.getByRole("switch", { name: "Enable gpt-6.2-sol from OpenAI" });
    control.focus();
    setEntries({ openai: { result: inventory("openai", ["gpt-new", "gpt-6-luna", "gpt-6.2-sol"]) } });
    expect(control).toHaveFocus();
    const names = within(screen.getByRole("list", { name: "OpenAI model list" }))
      .getAllByRole("switch").map((item) => item.getAttribute("aria-label"));
    expect(names.at(-1)).toBe("Enable gpt-new from OpenAI");
  });
});
```

Append to `tests/ui/ai-settings.test.tsx`:

```tsx
describe("AI Settings live models", () => {
  const live = { provider: "openai", model: "gpt-new" };
  const managed: AiSettingsSnapshot = {
    ...defaultsSnapshot, modelSettings: { editable: true, disabled: [], inUse: [] },
  };
  const discovered = (provider: string): AiProviderModels => ({
    provider, issues: [], checkedAt: null,
    models: provider === "openai" ? [{ ...live, capabilities: [], source: "live" }] : [],
  });
  const clientFor = (snapshot: AiSettingsSnapshot) => ({
    get: vi.fn(async () => snapshot),
    save: vi.fn(async () => snapshot),
    reset: vi.fn(async () => snapshot),
    models: {
      list: vi.fn(async (provider: string) => discovered(provider)),
      refresh: vi.fn(async (provider: string) => discovered(provider)),
      setEnabled: vi.fn(async (): Promise<AiSettingsSnapshot> => ({
        ...managed, modelSettings: { editable: true, disabled: [live], inUse: [] },
      })),
    },
  });

  it("offers discovered models in the picker and hides them once disabled", async () => {
    const user = userEvent.setup();
    const client = clientFor(managed);
    render(() => <AiSettingsPanel client={client} />);
    const row = await screen.findByRole("button", { name: /gpt-new/ });
    expect(row).toHaveTextContent("Live");
    expect(client.models.list).toHaveBeenCalledTimes(managed.providers.length);
    await user.click(row);
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();

    await user.click(screen.getByRole("switch", { name: "Enable gpt-new from OpenAI" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /gpt-new/ })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Save Override" })).toBeDisabled();
  });

  it("does not probe models when the server omits modelSettings", async () => {
    const client = clientFor(defaultsSnapshot);
    render(() => <AiSettingsPanel client={client} />);
    await screen.findByText("Active AI Model");
    expect(client.models.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Models" })).not.toBeInTheDocument();
  });

  it("supports controlled snapshots through modelsClient and onModelsSaved", async () => {
    const user = userEvent.setup();
    const { models } = clientFor(managed);
    const [snapshot, setSnapshot] = createSignal(managed);
    render(() => <AiSettingsPanel snapshot={snapshot()} modelsClient={models} onModelsSaved={setSnapshot} />);
    const control = await screen.findByRole("switch", { name: "Enable gpt-new from OpenAI" });
    await user.click(control);
    await waitFor(() => expect(snapshot().modelSettings?.disabled).toEqual([live]));
    expect(control).toHaveAttribute("aria-checked", "false");
  });

  it("shows a quiet status while discovery is running", () => {
    render(() => (
      <ModelPicker catalog={[]} quickPicks={[]} current={null} source="defaults" discovering onSave={vi.fn()} onReset={vi.fn()} />
    ));
    expect(screen.getByText("Checking providers for new models…")).toBeInTheDocument();
  });
});
```

Append to `tests/ui/fallback-ladder-editor.test.tsx` (import `type AiModelsController` from `create-models-controller.js`):

```tsx
describe("FallbackLadderEditor shared models", () => {
  const shared = (): AiModelsController => ({
    entry: (provider) => ({ result: modelsFor(provider), loading: false, refreshing: false, failed: false }),
    ensure: vi.fn(), refresh: vi.fn(async () => {}), setEnabled: vi.fn(async () => true),
    pending: () => false, error: () => undefined,
  });
  const ladderClient = (): AiLadderClient => ({
    save: vi.fn(async () => snapshotFor(null)),
    models: vi.fn(async (provider) => modelsFor(provider)),
    refreshModels: vi.fn(async (provider) => modelsFor(provider)),
  });
  const setup = (disabled: AiModelOverride[]) => {
    const client = ladderClient();
    const models = shared();
    render(() => (
      <FallbackLadderEditor state={ladderState} providers={ladderProviders} activeOverride={null}
        client={client} models={models} disabled={disabled} />
    ));
    return { client, models, user: userEvent.setup() };
  };

  it("reads and refreshes through the shared cache and hides Disabled Models", async () => {
    const { client, models, user } = setup([{ provider: "anthropic", model: "claude-opus-5-5" }]);
    await user.click(screen.getByRole("button", { name: "Refresh models for Anthropic" }));
    expect(models.refresh).toHaveBeenCalledWith("anthropic");
    await user.click(screen.getByRole("button", { name: /Model for Anthropic/ }));
    expect(await screen.findByRole("option", { name: /claude-sonnet-5-5/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /claude-opus-5-5/ })).not.toBeInTheDocument();
    expect(client.models).not.toHaveBeenCalled();
    expect(client.refreshModels).not.toHaveBeenCalled();
  });

  it("adds a provider back with its first enabled model", async () => {
    const { client, user } = setup([{ provider: "openai", model: "gpt-6.2-sol" }]);
    await user.click(screen.getByRole("button", { name: "Remove OpenAI" }));
    await user.click(screen.getByRole("button", { name: "Add OpenAI" }));
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    expect(vi.mocked(client.save).mock.calls[0]?.[0].routes).toContainEqual({ provider: "openai", model: "gpt-6-luna" });
  });

  it("explains why a provider without enabled models cannot be added", async () => {
    const { user } = setup([{ provider: "opencode-go", model: "deepseek-v4.1-flash" }]);
    await user.click(screen.getByRole("button", { name: "Remove OpenCode Go" }));
    const add = screen.getByRole("button", { name: "Add OpenCode Go" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription("OpenCode Go has no enabled models. Enable one in Models first.");
  });
});
```

- [ ] **Step 2: Run red**

```bash
npx vitest run --project ui tests/ui/model-manager.test.tsx tests/ui/ai-settings.test.tsx tests/ui/fallback-ladder-editor.test.tsx
```

- [ ] **Step 3: Implement**

Append to `src/ui/ai/merge-models.ts` (import `AiModelSettings`):

```ts
/** Lists every model the Model Manager shows for a provider, including saved ones discovery no longer returns. */
export function managedModels(
  provider: string,
  catalog: readonly AiCatalogModel[],
  settings: AiModelSettings,
  result: AiProviderModels | undefined,
): SelectableModel[] {
  const rows = new Map<string, SelectableModel>();
  const add = (row: SelectableModel): void => {
    if (row.provider === provider && !rows.has(routeKey(row))) rows.set(routeKey(row), row);
  };
  for (const row of result?.models ?? []) add(row);
  for (const row of catalog) add({ ...row, source: "catalog" });
  for (const route of [...settings.disabled, ...settings.inUse]) {
    add({ provider: route.provider, model: route.model, capabilities: [], source: "saved" });
  }
  return [...rows.values()];
}
```

Create `src/ui/ai/model-manager.tsx`:

```tsx
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js";
import type { AiCatalogModel, AiModelSettings, AiProviderStatus } from "../../chat/index.js";
import { cn } from "../cn.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../primitives/card.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Select } from "../primitives/select.js";
import type { AiModelsController } from "./create-models-controller.js";
import { issueMessages, sourceLabels } from "./discovery-labels.js";
import { keepOrder, managedModels, routeKey, type SelectableModel } from "./merge-models.js";
import { formatCooldownTime } from "./provider-status-list.js";

/** Props for {@link ModelManager}. */
export interface ModelManagerProps {
  /** Registered providers, in display order. */
  providers: readonly AiProviderStatus[];
  /** Selectable models from the AI Settings Snapshot. */
  catalog: readonly AiCatalogModel[];
  /** Disabled Models, in-use Routes and whether changes can be saved. */
  modelSettings: AiModelSettings;
  /** Shared model discovery and change controller. */
  models: AiModelsController;
  /** Additional classes merged onto the card. */
  class?: string;
}

const ALL_PROVIDERS = "*";
const usedByReasons = {
  override: "Used by the active model override.",
  ladder: "Used by the fallback ladder. Change the ladder first.",
} as const;

interface ProviderSectionProps extends Omit<ModelManagerProps, "providers" | "class"> {
  provider: string;
  name: string;
  query: string;
  announce(message: string): void;
}

function ProviderSection(props: ProviderSectionProps): JSX.Element {
  const entry = () => props.models.entry(props.provider);
  const rows = createMemo<SelectableModel[]>(
    (previous) => keepOrder(
      previous.map(routeKey),
      managedModels(props.provider, props.catalog, props.modelSettings, entry().result),
    ),
    [],
  );
  const byKey = createMemo(() => new Map(rows().map((row) => [routeKey(row), row])));
  const disabled = createMemo(() => new Set(props.modelSettings.disabled.map(routeKey)));
  const shown = createMemo(() => {
    const needle = props.query.trim().toLowerCase();
    return rows()
      .filter((row) => [props.name, row.provider, row.model, row.label ?? ""]
        .some((text) => text.toLowerCase().includes(needle)))
      .map(routeKey);
  });
  const enabledCount = () => rows().filter((row) => !disabled().has(routeKey(row))).length;

  return (
    <section aria-label={`${props.name} models`} class="grid min-w-0 gap-2">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span class="text-sm font-medium text-foreground">{props.name}</span>
        <span class="text-xs text-muted-foreground">
          {`${enabledCount()} of ${rows().length} enabled`}
          <Show when={entry().result?.checkedAt}>
            {(checkedAt) => (
              <> · Last checked <time datetime={checkedAt()}>{formatCooldownTime(checkedAt())}</time></>
            )}
          </Show>
        </span>
      </div>
      <Show when={entry().loading}>
        <p class="text-xs text-muted-foreground">Loading models…</p>
      </Show>
      <Show when={entry().failed}>
        <p class="text-xs text-muted-foreground">{issueMessages.unavailable}</p>
      </Show>
      <For each={entry().result?.issues}>
        {(issue) => <p class="text-xs text-muted-foreground">{issueMessages[issue]}</p>}
      </For>
      <Show when={props.models.error(props.provider)}>
        {(message) => (
          <p role="alert" class="rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
            {message()}
          </p>
        )}
      </Show>
      <Show
        when={shown().length > 0}
        fallback={<p class="text-sm text-muted-foreground">No models match</p>}
      >
        <ul
          role="list"
          aria-label={`${props.name} model list`}
          tabIndex={props.modelSettings.editable ? undefined : 0}
          class="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring"
        >
          <For each={shown()}>
            {(key) => (
              <Show when={byKey().get(key)}>
                {(row) => {
                  const reasonId = createUniqueId();
                  const enabled = () => !disabled().has(key);
                  const reason = () => props.modelSettings.inUse
                    .filter((route) => routeKey(route) === key)
                    .map((route) => usedByReasons[route.usedBy])
                    .join(" ");
                  const locked = () => enabled() && reason() !== "";
                  const toggle = async (): Promise<void> => {
                    if (locked()) return;
                    const { provider, model } = row();
                    const next = !enabled();
                    if (await props.models.setEnabled({ provider, model, enabled: next })) {
                      props.announce(`${model} ${next ? "enabled" : "disabled"}.`);
                    }
                  };
                  return (
                    <li class="flex items-center justify-between gap-3 px-3 py-2">
                      <div class="grid min-w-0 gap-1">
                        <Show when={row().label}>
                          {(label) => <span class="text-sm font-medium text-foreground">{label()}</span>}
                        </Show>
                        <span class="break-all font-mono text-xs text-foreground">{row().model}</span>
                        <div class="flex flex-wrap gap-1 empty:hidden">
                          <Show when={row().source}>
                            {(source) => <Badge variant="outline">{sourceLabels[source()]}</Badge>}
                          </Show>
                          <Show when={reason()}><Badge variant="secondary">In use</Badge></Show>
                          <Show when={!enabled()}><Badge variant="outline">Disabled</Badge></Show>
                        </div>
                        <Show when={reason()}>
                          <span id={reasonId} class="text-xs text-muted-foreground">{reason()}</span>
                        </Show>
                      </div>
                      <Show when={props.modelSettings.editable}>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled() ? "true" : "false"}
                          aria-disabled={locked() ? "true" : undefined}
                          aria-busy={props.models.pending(row()) ? "true" : undefined}
                          aria-describedby={reason() ? reasonId : undefined}
                          aria-label={`Enable ${row().model} from ${props.name}`}
                          onClick={() => void toggle()}
                          class={cn(
                            "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md",
                            "focus-visible:outline-2 focus-visible:outline-ring",
                            locked() && "cursor-not-allowed opacity-60",
                          )}
                        >
                          <span
                            aria-hidden="true"
                            class={cn(
                              "inline-flex h-5 w-9 items-center rounded-full border-2 border-transparent transition-colors motion-reduce:transition-none",
                              enabled() ? "bg-primary" : "bg-input",
                            )}
                          >
                            <span
                              class={cn(
                                "size-4 rounded-full bg-background shadow-sm transition-transform motion-reduce:transition-none",
                                enabled() && "translate-x-4",
                              )}
                            />
                          </span>
                        </button>
                      </Show>
                    </li>
                  );
                }}
              </Show>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}

/**
 * Model Manager: lists the Eligible Models of every provider and lets users choose which can be selected.
 *
 * @remarks Models in use cannot be disabled until the active route changes. Switches are hidden
 * when `modelSettings.editable` is `false`.
 * @example
 * ```tsx
 * import { createAiSettings, ModelManager } from "@pelen/kit/ui";
 * import { Show } from "solid-js";
 *
 * export function Models() {
 *   const settings = createAiSettings({ apiBase: "/api" });
 *   void settings.refresh().then(() => {
 *     settings.models?.ensure(settings.snapshot()?.providers.map((provider) => provider.id) ?? []);
 *   });
 *   return (
 *     <Show when={settings.snapshot()?.modelSettings}>
 *       {(modelSettings) => (
 *         <ModelManager
 *           providers={settings.snapshot()?.providers ?? []}
 *           catalog={settings.snapshot()?.catalog ?? []}
 *           modelSettings={modelSettings()}
 *           models={settings.models!}
 *         />
 *       )}
 *     </Show>
 *   );
 * }
 * ```
 */
export function ModelManager(props: ModelManagerProps): JSX.Element {
  const searchId = createUniqueId();
  const [query, setQuery] = createSignal("");
  const [filter, setFilter] = createSignal(ALL_PROVIDERS);
  const [refreshing, setRefreshing] = createSignal(false);
  const [announcement, setAnnouncement] = createSignal("");
  let disposed = false;
  onCleanup(() => { disposed = true; });

  const nameOf = (id: string) => props.providers.find((provider) => provider.id === id)?.label ?? id;
  const shown = createMemo(() => props.providers
    .map((provider) => provider.id)
    .filter((id) => filter() === ALL_PROVIDERS || id === filter()));

  const refresh = async (): Promise<void> => {
    const ids = shown();
    setRefreshing(true);
    setAnnouncement("");
    await Promise.all(ids.map((id) => props.models.refresh(id)));
    if (disposed) return;
    setRefreshing(false);
    setAnnouncement(ids.some((id) => props.models.entry(id).failed)
      ? "Some providers could not be refreshed."
      : "Models refreshed.");
  };

  return (
    <Card class={props.class}>
      <CardHeader>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Models</CardTitle>
          <Button variant="outline" size="sm" loading={refreshing()} onClick={() => void refresh()}>
            Refresh models
          </Button>
        </div>
        <CardDescription>
          Choose which models can be selected. New models are enabled automatically.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid gap-5">
        <div class="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <div class="grid gap-2">
            <Label for={searchId}>Search models</Label>
            <Input id={searchId} type="text" placeholder="Filter by model or label…" value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)} />
          </div>
          <Select
            ariaLabel="Provider"
            value={filter()}
            onChange={setFilter}
            options={[
              { value: ALL_PROVIDERS, label: "All providers" },
              ...props.providers.map(({ id }) => ({ value: id, label: nameOf(id) })),
            ]}
          />
        </div>
        <For each={shown()}>
          {(id) => (
            <ProviderSection
              provider={id}
              name={nameOf(id)}
              query={query()}
              catalog={props.catalog}
              modelSettings={props.modelSettings}
              models={props.models}
              announce={setAnnouncement}
            />
          )}
        </For>
        <div class="sr-only" aria-live="polite">{announcement()}</div>
      </CardContent>
    </Card>
  );
}
```

If the picker and manager both render "Search models" inside the panel, existing panel tests that query that label must scope to the picker card. Do not rename either label.

`src/ui/ai/model-picker.tsx`:

- `catalog` becomes `readonly (AiCatalogModel & { source?: AiProviderModelSource })[]`. Add `/** Shows that providers are being checked for new models. */ discovering?: boolean;`.
- Clear a pending selection that disappears:

```tsx
  const available = createMemo(
    () => new Set([...props.catalog.map(routeKey), ...props.quickPicks.map(routeKey)]),
  );
  createEffect(on(available, (now, before) => {
    const pending = selected();
    if (pending === null || before === undefined || isSameModel(pending, props.current)) return;
    const key = routeKey(pending);
    if (!before.has(key) || now.has(key)) return;
    const current = props.current;
    setActivePickRef(null);
    setSelected(current ? { provider: current.provider, model: current.model } : null);
  }));
```

- Iterate keys and look rows up, keeping the existing `<li>` markup and replacing `item.` with `item().`:

```tsx
  const byKey = createMemo(() => new Map(props.catalog.map((item) => [routeKey(item), item])));
  const filteredKeys = createMemo(() => [...new Set(filteredCatalog().map(routeKey))]);
```

```tsx
            <For each={filteredKeys()}>
              {(key) => (
                <Show when={byKey().get(key)}>
                  {(item) => { /* existing row body, reading item() */ }}
                </Show>
              )}
            </For>
```

- Before the capability badges, render `<Show when={item().source}>{(source) => <Badge variant="outline">{sourceLabels[source()]}</Badge>}</Show>`. Add `break-all` to the model ID span.
- Below the list, render `<Show when={props.discovering}><p class="text-xs text-muted-foreground">Checking providers for new models…</p></Show>`. It has no live-region role, so background discovery is not announced.

`src/ui/ai/fallback-ladder-editor.tsx`:

- Add props:

```ts
  /** Shared model discovery; when omitted, models load on interaction through `client`. */
  models?: AiModelsController;
  /** Disabled Models hidden from the model choices. */
  disabled?: readonly AiModelOverride[];
```

- Read both sources through one accessor, and return early in `loadModels`:

```tsx
  const isDisabled = (route: AiModelOverride) =>
    props.disabled?.some((item) => routeKey(item) === routeKey(route)) ?? false;
  const discoveryFor = (provider: string) => {
    if (props.models) return props.models.entry(provider);
    const local = discovery().get(provider);
    return {
      result: local?.result,
      loading: local?.request !== undefined && !local.refreshing,
      refreshing: local?.refreshing ?? false,
      failed: local?.failed ?? false,
    };
  };
```

```tsx
    if (props.models) {
      if (refresh) void props.models.refresh(provider);
      else props.models.ensure([provider]);
      return;
    }
```

- In the row, `info` becomes `() => discoveryFor(provider)`. The loading line uses `info().loading`; other uses drop the optional chaining on `info()`. Source lookup keeps reading the unfiltered list. Options filter it:

```tsx
                const items = models()
                  .filter((option) =>
                    option.model === model() || option.model === savedModel() || !isDisabled(option))
                  .map((option) => ({
                    value: option.model,
                    label: option.label ?? option.model,
                    icon: <Badge variant="outline">{sourceLabels[option.source]}</Badge>,
                  }));
```

- Add back:

```tsx
  const addBackRoute = (route: AiModelOverride): AiModelOverride | undefined => {
    if (!isDisabled(route)) return route;
    const option = discoveryFor(route.provider).result?.models.find((item) => !isDisabled(item));
    return option && { provider: option.provider, model: option.model };
  };
  createEffect(() => {
    for (const route of removed()) {
      if (isDisabled(route)) untrack(() => void loadModels(route.provider));
    }
  });
```

```tsx
              <For each={removed()}>
                {(route) => {
                  const noteId = createUniqueId();
                  const blocked = () => addBackRoute(route) === undefined;
                  return (
                    <>
                      <Button variant="outline" size="sm" disabled={saving() || blocked()}
                        aria-describedby={blocked() ? noteId : undefined}
                        onClick={() => {
                          const next = addBackRoute(route);
                          if (next) edit([...draft(), next]);
                        }}>Add {providerName(route.provider)}</Button>
                      <Show when={blocked()}>
                        <span id={noteId} class="text-xs text-muted-foreground">
                          {discoveryFor(route.provider).loading
                            ? "Loading models…"
                            : `${providerName(route.provider)} has no enabled models. Enable one in Models first.`}
                        </span>
                      </Show>
                    </>
                  );
                }}
              </For>
```

`src/ui/ai/ai-settings-panel.tsx`:

- Add props:

```ts
  /** Model discovery and Disabled Model transport used with a controlled snapshot. */
  modelsClient?: AiModelsClient;
  /** Called with the updated controlled snapshot after a model is enabled or disabled. */
  onModelsSaved?: (snapshot: AiSettingsSnapshot) => void;
```

- Create the controlled-mode controller, after `handleRefresh`:

```tsx
  const controlledModels = createModelsController({
    client: () => (disposed ? undefined : props.modelsClient),
    snapshot: () => props.snapshot,
    begin: () => 0,
    commit: (snapshot) => props.onModelsSaved?.(snapshot),
    settled: (failed) => { if (failed) void handleRefresh(); },
  });
  createEffect(on(() => props.modelsClient, () => controlledModels.reset(), { defer: true }));
  onCleanup(() => controlledModels.reset());

  const activeModels = (): AiModelsController | undefined => {
    if (activeSnapshot()?.modelSettings === undefined) return undefined;
    const ctrl = controller();
    return ctrl ? ctrl.models : props.modelsClient && controlledModels;
  };
  createEffect(() => {
    activeModels()?.ensure(activeSnapshot()?.providers.map((provider) => provider.id) ?? []);
  });
  const pickerCatalog = createMemo<SelectableModel[]>((previous) => {
    const snapshot = activeSnapshot();
    const models = activeModels();
    if (snapshot === undefined) return [];
    if (models === undefined) return snapshot.catalog;
    return keepOrder(previous.map(routeKey), selectableModels(snapshot, (id) => models.entry(id)));
  }, []);
  const discovering = () =>
    activeSnapshot()?.providers.some((provider) => activeModels()?.entry(provider.id).loading) ?? false;
```

- `activeSnapshot` returns `controlledModels.view(props.snapshot)` in controlled mode. It is only called after `controlledModels` is initialized; if the compiler reports use before assignment, move the controller above it.
- Pass `catalog={pickerCatalog()}` and `discovering={discovering()}` to `ModelPicker`, and `models={activeModels()}` and `disabled={snap().modelSettings?.disabled}` to `FallbackLadderEditor`.
- Between the Ladder and Providers cards:

```tsx
                <Show when={activeModels()}>
                  {(models) => (
                    <Show when={snap().modelSettings}>
                      {(modelSettings) => (
                        <ModelManager
                          providers={snap().providers}
                          catalog={snap().catalog}
                          modelSettings={modelSettings()}
                          models={models()}
                        />
                      )}
                    </Show>
                  )}
                </Show>
```

- Mention {@link ModelManager} in the panel's TSDoc.

`src/ui/index.ts`: `export { ModelManager, type ModelManagerProps } from "./ai/model-manager.js";`

- [ ] **Step 4: Run green**

```bash
npx vitest run --project ui
npm run typecheck && npm run lint
```

- [ ] **Step 5: Commit**

```bash
git add src/ui tests/ui
git commit -m "feat(ui): add ModelManager and live models across AI settings"
```

---

## Task 8: Demo persistence and journeys (implementer)

**Files:**
- Modify: `demo/server/db/database.ts`, `demo/server/db/pelen-stores.ts`, `demo/server/app.ts`, `demo/server/ai/local-provider.ts`
- Test: `tests/integration/demo-stores.test.ts`, `tests/e2e/settings.e2e.ts`

**Skills:** `pelen-demo-data`, `pelen-demo-e2e`. **Seams preserved:** Disabled Model Store, Offline Mode, zero tests in `demo/`.

- [ ] **Step 1: Write the failing tests**

In `tests/integration/demo-stores.test.ts`, import `createSqliteDisabledModelStore` and add to `kit store seams`:

```ts
  it("keeps Disabled Models per principal across a reopen", async () => {
    const route = { provider: "a", model: "b" };
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>) =>
      createSqliteDisabledModelStore<{ user: string }>(db, { principal: (ctx) => ctx.user });
    await session(async (db) => {
      await storeOf(db).setDisabled({ user: "alice" }, route, true);
      await storeOf(db).setDisabled({ user: "alice" }, route, true);
    });
    await session(async (db) => {
      expect(await storeOf(db).list({ user: "alice" })).toEqual([route]);
      expect(await storeOf(db).list({ user: "bob" })).toEqual([]);
      await storeOf(db).setDisabled({ user: "alice" }, route, false);
    });
    expect(await session((db) => storeOf(db).list({ user: "alice" }))).toEqual([]);
  });

  it("adds Disabled Models to a database created before the table existed", async () => {
    const override = { provider: "a", model: "b" };
    await session((db) => createSqliteOverrideStore<undefined>(db).setOverride(undefined, override));
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE ai_disabled_models");
    raw.close();
    await session(async (db) => {
      const store = createSqliteDisabledModelStore<undefined>(db);
      expect(await store.list(undefined)).toEqual([]);
      await store.setDisabled(undefined, override, true);
      expect(await store.list(undefined)).toEqual([override]);
      expect(createSqliteOverrideStore<undefined>(db).getOverride(undefined)).toEqual(override);
      expect(createTodoRepo(db).listTodos()).toHaveLength(12);
    });
  });
```

If `PrincipalOptions` uses a different member name than `principal`, use that name here.

Append to `tests/e2e/settings.e2e.ts`:

```ts
test("pins a live model, then disables and re-enables it", async ({ page, open, restart, checkA11y }) => {
  const row = page.getByRole("button", { name: /pelenloth-reasoning-v1/ });
  const control = page.getByRole("switch", { name: "Enable pelenloth-reasoning-v1 from pelenloth-local" });
  const pinned = page.getByText("Chat is pinned to pelenloth-reasoning-v1");
  await open("settings");

  await row.click();
  await page.getByRole("button", { name: "Save Override" }).click();
  await expect(pinned).toBeVisible();
  await expect(page.getByText("Active model unavailable")).toHaveCount(0);
  await expect(control).toHaveAttribute("aria-disabled", "true");
  await expect(control).toHaveAccessibleDescription("Used by the active model override.");
  await checkA11y("settings");

  await page.getByRole("button", { name: "Reset to Defaults", exact: true }).click();
  await expect(pinned).toHaveCount(0);
  await control.click();
  await expect(page.getByText("pelenloth-reasoning-v1 disabled.")).toBeAttached();
  await expect(row).toHaveCount(0);

  await restart("settings");
  await expect(control).toHaveAttribute("aria-checked", "false");
  await expect(row).toHaveCount(0);
  await control.click();
  await expect(row).toBeVisible();
  await checkA11y("settings");
});
```

- [ ] **Step 2: Run red**

```bash
npm run build
npx vitest run --project integration tests/integration/demo-stores.test.ts
npm run verify:demo -- --surface settings
```

- [ ] **Step 3: Implement**

`demo/server/db/database.ts`, after `ai_overrides`. The schema runs on every open, so existing databases upgrade without a version change:

```sql
  CREATE TABLE IF NOT EXISTS ai_disabled_models (
    principal TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    PRIMARY KEY (principal, provider, model)
  );
```

`demo/server/db/pelen-stores.ts` (import `type AiDisabledModelStore` from `@pelen/kit/chat/server`):

```ts
export function createSqliteDisabledModelStore<Ctx = unknown>(
  db: SqliteDatabase,
  opts: PrincipalOptions<Ctx> = {},
): AiDisabledModelStore<Ctx> {
  const principal = principalOf(opts);
  return {
    list(ctx) {
      return db
        .prepare<AiModelOverride>(
          "SELECT provider,model FROM ai_disabled_models WHERE principal=? ORDER BY provider,model",
        )
        .all(principal(ctx))
        .map(({ provider, model }) => ({ provider, model }));
    },
    setDisabled(ctx, { provider, model }, disabled) {
      db.prepare(disabled
        ? "INSERT OR IGNORE INTO ai_disabled_models (principal,provider,model) VALUES (?,?,?)"
        : "DELETE FROM ai_disabled_models WHERE principal=? AND provider=? AND model=?",
      ).run(principal(ctx), provider, model);
    },
  };
}
```

`demo/server/app.ts`: create one store and pass it to both transports.

```ts
    const disabledModelStore = createSqliteDisabledModelStore<undefined>(db);
```

Add `disabledModelStore,` to `createAiSettingsService({ ... })` and `models: { store: disabledModelStore },` to `aiSettingsFeature({ ... })`.

`demo/server/ai/local-provider.ts`, in `transport`:

```ts
    async listModels() {
      return [
        { id: "pelenloth-smart-v1", name: "Pelenloth Local Agent" },
        { id: "pelenloth-fast-v1", name: "Pelenloth Local Fast" },
        // Live-only: exercises model discovery in Offline Mode.
        {
          id: "pelenloth-reasoning-v1",
          name: "Pelenloth Reasoning",
          capabilities: { tools: true, jsonSchema: true },
        },
      ];
    },
```

- [ ] **Step 4: Run green**

```bash
npm run build
npx vitest run --project integration
npm run verify:demo -- --surface settings --shots --before
npm run guard
```

Open every screenshot (light and dark at 1280 and 390 px) and record what you saw in `demo/.verify/pr.md`. Check that filters stack at 390 px, long model IDs wrap, and switches stay right-aligned.

- [ ] **Step 5: Commit**

```bash
git add demo/server tests/integration/demo-stores.test.ts tests/e2e/settings.e2e.ts
git commit -m "feat(demo): persist disabled models and offer a live-only model"
```

---

## Task 9: Docs, skills and package checks (implementer)

**Files:**
- Modify: `site/content/ai.md`, `chat.md`, `server.md`, `rpc.md`, `components.md`, `components.json`; `skills/pelen/SKILL.md`, `skills/pelen-ai/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`; `src/skills/data.ts` (generated by the build)
- Check only: `GLOSSARY.md`, `docs/adr/0026-disabled-models-selection-gate.md` (committed in `045c7851`)

- [ ] **Step 1: Capture the failing gates**

```bash
npm run build
npm run docs:check
npm run docs:coverage
```

Expected: `docs:check` reports `ModelManager` missing from `components.json` and the pelen-ui skill. Any `docs:coverage` failure is missing TSDoc from Tasks 1-7; fix it at the export.

- [ ] **Step 2: Find the insertion points**

```bash
rg -n 'ladderSettings|listProviderModels|aiSettingsLadderEndpoints|AiLadderStore|FallbackLadderEditor|AiLadderWriteSchema' site/content skills
```

- [ ] **Step 3: Write the docs**

`site/content/ai.md`, after the Ladder example and before "To test a ladder…":

````md
`router.modelSettings` covers every registered provider, including those outside the ladder. `allows(route)` checks the allowlist without network access, and `listProviderModels(provider)` shares its cache with `ladderSettings`:

```ts continue
const candidate = { provider: "openai", model: "gpt-6.2-sol" };
if (router.modelSettings?.allows(candidate)) {
  const inventory = await router.modelSettings.listProviderModels("openai");
  console.log(inventory.models.map((model) => model.id), inventory.issues);
}
```
````

`site/content/chat.md`, before "## Usage reporting":

````md
### Live models and Disabled Models

When the Router has `modelSettings`, the service exposes `models` and the snapshot contains `modelSettings`. Users can then select any discovered model that the allowlist permits. Pass a `disabledModelStore` to let them hide models:

```ts
import {
  createAiSettingsModelsHandler,
  createAiSettingsService,
  memoryDisabledModelStore,
} from "@pelen/kit/chat/server";
import type { Router } from "@pelen/kit/ai";

declare const router: Router;

const service = createAiSettingsService({ router, disabledModelStore: memoryDisabledModelStore() });
export const models = createAiSettingsModelsHandler({ service });
```

| Request to `aiSettingsModelsEndpoint(aiSettings)` | Result |
| --- | --- |
| `GET ?provider=<id>` | Lists the provider's models, including disabled ones |
| `POST { provider }` | Refreshes the list |
| `PUT { provider, model, enabled }` | Changes one model and returns the snapshot |

New models are enabled automatically. A model used by the Model Override or the active ladder cannot be disabled (`409`), and a Disabled Model cannot be selected (`400`). Disabled Models only limit selection: the Router never drops a route at request time, so keep using `allow` as the security boundary. `memoryDisabledModelStore()` is shared by all users; implement `AiDisabledModelStore` for multi-user apps.
````

`site/content/server.md`, a route table row and an addition to the `aiSettingsFeature()` bullet:

```md
| `GET`, `POST`, `PUT` | `/api/ai/settings/models` | Discover models; enable or disable one (`models`) |
```

```md
Model discovery is mounted automatically. Disabled Models are kept in memory when you omit `getOverride` and `setOverride`; with custom overrides, pass `models: { store }` to make them editable.
```

`site/content/rpc.md`: add `aiSettings.models.list`, `refresh` and `setEnabled` to the adapter list, and `AiModelInUseSchema`, `AiModelSettingsSchema` and `AiModelEnabledWriteSchema` to the schema list.

`site/content/components.md`: add `ModelManager` to the AI Settings category.

`site/content/components.json`, after `model-picker`:

```json
  {
    "slug": "model-manager",
    "name": "ModelManager",
    "export": "ModelManager",
    "category": "ai",
    "description": "Searchable list of every provider's Eligible Models with source badges, refresh, and switches that enable or disable each model for selection; models in use stay locked.",
    "usage": "import { Show } from \"solid-js\";\nimport { createAiSettings, ModelManager } from \"@pelen/kit/ui\";\n\nexport function Models() {\n  const settings = createAiSettings({ apiBase: \"/api\" });\n  void settings.refresh().then(() => {\n    settings.models?.ensure(settings.snapshot()?.providers.map((provider) => provider.id) ?? []);\n  });\n  return (\n    <Show when={settings.snapshot()?.modelSettings}>\n      {(modelSettings) => (\n        <ModelManager\n          providers={settings.snapshot()?.providers ?? []}\n          catalog={settings.snapshot()?.catalog ?? []}\n          modelSettings={modelSettings()}\n          models={settings.models!}\n        />\n      )}\n    </Show>\n  );\n}",
    "propsInterface": "ModelManagerProps"
  },
```

Update three descriptions in the same file: `ai-settings-panel` also composes a `ModelManager` when model settings are present; `model-picker` shows live-discovered models with source badges; `fallback-ladder-editor` hides Disabled Models and can share the panel's discovery cache.

Skills:
- `skills/pelen-ai/SKILL.md`, "Route Ladders & discovery": add "`router.modelSettings.allows(route)` and `router.modelSettings.listProviderModels(provider)` cover every registered provider and share the same cache."
- `skills/pelen-chat/SKILL.md`: add `aiSettingsModelsEndpoint`, `createAiSettingsModelsHandler`, `AiDisabledModelStore`, `memoryDisabledModelStore` and `snapshot.modelSettings`, plus "Disabled Models gate selection only; `allow` remains the security boundary."
- `skills/pelen-ui/SKILL.md`, line 44: add `ModelManager` and `createAiSettings().models`.
- `skills/pelen/SKILL.md`: mention `models: true | { store }` for `aiSettingsFeature`, add `createAiSettingsModelsHandler` and `memoryDisabledModelStore` to the chat/server row, `<ModelManager>` to the UI row, and `AiDisabledModelStore` to the persistence rule.

- [ ] **Step 4: Run green**

```bash
npm run build
npm run docs:coverage
npm run docs:check
npm run guard && npm run lint && npm run typecheck
npx vitest run tests/site tests/skills tests/boundaries.test.ts
npm run test
npm run site:build
npm run guard:bundle -- --bundle site/dist
npm run verify:package
npm run verify:plan
npm run verify:check
```

View the changed site pages. Complete every selected row in `demo/.verify/pr.md`; V7 is `N/A` because it was not requested. Stop only servers, browsers and worktrees this run started (V9).

- [ ] **Step 5: Commit**

```bash
git add site/content skills src/skills/data.ts
git commit -m "docs: document live models and disabled models"
```

If `src/skills/data.ts` is gitignored, leave it out of `git add`.

## Dependency order

`T1 → T3`, `T2 → T3 → T4`, `T3 → T5`, `T2 → T6 → T7`, `T4 + T5 + T7 → T8 → T9`. T1 and T2 can run in parallel. After T3, T4, T5 and T6 touch separate files and can also run in parallel, using worktrees or non-overlapping commits.
