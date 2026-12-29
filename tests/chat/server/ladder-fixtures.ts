import { PelenError } from "../../../src/ai/errors.js";
import type { Router, RouterStatus, StatusOptions } from "../../../src/ai/types.js";
import type { AiModelOverride } from "../../../src/chat/protocol.js";
import {
  createAiSettingsService,
  type AiLadderStore,
  type AiSettingsService,
  type StoredAiLadder,
} from "../../../src/chat/server/index.js";

/** Principal context shared by fallback-ladder tests. */
export interface LadderUserCtx {
  userId: string;
}

/** Route pair used by fallback-ladder fakes. */
export interface FakeRoute {
  provider: string;
  model: string;
}

/** Rate-limit cooldown entry used by fallback-ladder router fakes. */
export interface FakeCooldown {
  key: string;
  provider: string;
  model: string;
  until: number;
  reason: "rate_limited";
}

/** Live discovery model item returned by {@link makeLadderRouter}. */
export interface FakeLiveEntry {
  id: string;
  name?: string;
}

/** Mutable state backing {@link makeLadderRouter}. */
export interface FakeLadderState {
  deployment: FakeRoute[];
  allow: Record<string, string[]>;
  catalog: Record<string, string[]>;
  live: Record<string, Array<string | FakeLiveEntry>>;
  discoveryDown: boolean;
  cooldowns: Record<string, FakeCooldown[]>;
  discoveryCalls: Array<{
    provider: string;
    options?: { refresh?: boolean; signal?: AbortSignal };
  }>;
}

/** Fixed ISO timestamp shared by ladder fakes. */
export const FIXED_CHECKED_AT = "2025-02-03T04:05:06.000Z";

/** Deterministic clock returning {@link FIXED_CHECKED_AT}. */
export const fixedNow = (): Date => new Date(FIXED_CHECKED_AT);

/** Alice test principal. */
export const alice: LadderUserCtx = { userId: "alice" };

/** Bob test principal. */
export const bob: LadderUserCtx = { userId: "bob" };

/** Returns a fresh shallow copy of stored ladder routes, or `null`. */
export function cloneRoutes(routes: readonly FakeRoute[] | null): FakeRoute[] | null {
  return routes === null ? null : routes.map(({ provider, model }) => ({ provider, model }));
}

/** Simple trailing-wildcard pattern matcher for fake router allowlists. */
export function matchesPattern(pattern: string, model: string): boolean {
  if (pattern.endsWith("*")) {
    return model.startsWith(pattern.slice(0, -1));
  }
  return pattern === model;
}

/**
 * Revision-guarded principal-keyed store that records every `Ctx` it receives along with
 * read and write counts.
 */
export function createTrackedLadderStore() {
  const states = new Map<string, StoredAiLadder>();
  const seen: LadderUserCtx[] = [];
  let reads = 0;
  let writes = 0;

  const read = (ctx: LadderUserCtx): StoredAiLadder => {
    reads += 1;
    seen.push(ctx);
    const state = states.get(ctx.userId);
    return state === undefined
      ? { revision: "0", routes: null }
      : { revision: state.revision, routes: cloneRoutes(state.routes) };
  };

  const store: AiLadderStore<LadderUserCtx> = {
    read: async (ctx) => read(ctx),
    compareAndSet: async (ctx, input) => {
      writes += 1;
      seen.push(ctx);
      const current = read(ctx);
      if (input.expectedRevision !== current.revision) return { ok: false };
      const revision = String(Number(current.revision) + 1);
      const routes = cloneRoutes(input.routes);
      states.set(ctx.userId, { revision, routes });
      return { ok: true, value: { revision, routes: cloneRoutes(routes) } };
    },
  };

  return {
    store,
    seen,
    get reads() {
      return reads;
    },
    get writes() {
      return writes;
    },
  };
}

/** Minimal revision-guarded in-memory ladder store for service and RPC tests. */
export function createTestLadderStore(): AiLadderStore<LadderUserCtx> {
  return createTrackedLadderStore().store;
}

/** Builds a fresh default {@link FakeLadderState}. */
export function makeLadderState(patch: Partial<FakeLadderState> = {}): FakeLadderState {
  return {
    deployment: [
      { provider: "alpha", model: "alpha-default" },
      { provider: "beta", model: "beta-default" },
    ],
    allow: { alpha: ["alpha-*"], beta: ["beta-*"] },
    catalog: { alpha: ["alpha-default"], beta: ["beta-default"] },
    live: { alpha: ["alpha-default", "alpha-live"], beta: ["beta-default"] },
    discoveryDown: false,
    cooldowns: {},
    discoveryCalls: [],
    ...patch,
  };
}

/** Options customizing fake ladder router validation and discovery behavior. */
export interface MakeLadderRouterOptions {
  /** Reject duplicate providers (`"provider"`) or duplicate provider+model pairs (`"pair"`). */
  uniqueBy?: "provider" | "pair";
  /** Override live model discovery entries per provider and options. */
  listLive?: (
    provider: string,
    options?: { refresh?: boolean; signal?: AbortSignal },
  ) => Array<string | FakeLiveEntry>;
}

/** Builds a fake {@link Router} implementing `ladderSettings` over mutable state. */
export function makeLadderRouter(
  state: FakeLadderState,
  routerOptions: MakeLadderRouterOptions = {},
): Router {
  const uniqueBy = routerOptions.uniqueBy ?? "provider";
  const defaults = new Map<string, string>();
  for (const route of state.deployment) {
    if (!defaults.has(route.provider)) {
      defaults.set(route.provider, route.model);
    }
  }

  const status = async (options?: StatusOptions): Promise<RouterStatus> => {
    const requested = options?.ladder;
    const routeModel = new Map<string, string>();
    for (const route of requested ?? []) {
      routeModel.set(route.provider, route.model);
    }
    return {
      providers: [...defaults.entries()].map(([provider, defaultModel]) => ({
        provider,
        configured: true,
        defaultModel,
        cooldowns: (state.cooldowns[provider] ?? []).filter(
          (cooldown) => cooldown.model === (routeModel.get(provider) ?? defaultModel),
        ),
        health: "ready" as const,
      })),
      ladder:
        requested !== undefined
          ? requested.map((route) => route.provider)
          : state.deployment.map((route) => route.provider),
    };
  };

  const ladderSettings = {
    validateLadder(ladder: readonly FakeRoute[]): void {
      if (ladder.length === 0) {
        throw new PelenError("invalid_request");
      }
      const deploymentProviders = new Set(state.deployment.map((route) => route.provider));
      const seen = new Set<string>();
      for (const route of ladder) {
        const key = uniqueBy === "pair" ? `${route.provider}\0${route.model}` : route.provider;
        if (seen.has(key)) {
          throw new PelenError("invalid_request");
        }
        seen.add(key);
        if (!deploymentProviders.has(route.provider)) {
          throw new PelenError("invalid_request");
        }
        if (uniqueBy === "provider") {
          const patterns = state.allow[route.provider] ?? [];
          if (!patterns.some((pattern) => matchesPattern(pattern, route.model))) {
            throw new PelenError("invalid_request");
          }
        }
      }
    },

    async listProviderModels(
      provider: string,
      options?: { refresh?: boolean; signal?: AbortSignal },
    ) {
      state.discoveryCalls.push({ provider, ...(options !== undefined ? { options } : {}) });
      if (!state.deployment.some((route) => route.provider === provider)) {
        throw new PelenError("invalid_request");
      }
      if (state.discoveryDown) {
        throw new Error("Discovery is unavailable sk-DISCOVERY-SECRET");
      }
      const items = routerOptions.listLive
        ? routerOptions.listLive(provider, options)
        : (state.live[provider] ?? []);
      return {
        provider,
        models: items.map((item) => {
          const entry = typeof item === "string" ? { id: item } : item;
          return {
            provider,
            id: entry.id,
            ...(entry.name !== undefined ? { name: entry.name } : {}),
            allowed: true,
            source: "live" as const,
          };
        }),
        issues: [],
        checkedAt: FIXED_CHECKED_AT,
      };
    },
  };

  return {
    status,
    listModels: async () => ({
      models: Object.entries(state.catalog).flatMap(([provider, ids]) =>
        ids.map((id) => ({ provider, id, allowed: true })),
      ),
    }),
    complete: async () => {
      throw new Error("unused");
    },
    stream: () => {
      throw new Error("unused");
    },
    completeObject: async () => {
      throw new Error("unused");
    },
    ladderSettings,
  } as unknown as Router;
}

/** Options for {@link makeLadderService}. */
export interface MakeLadderServiceOptions {
  store?: AiLadderStore<LadderUserCtx>;
  ladder?: boolean;
  routerOptions?: MakeLadderRouterOptions;
}

/** Builds an `AiSettingsService` wired to {@link makeLadderRouter} and an override map. */
export function makeLadderService(
  state: FakeLadderState,
  options: MakeLadderServiceOptions = {},
): {
  service: AiSettingsService<LadderUserCtx>;
  router: Router;
  overrides: Map<string, AiModelOverride>;
} {
  const router = makeLadderRouter(state, options.routerOptions);
  const overrides = new Map<string, AiModelOverride>();
  const service = createAiSettingsService<LadderUserCtx>({
    router,
    getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
    setOverride: (ctx, override) => {
      if (override === null) {
        overrides.delete(ctx.userId);
      } else {
        overrides.set(ctx.userId, override);
      }
    },
    ...(options.ladder === false
      ? {}
      : { ladderStore: options.store ?? createTestLadderStore() }),
    now: fixedNow,
  });
  return { service, router, overrides };
}

/** Builds a failing {@link AiLadderStore} whose `compareAndSet` rejects with `error`. */
export function failingCompareAndSetStore(error: Error): AiLadderStore<LadderUserCtx> {
  return {
    read: async () => ({ revision: "0", routes: null }),
    compareAndSet: async () => {
      throw error;
    },
  };
}
