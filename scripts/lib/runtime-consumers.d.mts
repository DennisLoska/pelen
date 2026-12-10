import type { Context } from "node:vm";

/** An edge esbuild condition set: `[label, conditions]` (esbuild adds `import`/`default` itself). */
export type EdgeConditionSet = readonly [label: string, conditions: readonly string[]];

/**
 * esbuild condition sets for the edge consumer: Cloudflare Workers (`workerd`) and Vercel Edge (`edge-light`).
 * Each neutral bundle must resolve with no Node built-ins.
 *
 * @example
 * ```ts
 * for (const [label, conditions] of EDGE_CONDITION_SETS) console.log(label, conditions.join(","));
 * // workerd workerd,worker,browser
 * // edge-light edge-light,browser
 * ```
 */
export declare const EDGE_CONDITION_SETS: readonly EdgeConditionSet[];

/**
 * Deadline (ms) for one edge condition set's run: bundle evaluation (as the `vm` timeout), smoke and chat round-trips.
 *
 * @example
 * ```ts
 * await withDeadline(run, EDGE_RUN_DEADLINE_MS, "Edge workerd: timed out");
 * ```
 */
export declare const EDGE_RUN_DEADLINE_MS: number;

/**
 * Deadline (ms) for the Bun consumer child process; it is killed (SIGKILL) when exceeded.
 *
 * @example
 * ```ts
 * runCommand(bunPath, ["bun-consumer.mjs"], { timeoutMs: BUN_CONSUMER_TIMEOUT_MS });
 * ```
 */
export declare const BUN_CONSUMER_TIMEOUT_MS: number;

/**
 * Deadline (ms) for each Deno consumer child process (one per Env Source mode); it is killed (SIGKILL) when exceeded.
 *
 * @example
 * ```ts
 * runCommand("deno", [...DENO_BASE_FLAGS, "--deny-env", "deno-consumer.ts"], { timeoutMs: DENO_CONSUMER_TIMEOUT_MS });
 * ```
 */
export declare const DENO_CONSUMER_TIMEOUT_MS: number;

/**
 * Deadline (ms) for the `deno check` of the Deno consumer; it is killed (SIGKILL) when exceeded.
 *
 * @example
 * ```ts
 * runCommand("deno", ["check", "--no-remote", "deno-consumer.ts"], { timeoutMs: DENO_CHECK_TIMEOUT_MS });
 * ```
 */
export declare const DENO_CHECK_TIMEOUT_MS: number;

/**
 * Deadline (ms) for a Runtime consumer's dependency install (`npm install` / `bun install`); killed (SIGKILL) when exceeded.
 *
 * @example
 * ```ts
 * runNpm(["install", "--no-audit", "--no-fund"], { cwd: consumerDir, timeoutMs: CONSUMER_INSTALL_TIMEOUT_MS });
 * ```
 */
export declare const CONSUMER_INSTALL_TIMEOUT_MS: number;

/**
 * The only host globals the edge vm context exposes (Web-standard, Workers-like), plus host-realm binary types.
 *
 * @example
 * ```ts
 * WEB_GLOBAL_NAMES.includes("Request"); // => true
 * WEB_GLOBAL_NAMES.includes("process"); // => false
 * ```
 */
export declare const WEB_GLOBAL_NAMES: readonly string[];

/**
 * Node-only globals that must be absent from the edge vm context.
 *
 * @example
 * ```ts
 * NODE_ONLY_GLOBALS.includes("Buffer"); // => true
 * ```
 */
export declare const NODE_ONLY_GLOBALS: readonly string[];

/**
 * Packages a Runtime consumer installs besides the tarball (`openai` plus the optional RPC peers); import-graph
 * walks stop at them. Defined once in `scripts/consumers/smoke-protocol.mjs` (copied into every consumer) and
 * re-exported here.
 *
 * @example
 * ```ts
 * walkImportGraph({ entries, readText, resolveBare, builtins: builtinModules, stopPackages: CONSUMER_STOP_PACKAGES });
 * ```
 */
export declare const CONSUMER_STOP_PACKAGES: readonly string[];

/**
 * Runs `work` against a ref'd timer (it keeps the event loop alive, so a never-settling promise still fails);
 * the timer is cleared however `work` settles.
 *
 * @param work - Produces the value or promise to race; a synchronous throw becomes a rejection.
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
 * Wraps `error` as `${prefix}: ${message}` with the original as `cause`; an error whose message already carries the
 * prefix is returned unchanged (so nested prefixing adds no `cause` layers).
 *
 * @param prefix - Consumer label, e.g. `Edge workerd`, `Bun consumer` or `Deno consumer`.
 * @param error - Anything thrown; non-errors are stringified.
 * @returns A new `Error` whose `cause` is `error`, or `error` itself when already prefixed.
 * @example
 * ```ts
 * prefixError("Edge workerd", new TypeError("bad")).message; // => "Edge workerd: bad"
 * ```
 */
export declare function prefixError(prefix: string, error: unknown): Error;

/** The event source {@link trapHostFailures} listens on (structurally `process`). */
export interface HostFailureEvents {
  on(event: "unhandledRejection" | "uncaughtException", listener: (error: unknown) => void): unknown;
  off(event: "unhandledRejection" | "uncaughtException", listener: (error: unknown) => void): unknown;
}

/** Options for {@link trapHostFailures}. */
export interface TrapHostFailuresOptions {
  /** Where `unhandledRejection` / `uncaughtException` are observed. @default process */
  readonly target?: HostFailureEvents;
}

/** A temporary trap for host-level failures; see {@link trapHostFailures}. */
export interface HostFailureTrap {
  /** Rejects with the first trapped failure (non-errors are wrapped); never resolves. Already has a no-op catch. */
  readonly failed: Promise<never>;
  /** Reports a failure directly (e.g. a sandbox timer callback's throw); later failures are ignored. */
  readonly fail: (error: unknown) => void;
  /** Removes the temporary listeners from `target`. */
  readonly dispose: () => void;
}

/**
 * Turns host-level failures raised while sandbox code runs (an `unhandledRejection` or `uncaughtException` on
 * `target`, or an error passed to `fail`) into the rejection of `failed`, so a caller racing it reports them and
 * still runs its cleanup instead of the host crashing.
 *
 * @param options - Optional event source; defaults to `process`.
 * @returns The trap; always `dispose()` it in a `finally`.
 * @example
 * ```ts
 * const trap = trapHostFailures();
 * try {
 *   await Promise.race([run(), trap.failed]);
 * } finally {
 *   trap.dispose();
 * }
 * ```
 */
export declare function trapHostFailures(options?: TrapHostFailuresOptions): HostFailureTrap;

/** Options for {@link createSandboxTimers}. */
export interface SandboxTimersOptions {
  /** Receives an error thrown by a timer callback; when absent the error propagates to the host. @default undefined */
  readonly onError?: (error: unknown) => void;
}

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
 * @param options - Optional `onError` for callbacks that throw.
 * @returns The timers; `dispose()` clears every pending one.
 * @example
 * ```ts
 * const timers = createSandboxTimers({ onError: (error) => console.error(error) });
 * const id = timers.setTimeout(() => {}, 10); // => 1
 * timers.dispose();
 * ```
 */
export declare function createSandboxTimers(options?: SandboxTimersOptions): SandboxTimers;

/** Options for {@link createWebGlobalsContext}. */
export interface WebGlobalsContextOptions {
  /** Receives errors thrown by sandbox timer callbacks (see {@link SandboxTimersOptions.onError}). @default undefined */
  readonly onTimerError?: (error: unknown) => void;
}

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
 * @param options - Optional `onTimerError` for sandbox timer callbacks that throw.
 * @returns The context and its `dispose()`.
 * @throws {Error} When any {@link NODE_ONLY_GLOBALS} name is reachable in the context.
 * @example
 * ```ts
 * const { context, dispose } = createWebGlobalsContext();
 * vm.runInContext("typeof process", context); // => "undefined"
 * dispose();
 * ```
 */
export declare function createWebGlobalsContext(options?: WebGlobalsContextOptions): WebGlobalsContext;

/**
 * Public specifiers of every web Entry Point a Runtime consumer imports, from the Entry Point Manifest
 * (all `web` rows except `./ui`, which the Solid consumer verifies).
 *
 * @returns Specifiers such as `@pelen/kit` and `@pelen/kit/chat/server`, in manifest order.
 * @example
 * ```ts
 * webConsumerSpecifiers().includes("@pelen/kit/ai"); // => true
 * webConsumerSpecifiers().includes("@pelen/kit/ui"); // => false
 * ```
 */
export declare function webConsumerSpecifiers(): string[];

/** Minimal `package.json` shape the Runtime consumers read. */
export interface ConsumerPackageJson {
  /** Source of the optional RPC peer ranges. */
  readonly devDependencies?: Readonly<Record<string, string>>;
}

/**
 * Writes a Runtime consumer `package.json` depending on the tarball and the optional RPC peers.
 *
 * @param consumerDir - The consumer's temporary directory.
 * @param tarballPath - Absolute path of the packed `@pelen/kit` tarball.
 * @param pkg - The repository `package.json` (peer ranges come from its `devDependencies`).
 * @param name - The consumer package name, e.g. `pelen-deno-consumer`.
 * @returns Resolves once the file is written.
 * @throws {Error} When a peer is missing from `devDependencies`.
 * @example
 * ```ts
 * await writeRuntimeConsumerPackage(dir, tarballPath, pkg, "pelen-deno-consumer");
 * ```
 */
export declare function writeRuntimeConsumerPackage(
  consumerDir: string,
  tarballPath: string,
  pkg: ConsumerPackageJson,
  name: string,
): Promise<void>;

/**
 * Harness files every Runtime consumer gets from `scripts/consumers` (canary key, smoke protocol, shared smoke).
 *
 * @example
 * ```ts
 * SHARED_CONSUMER_FILES; // => ["canary.mjs", "smoke-protocol.mjs", "runtime-smoke.mjs"]
 * ```
 */
export declare const SHARED_CONSUMER_FILES: readonly string[];

/**
 * Copies {@link SHARED_CONSUMER_FILES} plus the Runtime's own harness `names` from `scripts/consumers`,
 * the import-graph walker and the Node-leak canary package into `consumerDir`.
 *
 * @param repoRoot - Repository root.
 * @param consumerDir - The consumer's temporary directory.
 * @param names - The Runtime's own harness files in `scripts/consumers`.
 * @returns Resolves once every file is copied.
 * @throws {Error} When a source file is missing (`fs.cp` error).
 * @example
 * ```ts
 * await copyConsumerFiles(repoRoot, dir, ["deno-consumer.ts"]);
 * ```
 */
export declare function copyConsumerFiles(repoRoot: string, consumerDir: string, names: readonly string[]): Promise<void>;

/** Options for a `verify-package` child process. */
export interface RunCommandOptions {
  /** Working directory. @default repoRoot */
  readonly cwd?: string;
  /** Child environment. @default process.env */
  readonly env?: NodeJS.ProcessEnv;
  /** Capture stdout/stderr instead of inheriting them. @default false */
  readonly capture?: boolean;
  /** Kills the child (SIGKILL) and throws when it runs longer. @default undefined */
  readonly timeoutMs?: number;
}

/** Host integration the Runtime consumers need from `verify-package.mjs`. */
export interface RuntimeConsumerDeps {
  /** Repository root. */
  readonly repoRoot: string;
  /** Runs npm with `args`; throws on a non-zero exit or timeout. */
  readonly runNpm: (args: readonly string[], options?: RunCommandOptions) => unknown;
  /** Runs `command`; throws on a non-zero exit or timeout. */
  readonly runCommand: (command: string, args: readonly string[], options?: RunCommandOptions) => { stdout: string };
  /** Lists the module specifiers a source file imports. */
  readonly extractModuleSpecifiers: (fileName: string, content: string) => string[];
}

/**
 * Edge Runtime consumer: installs the tarball, proves esbuild `platform: "neutral"` rejects the Node-leak canary,
 * then runs a neutral bundle per {@link EDGE_CONDITION_SETS} in a Web-globals-only vm context via
 * {@link runEdgeWorker}.
 *
 * @param consumerDir - The consumer's temporary directory.
 * @param tarballPath - Absolute path of the packed tarball.
 * @param pkg - The repository `package.json`.
 * @param deps - Host integration from `verify-package.mjs`.
 * @returns Resolves when every condition set passed.
 * @throws {Error} On any failure (install, specifier mismatch, canary, bundle, smoke, timeout); per-condition-set
 *   failures read `Edge <label>: …`.
 * @example
 * ```ts
 * await verifyEdgeConsumer(dir, tarballPath, pkg, { repoRoot, runNpm, extractModuleSpecifiers });
 * ```
 */
export declare function verifyEdgeConsumer(
  consumerDir: string,
  tarballPath: string,
  pkg: ConsumerPackageJson,
  deps: Pick<RuntimeConsumerDeps, "repoRoot" | "runNpm" | "extractModuleSpecifiers">,
): Promise<void>;

/** Options for {@link runEdgeWorker}. */
export interface RunEdgeWorkerOptions {
  /** Deadline for bundle evaluation and for the whole run. @default EDGE_RUN_DEADLINE_MS */
  readonly deadlineMs?: number;
  /** Where unhandled rejections / uncaught exceptions are trapped during the run. @default process */
  readonly processEvents?: HostFailureEvents;
  /** Creates the sandbox; a throw is reported as `Edge <label>: …` after the listeners are removed. @default createWebGlobalsContext */
  readonly createContext?: (options: WebGlobalsContextOptions) => WebGlobalsContext;
}

/**
 * Evaluates one edge bundle (an IIFE assigning `__pelenWorker`) in a fresh Web-globals-only context and runs the
 * smoke and chat round-trips. Bundle evaluation and the run are bounded by `deadlineMs` (so a synchronous infinite
 * loop in evaluation fails too); a throw in a sandbox timer callback or an unhandled rejection while the run is in
 * flight fails the run instead of crashing the host. Sandbox timers and the temporary listeners are removed
 * afterwards.
 *
 * @param source - The bundle's JavaScript.
 * @param label - Condition-set label, e.g. `workerd`.
 * @param expectedSpecifiers - Web Entry Points the worker must load (its smoke reports the count).
 * @param options - Deadline, host event source and sandbox factory.
 * @returns The smoke response body.
 * @throws {Error} `Edge <label>: …` on any failure, including `Edge <label>: timed out`.
 * @example
 * ```ts
 * const smokeText = await runEdgeWorker(result.outputFiles[0].text, "workerd", webConsumerSpecifiers());
 * ```
 */
export declare function runEdgeWorker(
  source: string,
  label: string,
  expectedSpecifiers: readonly string[],
  options?: RunEdgeWorkerOptions,
): Promise<string>;

/**
 * Absolute path of the `bun` binary, resolved by Bun itself (so PATH stubs cannot shadow it).
 *
 * @param deps - `runCommand` from `verify-package.mjs`.
 * @returns The executable path.
 * @throws {Error} `Bun consumer: …` when Bun prints no path.
 * @example
 * ```ts
 * const bunPath = resolveBunPath({ runCommand });
 * ```
 */
export declare function resolveBunPath(deps: Pick<RuntimeConsumerDeps, "runCommand">): string;

/**
 * Bun-only Runtime consumer: `bun install` of the tarball, then `bun-consumer.mjs` under Bun with a failing `node`
 * stub first on PATH (import-graph walk, canary, `Bun.serve` round-trip, shared smoke checks).
 *
 * @param consumerDir - The consumer's temporary directory.
 * @param tarballPath - Absolute path of the packed tarball.
 * @param pkg - The repository `package.json`.
 * @param deps - Host integration from `verify-package.mjs`.
 * @returns Resolves when the consumer passed.
 * @throws {Error} `Bun consumer: …` on any failure, including install or run timeouts.
 * @example
 * ```ts
 * await verifyBunConsumer(dir, tarballPath, pkg, { repoRoot, runCommand });
 * ```
 */
export declare function verifyBunConsumer(
  consumerDir: string,
  tarballPath: string,
  pkg: ConsumerPackageJson,
  deps: Pick<RuntimeConsumerDeps, "repoRoot" | "runCommand">,
): Promise<void>;

/**
 * `deno run` permission flags shared by both Deno consumer runs: network limited to 127.0.0.1, reads allowed,
 * writes, subprocesses, FFI and system info denied (env permissions are added per mode).
 *
 * @example
 * ```ts
 * runCommand("deno", [...DENO_BASE_FLAGS, "--allow-env=OPENAI_API_KEY", "deno-consumer.ts", "--mode=detected-env"]);
 * ```
 */
export declare const DENO_BASE_FLAGS: readonly string[];

/**
 * Deno Runtime consumer: `npm install` of the tarball, `deno.json` with `nodeModulesDir: "manual"`, `deno check` of
 * `deno-consumer.ts` (Deno's own types; it imports `npm:@pelen/kit/*` and no `node:*`), then `deno-consumer.ts`
 * twice with `OPENAI_API_KEY` set in the child environment: `--mode=explicit-env` under `--deny-env` (import-graph
 * walk from `npm:` specifiers, canary, `readEnv` sees nothing although the key is set, explicit Env Source
 * `Deno.serve` round-trip, shared smoke checks) and `--mode=detected-env` under `--allow-env=OPENAI_API_KEY`
 * (`readEnv` detects the key; the router reads it itself).
 *
 * @param consumerDir - The consumer's temporary directory.
 * @param tarballPath - Absolute path of the packed tarball.
 * @param pkg - The repository `package.json`.
 * @param deps - Host integration from `verify-package.mjs`.
 * @returns Resolves when both modes passed.
 * @throws {Error} `Deno consumer: …` on any failure, including type errors and install, check or run timeouts.
 * @example
 * ```ts
 * await verifyDenoConsumer(dir, tarballPath, pkg, { repoRoot, runNpm, runCommand });
 * ```
 */
export declare function verifyDenoConsumer(
  consumerDir: string,
  tarballPath: string,
  pkg: ConsumerPackageJson,
  deps: Pick<RuntimeConsumerDeps, "repoRoot" | "runNpm" | "runCommand">,
): Promise<void>;
