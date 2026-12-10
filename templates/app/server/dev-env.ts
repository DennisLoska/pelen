// Dev-only `.env` loading for vite.config.ts. Values go into process.env for the dev API server (server/dev.ts)
// and stay server side: they are never inlined into the client bundle.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/** A mutable environment, such as `process.env`. */
export type MutableEnv = Record<string, string | undefined>;

/** Options for {@link syncDotenv}. */
export interface SyncDotenvOptions {
  /**
   * Reads the raw values of each `.env` file, without the environment overlay that Vite's `loadEnv` applies, e.g.
   * `() => readDotenvFiles(mode, root)`. Only called on the first config load.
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
 * Some runtimes (Bun, `node --env-file`) preload `.env` into the environment before vite.config.ts runs and never
 * reload it. So on the first load, a key whose value equals its value in one of the `.env` files counts as coming
 * from `.env`, not from the shell. This check always runs: it is runtime-independent, and the only cost is that a
 * shell variable with exactly its `.env` value follows later `.env` edits.
 *
 * @param env - the environment to update, normally `process.env`.
 * @param load - reads the current `.env` values, e.g. `() => loadEnv(mode, root, "")`. It runs after the previous
 *   `.env` values were removed, so it never sees stale values.
 * @param options - the raw `.env` file reader and the state holder.
 */
export function syncDotenv(env: MutableEnv, load: () => Record<string, string>, options: SyncDotenvOptions = {}): void {
  const box = (options.holder ?? globalThis) as { [STATE]?: DotenvState };
  const state = (box[STATE] ??= firstLoadState(env, options.files?.() ?? []));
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

function firstLoadState(env: MutableEnv, files: readonly Record<string, string>[]): DotenvState {
  const shellKeys = new Set<string>();
  const injected = new Set<string>();
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && files.some((file) => file[key] === value)) injected.add(key);
    else shellKeys.add(key);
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
