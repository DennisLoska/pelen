// Runtime selection flags for `scripts/verify-package.mjs`: which extra
// Runtime consumers (Bun, Deno, edge) to verify beyond the Node baseline.

/** @typedef {import("./runtime-flags.d.mts").RuntimeName} RuntimeName */
/** @typedef {import("./runtime-flags.d.mts").RuntimeFlags} RuntimeFlags */
/** @typedef {import("./runtime-flags.d.mts").RuntimeSelection} RuntimeSelection */

/** @type {readonly RuntimeName[]} */
export const RUNTIMES = Object.freeze(["bun", "deno", "edge"]);

/**
 * @param {readonly string[]} argv
 * @returns {RuntimeFlags}
 */
export function parseRuntimeFlags(argv) {
  /** @type {Set<RuntimeName> | undefined} */
  let runtimes;
  let requireRuntimes = false;
  let runtimeOnly = false;
  for (const arg of argv) {
    if (arg === "--bun") {
      runtimes = new Set([...(runtimes ?? []), "bun"]);
      requireRuntimes = true;
    } else if (arg === "--require-runtimes") {
      requireRuntimes = true;
    } else if (arg === "--runtime-only") {
      runtimeOnly = true;
    } else if (arg.startsWith("--runtimes=")) {
      const names = arg
        .slice("--runtimes=".length)
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);
      if (names.length === 0) throw new Error("--runtimes= needs at least one of bun, deno, edge");
      for (const name of names) {
        if (!RUNTIMES.includes(/** @type {RuntimeName} */ (name))) {
          throw new Error(`Unknown runtime "${name}" in --runtimes (expected bun, deno, edge)`);
        }
      }
      runtimes = new Set([...(runtimes ?? []), .../** @type {RuntimeName[]} */ (names)]);
    } else {
      throw new Error(`Unknown verify-package flag: ${arg}`);
    }
  }
  return { runtimes: runtimes === undefined ? undefined : [...runtimes].sort(), requireRuntimes, runtimeOnly };
}

/**
 * @param {RuntimeFlags} flags
 * @param {(runtime: RuntimeName) => boolean} isAvailable
 * @returns {RuntimeSelection}
 */
export function resolveRuntimeSelection(flags, isAvailable) {
  const requested = flags.runtimes ?? RUNTIMES;
  /** @type {RuntimeName[]} */
  const selected = [];
  /** @type {RuntimeName[]} */
  const skipped = [];
  for (const runtime of requested) {
    if (isAvailable(runtime)) selected.push(runtime);
    else if (flags.requireRuntimes) {
      throw new Error(`${runtime} runtime required by --require-runtimes but its binary was not found`);
    } else skipped.push(runtime);
  }
  if (flags.runtimeOnly && selected.length === 0) throw new Error("--runtime-only selected no runtime to verify");
  return { selected, skipped, runtimeOnly: flags.runtimeOnly };
}

/**
 * @param {RuntimeName} runtime
 * @param {boolean} hasConsumer
 * @param {RuntimeFlags} flags
 * @returns {"run" | "unimplemented"}
 */
export function checkRuntimeConsumer(runtime, hasConsumer, flags) {
  if (hasConsumer) return "run";
  if (flags.requireRuntimes) {
    throw new Error(`${runtime} runtime required by --require-runtimes but its consumer is not implemented yet`);
  }
  return "unimplemented";
}
