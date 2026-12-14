// Dev-only `.env` loading for vite.config.ts. Values go into process.env for the dev API server (server/dev.ts)
// and stay server side: they are never inlined into the client bundle.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

/** A mutable environment, such as `process.env`. */
export type MutableEnv = Record<string, string | undefined>;

function tryRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Raw runtime preloads whose final source is a file Vite reloads for this mode. */
export function readPreloadedDotenv(
  mode: string,
  dir: string,
  options: { globals?: { Bun?: unknown }; execArgv?: readonly string[]; env?: MutableEnv } = {},
): Record<string, string> {
  const { globals = globalThis as { Bun?: unknown }, execArgv = process.execArgv, env = process.env } = options;
  const runtimeFiles: string[] = [];
  if (globals.Bun !== undefined) {
    const nodeEnv = env.NODE_ENV || "development";
    runtimeFiles.push(".env", `.env.${nodeEnv}`);
    if (nodeEnv !== "test") runtimeFiles.push(".env.local");
    runtimeFiles.push(`.env.${nodeEnv}.local`);
  }

  // Node rejects both env-file flags in NODE_OPTIONS. Only explicit CLI paths apply.
  for (let index = 0; index < execArgv.length; index += 1) {
    const match = /^--env-file(?:-if-exists)?(?:=(.*))?$/.exec(execArgv[index]!);
    if (!match) continue;
    const file = match[1] ?? execArgv[++index];
    if (file) runtimeFiles.push(file);
  }

  if (!runtimeFiles.length) return {};
  const managedPaths = new Set(
    [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`].map((name) => tryRealpath(resolve(dir, name))),
  );
  // A later custom file can override a managed key, so decide ownership after merging in preload order.
  const provenance = new Map<string, { value: string; managed: boolean }>();
  for (const file of runtimeFiles) {
    const path = resolve(dir, file);
    if (!existsSync(path)) continue;
    const managed = managedPaths.has(tryRealpath(path));
    for (const [key, value] of Object.entries(parseEnv(readFileSync(path, "utf8")))) {
      if (value !== undefined) provenance.set(key, { value, managed });
    }
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of provenance) {
    if (entry.managed) result[key] = entry.value;
  }
  return result;
}

/** Options for {@link syncDotenv}. */
export interface SyncDotenvOptions {
  /** Reads the runtime preload map on the first config load only. Defaults to an empty map. */
  readonly preloaded?: () => Record<string, string>;
  /**
   * Where the state between config loads is kept.
   * @default globalThis
   */
  readonly holder?: object;
}

interface DotenvState {
  /** Shell and unmanaged preload keys present before the first config load always win over `.env`. */
  readonly shellKeys: ReadonlySet<string>;
  /** Values supplied by `.env` on the previous config load. */
  injected: Map<string, string>;
}

// Vite re-imports vite.config.ts (and this module) when it restarts after a `.env` edit, so module state would
// be lost. The state lives on globalThis instead, under a registry symbol shared across re-imports.
const STATE = Symbol.for("pelen.starter-app.dotenv");

/**
 * Copies `.env` values into `env` on every config load, so adding, rotating or removing a key takes effect when
 * Vite restarts. Only unchanged values from a previous load are removed first. Shell variables always win.
 * Empty values (such as the blank keys in a copied `.env.example`) are never set. Keys set at runtime by a
 * plugin or server code after the first load are left alone.
 *
 * Plain Node treats every initial key as a shell variable. When the runtime preloads dotenv files (Bun or
 * Node with an env-file flag), only matching values last loaded from a file Vite manages follow later edits.
 * A shell variable identical to that effective value is indistinguishable and follows later edits too.
 *
 * @param env - the environment to update, normally `process.env`.
 * @param load - reads the current `.env` values, e.g. `() => loadEnv(mode, root, "")`. It runs after the previous
 *   `.env` values were removed, so it never sees stale values.
 * @param options - runtime preload reader and state holder.
 */
export function syncDotenv(env: MutableEnv, load: () => Record<string, string>, options: SyncDotenvOptions = {}): void {
  const box = (options.holder ?? globalThis) as { [STATE]?: DotenvState };
  const state = (box[STATE] ??= firstLoadState(env, options.preloaded?.() ?? {}));
  for (const [key, injectedValue] of state.injected) {
    if (env[key] === injectedValue) delete env[key];
  }
  state.injected = new Map();
  // Whatever is still set now came from the shell or was set at runtime: never overwrite it, never remove it.
  const present = new Set(Object.keys(env));
  for (const [key, value] of Object.entries(load())) {
    if (state.shellKeys.has(key) || present.has(key) || value === "") continue;
    env[key] = value;
    state.injected.set(key, value);
  }
}

function firstLoadState(env: MutableEnv, preloaded: Record<string, string>): DotenvState {
  const shellKeys = new Set<string>();
  const injected = new Map<string, string>();
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && Object.hasOwn(preloaded, key) && preloaded[key] === value) {
      injected.set(key, value);
    } else {
      shellKeys.add(key);
    }
  }
  return { shellKeys, injected };
}
