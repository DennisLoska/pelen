import { memoryCooldownStore } from "../ai/cooldowns/memory.js";
import type { Cooldown, CooldownStore, ProviderId } from "../ai/types.js";
import { memoryUsageLedger } from "../ai/usage/memory-ledger.js";
import type { UsageLedger, UsageRecord, UsageSummary, UsageSummaryFilter } from "../ai/usage/types.js";
import { memorySessionStore } from "../chat/server/stores/memory.js";
import type { ChatSessionStore } from "../chat/server/types.js";
import type { EvalStore } from "../eval/server/stores/types.js";

/** A `CooldownStore` operation that can be made to fail. */
export type CooldownStoreOperation = "get" | "set" | "list";

/** Options for {@link inspectableCooldownStore}. */
export interface InspectableCooldownStoreOptions {
  /** Time source for cooldown liveness; pass the Test Clock's `now`. @default Date.now */
  readonly now?: () => number;
  /** Cooldowns present before the first call (not recorded in `writes`). @default [] */
  readonly seed?: readonly Cooldown[];
  /** Operations that reject with an injected error, to exercise the Router's protected store. @default {} */
  readonly failOn?: Partial<Record<CooldownStoreOperation, boolean>>;
}

/** A `CooldownStore` backed by `memoryCooldownStore({ now })` that records writes and can inject failures. */
export interface InspectableCooldownStore extends CooldownStore {
  /** Every successful `set()` argument, in order (a copy). */
  readonly writes: readonly Cooldown[];
  /** Mutable failure switches; flip them between calls. */
  readonly failOn: Record<CooldownStoreOperation, boolean>;
  /**
   * Lists cooldowns that are live at the store's current time.
   * @returns Live cooldowns.
   */
  active(): Promise<readonly Cooldown[]>;
  /** Drops every cooldown and recorded write (seeds included). */
  clear(): void;
}

/**
 * Creates an inspectable cooldown store for `RouterConfig.cooldowns`.
 *
 * @param options - Time source, seed cooldowns and failure injection.
 * @returns The store.
 * @throws {TypeError} When `options.now` is not a function.
 * @example
 * ```ts
 * import { createRouter } from "@pelen/kit";
 * import { TEST_EPOCH_MS, inspectableCooldownStore, reply, scriptedProvider, testClock } from "@pelen/kit/testing";
 *
 * const clock = testClock();
 * const cooldowns = inspectableCooldownStore({
 *   now: clock.now,
 *   seed: [{ key: "openai", provider: "openai", until: TEST_EPOCH_MS + 60_000, reason: "rate_limited" }],
 * });
 * const router = createRouter({ providers: [scriptedProvider("openai"), scriptedProvider("anthropic", [reply.text("ok")])], clock, cooldowns });
 * await router.complete({ messages: [{ role: "user", content: "hi" }] }); // openai is skipped
 * console.log(cooldowns.writes.length); // 0
 * ```
 */
export function inspectableCooldownStore(options: InspectableCooldownStoreOptions = {}): InspectableCooldownStore {
  if (options.now !== undefined && typeof options.now !== "function") {
    throw new TypeError("inspectableCooldownStore: options.now must be a function returning epoch milliseconds");
  }
  const make = (): CooldownStore => memoryCooldownStore(options.now !== undefined ? { now: options.now } : {});
  let inner = make();
  let ready: Promise<unknown> = Promise.all((options.seed ?? []).map((cooldown) => inner.set({ ...cooldown })));
  const writes: Cooldown[] = [];
  const failOn: Record<CooldownStoreOperation, boolean> = {
    get: options.failOn?.get ?? false,
    set: options.failOn?.set ?? false,
    list: options.failOn?.list ?? false,
  };
  const guard = async (operation: CooldownStoreOperation): Promise<void> => {
    await ready;
    if (failOn[operation]) throw new Error(`inspectableCooldownStore: injected ${operation}() failure`);
  };
  return {
    failOn,
    get writes() {
      return Object.freeze(writes.map((cooldown) => ({ ...cooldown })));
    },
    async get(key) {
      await guard("get");
      return inner.get(key);
    },
    async set(cooldown) {
      await guard("set");
      await inner.set(cooldown);
      writes.push({ ...cooldown });
    },
    async list() {
      await guard("list");
      return inner.list();
    },
    async active() {
      await ready;
      return inner.list();
    },
    clear() {
      inner = make();
      ready = Promise.resolve();
      writes.length = 0;
    },
  };
}

/** Options for {@link recordingUsageLedger}. */
export interface RecordingUsageLedgerOptions {
  /** Records kept (oldest dropped first), also passed to the inner `memoryUsageLedger`. @default 10000 */
  readonly maxEntries?: number;
}

/** A `UsageLedger` backed by `memoryUsageLedger` that exposes every record. */
export interface RecordingUsageLedger extends UsageLedger {
  /** Records in arrival order (a copy). */
  readonly records: readonly UsageRecord[];
  /**
   * Records for one provider.
   * @param provider - Provider id.
   * @returns Matching records in order.
   */
  forProvider(provider: ProviderId): readonly UsageRecord[];
  /** Drops every record and resets the summary. */
  clear(): void;
}

/**
 * Creates a usage ledger for `RouterConfig.usage` whose records tests can read directly.
 *
 * @param options - Record cap.
 * @returns The ledger.
 * @throws {RangeError} When `maxEntries` is not a positive integer.
 * @example
 * ```ts
 * import { createRouter } from "@pelen/kit";
 * import { recordingUsageLedger, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const usage = recordingUsageLedger();
 * const router = createRouter({ providers: [scriptedProvider("openai", [reply.text("ok", { usage: { inputTokens: 12, outputTokens: 3 } })])], usage });
 * await router.complete({ messages: [{ role: "user", content: "hi" }] });
 * console.log(usage.forProvider("openai")[0]?.inputTokens); // 12
 * ```
 */
export function recordingUsageLedger(options: RecordingUsageLedgerOptions = {}): RecordingUsageLedger {
  const maxEntries = options.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new RangeError(`recordingUsageLedger: maxEntries must be a positive integer (received ${String(maxEntries)})`);
  }
  let inner = memoryUsageLedger({ maxEntries });
  const records: UsageRecord[] = [];
  return {
    get records() {
      return Object.freeze([...records]);
    },
    forProvider(provider) {
      return Object.freeze(records.filter((record) => record.provider === provider));
    },
    async record(entry: UsageRecord) {
      records.push(Object.freeze({ ...entry }));
      if (records.length > maxEntries) records.splice(0, records.length - maxEntries);
      await inner.record(entry);
    },
    summary(filter?: UsageSummaryFilter): Promise<UsageSummary> {
      return inner.summary(filter);
    },
    clear() {
      records.length = 0;
      inner = memoryUsageLedger({ maxEntries });
    },
  };
}

/** Options for {@link testSessionStore}. */
export interface TestSessionStoreOptions<Ctx> {
  /** Time source for session timestamps; pass the Test Clock's `now`. @default Date.now */
  readonly now?: () => number;
  /** Maps a request context to its owning principal (see `memorySessionStore`). @default anonymous principal for `undefined`, the context for strings */
  readonly principal?: (ctx: Ctx) => string;
  /** Sessions kept per principal. @default 100 */
  readonly maxSessions?: number;
  /** Prefix for sequential session ids (`<prefix>-1`, `<prefix>-2`, ...). @default "session" */
  readonly idPrefix?: string;
}

/**
 * Creates the real `memorySessionStore` with deterministic ids and an injectable clock. It is the
 * production store, not a wrapper, so the chat engine's session pinning keeps its identity.
 *
 * @param options - Clock, principal mapping, cap and id prefix.
 * @returns A `ChatSessionStore`.
 * @throws {TypeError} When `idPrefix` is empty.
 * @example
 * ```ts
 * import { testClock, testSessionStore } from "@pelen/kit/testing";
 *
 * const sessions = testSessionStore({ now: testClock().now });
 * const { id } = await sessions.create(undefined);
 * console.log(id); // "session-1"
 * ```
 */
export function testSessionStore<Ctx = undefined>(options: TestSessionStoreOptions<Ctx> = {}): ChatSessionStore<Ctx> {
  return memorySessionStore<Ctx>({
    idFactory: sequentialIds(options.idPrefix ?? "session"),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.principal !== undefined ? { principal: options.principal } : {}),
    ...(options.maxSessions !== undefined ? { maxSessions: options.maxSessions } : {}),
  });
}

/**
 * Creates a deterministic id factory.
 *
 * @param prefix - Id prefix. @default "id"
 * @returns A function returning `<prefix>-1`, `<prefix>-2`, ...
 * @throws {TypeError} When `prefix` is empty.
 * @example
 * ```ts
 * import { sequentialIds } from "@pelen/kit/testing";
 *
 * const nextId = sequentialIds("run");
 * console.log(nextId(), nextId()); // "run-1" "run-2"
 * ```
 */
export function sequentialIds(prefix = "id"): () => string {
  if (typeof prefix !== "string" || prefix.length === 0) throw new TypeError("sequentialIds: prefix must be a non-empty string");
  let counter = 0;
  return () => `${prefix}-${++counter}`;
}

/** One recorded `EvalStore` call. */
export interface EvalStoreCall {
  /** Method name. */
  readonly method: keyof EvalStore;
  /** Arguments as passed. */
  readonly args: readonly unknown[];
}

/** An `EvalStore` that records every method call on the wrapped store. */
export type RecordingEvalStore = EvalStore & {
  /** Calls in order (a copy). */
  readonly calls: readonly EvalStoreCall[];
  /** Forgets recorded calls. */
  resetCalls(): void;
};

/**
 * Wraps an `EvalStore` in a recording Proxy. `inner` is required (typically `memoryEvalStore()` from
 * `@pelen/kit/eval/server`) so this Entry Point never loads the eval store helpers.
 *
 * @param inner - The store that handles calls.
 * @returns The recording store.
 * @throws {TypeError} When `inner` is missing.
 * @example
 * ```ts
 * import { memoryEvalStore } from "@pelen/kit/eval/server";
 * import { recordingEvalStore } from "@pelen/kit/testing";
 *
 * const store = recordingEvalStore(memoryEvalStore());
 * await store.listDatasets();
 * console.log(store.calls[0]?.method); // "listDatasets"
 * ```
 */
export function recordingEvalStore(inner: EvalStore): RecordingEvalStore {
  if (typeof inner !== "object" || inner === null) {
    throw new TypeError("recordingEvalStore: pass the store to record, e.g. memoryEvalStore() from @pelen/kit/eval/server");
  }
  const calls: EvalStoreCall[] = [];
  const resetCalls = (): void => {
    calls.length = 0;
  };
  // Proxy an empty facade rather than `inner`: a frozen `inner` would make every wrapped method
  // violate the `get` invariant for non-configurable, read-only properties.
  return new Proxy({} as RecordingEvalStore, {
    get(_facade, property) {
      if (property === "calls") return Object.freeze([...calls]);
      if (property === "resetCalls") return resetCalls;
      const value: unknown = Reflect.get(inner, property, inner);
      if (typeof value !== "function" || typeof property !== "string") return value;
      return (...args: unknown[]) => {
        calls.push(Object.freeze({ method: property as keyof EvalStore, args: Object.freeze([...args]) }));
        return Reflect.apply(value, inner, args);
      };
    },
    has(_facade, property) {
      return property === "calls" || property === "resetCalls" || Reflect.has(inner, property);
    },
  });
}
