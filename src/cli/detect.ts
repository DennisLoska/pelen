import type { PackageManager, Runtime } from "./args.js";

/** The runtime-identifying globals the Scaffold CLI inspects (`globalThis.Bun`, `globalThis.Deno`). */
export interface RuntimeGlobals {
  /** Present when running under Bun. */
  Bun?: unknown;
  /** Present when running under Deno. */
  Deno?: unknown;
}

const USER_AGENT_PREFIXES: readonly PackageManager[] = ["pnpm", "yarn", "bun", "npm"];

/**
 * Detects the runtime executing the Scaffold CLI: Deno, then Bun, then Node.
 *
 * @param g - Globals to inspect. @default globalThis
 * @returns `"deno"`, `"bun"` or `"node"`.
 *
 * @example
 * ```ts
 * detectRuntime(); // "node" under Node
 * detectRuntime({ Bun: {} }); // "bun"
 * ```
 */
export function detectRuntime(g: RuntimeGlobals = globalThis as RuntimeGlobals): Runtime {
  if (g.Deno !== undefined) return "deno";
  if (g.Bun !== undefined) return "bun";
  return "node";
}

/**
 * Detects the package manager that launched the Scaffold CLI. The `npm_config_user_agent` prefix
 * (`pnpm/`, `yarn/`, `bun/`, `npm/`, set by `npx`, `pnpm dlx`, `yarn dlx`, `bunx`) wins; otherwise
 * Deno, then Bun, are detected from runtime globals; otherwise `npm`.
 *
 * @param env - Environment variables, e.g. `process.env`.
 * @param g - Globals to inspect. @default globalThis
 * @returns The package manager to install with.
 *
 * @example
 * ```ts
 * detectPackageManager({ npm_config_user_agent: "pnpm/9.0.0 npm/? node/v24" }); // "pnpm"
 * ```
 */
export function detectPackageManager(
  env: Readonly<Record<string, string | undefined>>,
  g: RuntimeGlobals = globalThis as RuntimeGlobals,
): PackageManager {
  const userAgent = env.npm_config_user_agent ?? "";
  for (const pm of USER_AGENT_PREFIXES) {
    if (userAgent.startsWith(`${pm}/`)) return pm;
  }
  if (g.Deno !== undefined) return "deno";
  if (g.Bun !== undefined) return "bun";
  return "npm";
}
