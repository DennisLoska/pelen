// Dev-only `.env` loading for vite.config.ts. Values go into process.env for the dev API server (server/dev.ts)
// and stay server side: they are never inlined into the client bundle.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/** A mutable environment, such as `process.env`. */
export type MutableEnv = Record<string, string | undefined>;

/** Whether the runtime can have loaded dotenv values before Vite starts. */
export function runtimePreloadsDotenv(
  globals: { Bun?: unknown } = globalThis as { Bun?: unknown },
  execArgv: readonly string[] = process.execArgv,
): boolean {
  return ("Bun" in globals && globals.Bun !== undefined) ||
    execArgv.some((arg) => /^--env-file(?:-if-exists)?(?:=|$)/.test(arg));
}

/** Options for {@link syncDotenv}. */
export interface SyncDotenvOptions {
  /**
   * Whether the runtime preloads dotenv files before the first config load.
   * @default runtimePreloadsDotenv()
   */
  readonly preloaded?: boolean;
  /**
   * Reads the raw values of each `.env` file, without the environment overlay that Vite's `loadEnv` applies, e.g.
   * `() => readDotenvFiles(mode, root)`. Lowest priority first. Only called on the first load if preloaded.
   * @default () => []
   */
  readonly files?: () => readonly Record<string, string>[];
  /**
   * Where the state between config loads is kept.
   * @default globalThis
   */
  readonly holder?: object;
}

interface DotenvState {
  /** Keys set by the shell before the first config load; they always win over `.env`. */
  readonly shellKeys: ReadonlySet<string>;
  /** Keys that came from `.env` on the previous config load. */
  injected: Set<string>;
}

// Vite re-imports vite.config.ts (and this module) when it restarts after a `.env` edit, so module state would
// be lost. The state lives on globalThis instead, under a registry symbol shared across re-imports.
const STATE = Symbol.for("pelen.starter-app.dotenv");

/**
 * Copies `.env` values into `env` on every config load, so adding, rotating or removing a key takes effect when
 * Vite restarts. Keys from a previous load are removed first; shell variables always win; empty values (such as
 * the blank keys in a copied `.env.example`) are never set; keys set at runtime (by a plugin or server code) after
 * the first load are left alone.
 *
 * Plain Node treats every initial key as a shell variable. When the runtime preloads dotenv files (Bun or
 * Node with an env-file flag), only initial values matching the highest-priority file for that key count as
 * preloaded. A shell variable identical to that effective value is indistinguishable and follows later edits.
 *
 * @param env - the environment to update, normally `process.env`.
 * @param load - reads the current `.env` values, e.g. `() => loadEnv(mode, root, "")`. It runs after the previous
 *   `.env` values were removed, so it never sees stale values.
 * @param options - preload detection override, raw `.env` file reader and state holder.
 */
export function syncDotenv(env: MutableEnv, load: () => Record<string, string>, options: SyncDotenvOptions = {}): void {
  const box = (options.holder ?? globalThis) as { [STATE]?: DotenvState };
  const state = (box[STATE] ??= firstLoadState(env, options));
  for (const key of state.injected) delete env[key];
  state.injected = new Set();
  // Whatever is still set now came from the shell or was set at runtime: never overwrite it, never remove it.
  const present = new Set(Object.keys(env));
  for (const [key, value] of Object.entries(load())) {
    if (state.shellKeys.has(key) || present.has(key) || value === "") continue;
    env[key] = value;
    state.injected.add(key);
  }
}

function firstLoadState(env: MutableEnv, options: SyncDotenvOptions): DotenvState {
  const shellKeys = new Set(Object.keys(env));
  const injected = new Set<string>();
  if (!(options.preloaded ?? runtimePreloadsDotenv())) return { shellKeys, injected };

  const effective: Record<string, string> = {};
  for (const file of options.files?.() ?? []) Object.assign(effective, file);
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && Object.hasOwn(effective, key) && effective[key] === value) {
      shellKeys.delete(key);
      injected.add(key);
    }
  }
  return { shellKeys, injected };
}

/**
 * Parses the `.env` files Vite reads for `mode` (`.env`, `.env.local`, `.env.[mode]`, `.env.[mode].local`), skipping
 * missing ones. Values are raw: no variable expansion and no environment overlay.
 *
 * @param mode - the Vite mode, e.g. `"development"`.
 * @param dir - the directory holding the `.env` files.
 * @returns one record per existing file, in Vite's priority order (lowest first).
 */
export function readDotenvFiles(mode: string, dir: string): Record<string, string>[] {
  return [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`]
    .map((name) => join(dir, name))
    .filter((path) => existsSync(path))
    .map((path) => parseEnv(readFileSync(path, "utf8")) as Record<string, string>);
}
