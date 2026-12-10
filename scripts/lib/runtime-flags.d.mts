/** A Runtime verified by a dedicated `verify-package` tarball consumer (Node is always verified). */
export type RuntimeName = "bun" | "deno" | "edge";

/** Parsed `verify-package` runtime flags. */
export interface RuntimeFlags {
  /** Runtimes named by `--runtimes=` / `--bun`, sorted; `undefined` requests every Runtime (missing binaries are skipped, or fail under `--require-runtimes`). @default undefined */
  readonly runtimes: RuntimeName[] | undefined;
  /** `--require-runtimes` (implied by `--bun`): a missing binary for any requested Runtime (every Runtime when `--runtimes=` is absent) fails instead of being skipped. @default false */
  readonly requireRuntimes: boolean;
  /** `--runtime-only`: skip the Node bare/server/React/Solid/site consumers and verify only selected Runtimes. @default false */
  readonly runtimeOnly: boolean;
}

/** The Runtimes a `verify-package` run verifies, resolved against the binaries present on the host. */
export interface RuntimeSelection {
  /** Runtimes whose consumers run. */
  readonly selected: RuntimeName[];
  /** Requested Runtimes skipped because their binary is missing (only without `--require-runtimes`). */
  readonly skipped: RuntimeName[];
  /** Mirrors {@link RuntimeFlags.runtimeOnly}. */
  readonly runtimeOnly: boolean;
}

/** Every Runtime `--runtimes=` accepts, in canonical order. */
export declare const RUNTIMES: readonly RuntimeName[];

/**
 * Parses `verify-package` CLI flags: `--runtimes=<list>`, `--require-runtimes`,
 * `--runtime-only` and the CI alias `--bun` (= `--runtimes=bun --require-runtimes`).
 *
 * @param argv - Arguments after the script path, e.g. `process.argv.slice(2)`.
 * @returns The parsed flags; repeated `--runtimes=` lists are merged and de-duplicated.
 * @throws {Error} On an unknown flag, an unknown Runtime name, or an empty `--runtimes=` list.
 * @example
 * ```ts
 * import { parseRuntimeFlags } from "./runtime-flags.mjs";
 * parseRuntimeFlags(["--runtimes=deno,edge", "--runtime-only"]);
 * // => { runtimes: ["deno", "edge"], requireRuntimes: false, runtimeOnly: true }
 * ```
 */
export declare function parseRuntimeFlags(argv: readonly string[]): RuntimeFlags;

/**
 * Resolves parsed flags against the Runtimes available on this host.
 *
 * @param flags - Output of {@link parseRuntimeFlags}.
 * @param isAvailable - Reports whether a Runtime can run here (e.g. its binary answers `--version`; `edge` is always available).
 * @returns The selected and skipped Runtimes.
 * @throws {Error} When `--require-runtimes` is set and a requested Runtime is missing, or `--runtime-only` selects nothing.
 * @example
 * ```ts
 * import { parseRuntimeFlags, resolveRuntimeSelection } from "./runtime-flags.mjs";
 * resolveRuntimeSelection(parseRuntimeFlags([]), (runtime) => runtime === "edge");
 * // => { selected: ["edge"], skipped: ["bun", "deno"], runtimeOnly: false }
 * ```
 */
export declare function resolveRuntimeSelection(
  flags: RuntimeFlags,
  isAvailable: (runtime: RuntimeName) => boolean,
): RuntimeSelection;

/**
 * Decides what `verify-package` does with a selected Runtime: run its consumer,
 * or (only when the Runtime is not required) report it as not implemented yet.
 * A selected Runtime under `--require-runtimes` (explicit or implied by `--bun`)
 * must have a consumer, so a missing one can never pass silently.
 *
 * @param runtime - A Runtime from {@link RuntimeSelection.selected}.
 * @param hasConsumer - Whether `verify-package` registered a consumer for `runtime`.
 * @param flags - Output of {@link parseRuntimeFlags}.
 * @returns `"run"` when the consumer exists; `"unimplemented"` when it is missing and not required.
 * @throws {Error} When the consumer is missing and `--require-runtimes` is set.
 * @example
 * ```ts
 * import { checkRuntimeConsumer, parseRuntimeFlags } from "./runtime-flags.mjs";
 * checkRuntimeConsumer("deno", false, parseRuntimeFlags([])); // => "unimplemented"
 * checkRuntimeConsumer("bun", true, parseRuntimeFlags(["--bun"])); // => "run"
 * ```
 */
export declare function checkRuntimeConsumer(
  runtime: RuntimeName,
  hasConsumer: boolean,
  flags: RuntimeFlags,
): "run" | "unimplemented";
