import type { Context } from "node:vm";

/** An edge esbuild condition set: `[label, conditions]` (esbuild adds `import`/`default` itself). */
export type EdgeConditionSet = readonly [label: string, conditions: readonly string[]];

/** esbuild condition sets for the edge consumer: Cloudflare Workers (`workerd`) and Vercel Edge (`edge-light`). */
export declare const EDGE_CONDITION_SETS: readonly EdgeConditionSet[];
/** Deadline (ms) for one edge condition set's run: script evaluation, smoke and chat round-trips. */
export declare const EDGE_RUN_DEADLINE_MS: number;
/** Deadline (ms) for the Bun consumer child process. */
export declare const BUN_CONSUMER_TIMEOUT_MS: number;
/** The only host globals the edge vm context exposes (Web-standard, Workers-like). */
export declare const WEB_GLOBAL_NAMES: readonly string[];
/** Node-only globals that must be absent from the edge vm context. */
export declare const NODE_ONLY_GLOBALS: readonly string[];
/** Packages a Runtime consumer installs besides the tarball (optional RPC peers + `openai`). */
export declare const CONSUMER_STOP_PACKAGES: readonly string[];

/**
 * Runs `work` against a ref'd timer; the timer is cleared however `work` settles.
 *
 * @param work - Produces the value or promise to race.
 * @param ms - Deadline in milliseconds.
 * @param message - Message of the `Error` rejected when the deadline passes first.
 * @returns What `work` resolves to.
 * @throws {Error} `message` on timeout, or whatever `work` throws or rejects with.
 * @example
 * ```ts
 * await withDeadline(() => worker.fetch(request), 60_000, "Edge workerd: timed out");
 * ```
 */
export declare function withDeadline<T>(work: () => T | PromiseLike<T>, ms: number, message: string): Promise<T>;

/**
 * Wraps `error` as `${prefix}: ${message}` with the original as `cause`; a message already carrying the prefix is kept as is.
 *
 * @example
 * ```ts
 * prefixError("Edge workerd", new TypeError("bad")).message; // => "Edge workerd: bad"
 * ```
 */
export declare function prefixError(prefix: string, error: unknown): Error;

/** Edge-style timers over the host's, as installed in the edge vm context. */
export interface SandboxTimers {
  /** Schedules `callback` once; returns a numeric id (no Node `.unref()`). @throws {TypeError} For a non-function callback. */
  setTimeout<A extends unknown[]>(callback: (...args: A) => void, delay?: number, ...args: A): number;
  /** Schedules `callback` repeatedly; returns a numeric id. @throws {TypeError} For a non-function callback. */
  setInterval<A extends unknown[]>(callback: (...args: A) => void, delay?: number, ...args: A): number;
  /** Cancels a timeout or interval by id; unknown ids are ignored. */
  clearTimeout(id: unknown): void;
  /** Same as {@link SandboxTimers.clearTimeout}. */
  clearInterval(id: unknown): void;
  /** Clears every timer still pending. */
  dispose(): void;
}

/**
 * Creates edge-style timers (numeric ids, interchangeable clears, `dispose()`) over the host's timers.
 *
 * @example
 * ```ts
 * const timers = createSandboxTimers();
 * const id = timers.setTimeout(() => {}, 10); // => 1
 * timers.dispose();
 * ```
 */
export declare function createSandboxTimers(): SandboxTimers;

/** A Web-globals-only vm context. */
export interface WebGlobalsContext {
  /** The `node:vm` context (string/wasm code generation disabled). */
  readonly context: Context;
  /** Clears timers the sandbox left pending. */
  readonly dispose: () => void;
}

/**
 * Creates a `node:vm` context exposing only Web-standard globals, edge-style timers and a throwing `fetch`,
 * with `instanceof` bridged to host-realm instances for core intrinsics.
 *
 * @throws {Error} When any {@link NODE_ONLY_GLOBALS} name is reachable in the context.
 * @example
 * ```ts
 * const { context, dispose } = createWebGlobalsContext();
 * vm.runInContext("typeof process", context); // => "undefined"
 * dispose();
 * ```
 */
export declare function createWebGlobalsContext(): WebGlobalsContext;

/** Public specifiers of every web Entry Point a Runtime consumer imports (all `web` rows except `./ui`). */
export declare function webConsumerSpecifiers(): string[];

/** Minimal `package.json` shape the Runtime consumers read. */
export interface ConsumerPackageJson {
  readonly devDependencies?: Readonly<Record<string, string>>;
}

/** Writes a Runtime consumer `package.json` depending on the tarball and the optional RPC peers. @throws {Error} When a peer is missing from `devDependencies`. */
export declare function writeRuntimeConsumerPackage(
  consumerDir: string,
  tarballPath: string,
  pkg: ConsumerPackageJson,
  name: string,
): Promise<void>;

/** Harness files every Runtime consumer gets from `scripts/consumers` (canary key, smoke protocol, shared smoke). */
export declare const SHARED_CONSUMER_FILES: readonly string[];

/**
 * Copies {@link SHARED_CONSUMER_FILES} plus the Runtime's own harness `names` from `scripts/consumers`,
 * the import-graph walker and the Node-leak canary package into `consumerDir`.
 */
export declare function copyConsumerFiles(repoRoot: string, consumerDir: string, names: readonly string[]): Promise<void>;

/** Options for a `verify-package` child process. */
export interface RunCommandOptions {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly capture?: boolean;
  /** Kills the child and throws when it runs longer. */
  readonly timeoutMs?: number;
}

/** Host integration the Runtime consumers need from `verify-package.mjs`. */
export interface RuntimeConsumerDeps {
  readonly repoRoot: string;
  readonly runNpm: (args: readonly string[], options?: RunCommandOptions) => unknown;
  readonly runCommand: (command: string, args: readonly string[], options?: RunCommandOptions) => { stdout: string };
  readonly extractModuleSpecifiers: (fileName: string, content: string) => string[];
}

/** Edge Runtime consumer: neutral esbuild bundles per condition set run in a Web-globals-only vm context. */
export declare function verifyEdgeConsumer(
  consumerDir: string,
  tarballPath: string,
  pkg: ConsumerPackageJson,
  deps: Pick<RuntimeConsumerDeps, "repoRoot" | "runNpm" | "extractModuleSpecifiers">,
): Promise<void>;

/** Absolute path of the `bun` binary, resolved by Bun itself. */
export declare function resolveBunPath(deps: Pick<RuntimeConsumerDeps, "runCommand">): string;

/** Bun-only Runtime consumer run under Bun with a failing `node` stub first on PATH. */
export declare function verifyBunConsumer(
  consumerDir: string,
  tarballPath: string,
  pkg: ConsumerPackageJson,
  deps: Pick<RuntimeConsumerDeps, "repoRoot" | "runCommand">,
): Promise<void>;
