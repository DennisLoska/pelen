// Dev-only `.env` loading for vite.config.ts. Values go into process.env for the dev API server (server/dev.ts)
// and stay server side: they are never inlined into the client bundle.

/** A mutable environment, such as `process.env`. */
export type MutableEnv = Record<string, string | undefined>;

interface DotenvState {
  /** Keys set by the shell before the first config load; they always win over `.env`. */
  readonly shellKeys: ReadonlySet<string>;
  /** Keys this helper copied from `.env` on the previous config load. */
  injected: Set<string>;
}

// Vite re-imports vite.config.ts (and this module) when it restarts after a `.env` edit, so module state would
// be lost. The state lives on globalThis instead, under a registry symbol shared across re-imports.
const STATE = Symbol.for("pelen.starter-app.dotenv");

/**
 * Copies `.env` values into `env` on every config load, so adding, rotating or removing a key takes effect when
 * Vite restarts. Keys from a previous load are removed first; shell variables always win; empty values (such as
 * the blank keys in a copied `.env.example`) are never set.
 *
 * @param env - the environment to update, normally `process.env`.
 * @param load - reads the current `.env` values, e.g. `() => loadEnv(mode, root, "")`. It runs after the previous
 *   `.env` values were removed, so it never sees stale values.
 * @param holder - where the state between config loads is kept.
 * @default holder globalThis
 */
export function syncDotenv(env: MutableEnv, load: () => Record<string, string>, holder: object = globalThis): void {
  const box = holder as { [STATE]?: DotenvState };
  const state = (box[STATE] ??= { shellKeys: new Set(Object.keys(env)), injected: new Set() });
  for (const key of state.injected) delete env[key];
  state.injected = new Set();
  for (const [key, value] of Object.entries(load())) {
    if (state.shellKeys.has(key) || value === "") continue;
    env[key] = value;
    state.injected.add(key);
  }
}
