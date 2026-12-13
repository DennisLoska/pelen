import type { ProviderConfig } from "./types.js";

/**
 * Env Source: where the Router and providers read environment variables from.
 *
 * Either an object whose properties are read by name (`process.env`,
 * `Bun.env`, a Cloudflare Workers `env` bindings object, including one typed
 * by an `interface Env { ... }` without an index signature), an object with
 * a `.get(name)` method (a `Map`, `Deno.env`), or a lookup function
 * (`(name) => Deno.env.get(name)`). A string property wins; `.get(name)` is
 * consulted only when the property is not a string. Non-string values (for
 * example a Workers KV binding) are ignored, and a throwing `.get(name)` (for
 * example Deno permission denied) counts as missing. When no Env
 * Source is given, the Runtime's environment is detected: `Deno.env`, then
 * `process.env`, then `Bun.env`.
 *
 * @example
 * ```ts
 * import { readEnv, type EnvSource } from "@pelen/kit/ai";
 *
 * const fromRecord: EnvSource = { OPENAI_API_KEY: "sk-test-example" };
 * const fromMap: EnvSource = new Map([["OPENAI_API_KEY", "sk-test-example"]]);
 * const fromLookup: EnvSource = (name) => (name === "OPENAI_API_KEY" ? "sk-test-example" : undefined);
 *
 * readEnv("OPENAI_API_KEY", fromRecord); // "sk-test-example"
 * readEnv("OPENAI_API_KEY", fromMap); // "sk-test-example"
 * readEnv("OPENAI_API_KEY", fromLookup); // "sk-test-example"
 * ```
 */
export type EnvSource = object | ((name: string) => string | undefined);

/**
 * Context passed to a {@link CredentialSource}.
 *
 * @example
 * ```ts
 * import { readEnv, type CredentialSourceContext } from "@pelen/kit/ai";
 *
 * function vaultKeyFor({ provider, kind, env }: CredentialSourceContext): string | undefined {
 *   if (kind === "custom") return undefined;
 *   return readEnv(`VAULT_${provider.toUpperCase().replaceAll("-", "_")}_KEY`, env);
 * }
 * ```
 */
export interface CredentialSourceContext {
  /** Provider id, for example `"openai"` or a custom `id`. */
  readonly provider: string;
  /** Provider kind, for example `"openai"` or `"opencode-go"`. */
  readonly kind: ProviderConfig["kind"];
  /** The Env Source in effect for this provider, or `undefined` for Runtime detection. */
  readonly env: EnvSource | undefined;
}

/**
 * Lazy resolver for a Provider's API key.
 *
 * OpenAI, Anthropic and OpenCode Go consult this source after `apiKey` and
 * the Env Source. OpenAI-compatible Providers consult it after `apiKey` and
 * before the `local` placeholder. Custom Providers handle their own credentials.
 *
 * Called at operation time (never at construction), so rotated secrets are
 * picked up. A source that throws, rejects, or returns a blank string is
 * treated as "no key".
 *
 * @param context - The provider being resolved and the Env Source in effect.
 * @returns The key, or `undefined` when this source has none.
 * @example
 * ```ts
 * import { readEnv, type CredentialSource } from "@pelen/kit/ai";
 *
 * const fromVault: CredentialSource = async ({ provider, env }) => {
 *   if (provider !== "openai") return undefined;
 *   return readEnv("VAULT_OPENAI_KEY", env);
 * };
 * ```
 */
export type CredentialSource = (
  context: CredentialSourceContext,
) => string | undefined | Promise<string | undefined>;

/** Structural view of the Runtime globals; avoids relying on `@types/node`, Deno or Bun types. */
interface RuntimeEnvGlobals {
  readonly Deno?: { readonly env?: { get?(name: string): string | undefined } };
  readonly process?: { readonly env?: Record<string, string | undefined> };
  readonly Bun?: { readonly env?: Record<string, string | undefined> };
}

const deniedNames = new Set<string>();

function normalize(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Normalizes a lookup-function or `.get(name)` result. An async result (for
 * example a Workers KV namespace passed as `env`) is not a string: its
 * rejection is swallowed so `readEnv` never surfaces an unhandled rejection.
 */
function normalizeResult(value: unknown): string | undefined {
  if (value !== null && (typeof value === "object" || typeof value === "function")) {
    try {
      const then = (value as { readonly then?: unknown }).then;
      if (typeof then === "function") {
        (then as (onFulfilled: undefined, onRejected: () => void) => unknown).call(value, undefined, () => {});
      }
    } catch {
      // A throwing `then` getter or call is still "no value".
    }
    return undefined;
  }
  return normalize(value);
}

function readFromSource(name: string, source: EnvSource): string | undefined {
  try {
    if (typeof source === "function") {
      return normalizeResult((source as (name: string) => unknown)(name));
    }
    // Prototype members (`constructor`, `toString`) are functions, so they are never values.
    const property = (source as Readonly<Record<string, unknown>>)[name];
    if (typeof property === "string") return normalize(property);
    // `.get(name)` sources (a `Map`, `Deno.env`); a string property such as a
    // Workers binding always wins.
    const get = (source as { readonly get?: unknown }).get;
    if (typeof get === "function") {
      return normalizeResult((get as (name: string) => unknown).call(source, name));
    }
    return undefined;
  } catch {
    // A throwing getter or `.get(name)` (for example Deno permission denied) is "no value".
    return undefined;
  }
}

/**
 * @internal Detects `name` in the given Runtime globals (`Deno.env`, then
 * `process.env`, then `Bun.env`). Exposed for tests; never throws.
 */
export function detectEnvIn(globals: object, name: string): string | undefined {
  const runtime = globals as RuntimeEnvGlobals;
  try {
    const denoEnv = runtime.Deno?.env;
    const denoGet = denoEnv?.get;
    if (typeof denoGet === "function") {
      try {
        const value = normalize(denoGet.call(denoEnv, name));
        deniedNames.delete(name);
        if (value !== undefined) return value;
      } catch {
        // Deno `NotCapable`/`PermissionDenied` (--deny-env, unlisted --allow-env).
        deniedNames.add(name);
      }
    }
  } catch {
    // Hostile `Deno` global getters.
  }
  try {
    const value = normalize(runtime.process?.env?.[name]);
    if (value !== undefined) return value;
  } catch {
    // Restricted env object (Deno --deny-env proxy, sandboxed runtimes).
  }
  try {
    return normalize(runtime.Bun?.env?.[name]);
  } catch {
    return undefined;
  }
}

/**
 * Reads one environment variable without throwing and without caching.
 *
 * @param name - Variable name, for example `"OPENAI_API_KEY"`.
 * @param source - Explicit Env Source. When given, it is authoritative and only
 *   this source is read: its string property `name`, else its `.get(name)`
 *   (a `Map`, `Deno.env`), or the lookup function. When omitted, `Deno.env`,
 *   then `process.env`, then `Bun.env` are tried.
 * @returns The trimmed value, or `undefined` when missing, blank, not a string
 *   (for example a Workers KV binding) or not readable (Deno permission denied,
 *   a throwing `.get(name)` or lookup function).
 * @example
 * ```ts
 * import { readEnv } from "@pelen/kit/ai";
 *
 * interface Env {
 *   OPENAI_API_KEY?: string;
 * }
 *
 * export default {
 *   fetch(_request: Request, env: Env): Response {
 *     const key = readEnv("OPENAI_API_KEY", env);
 *     return new Response(key === undefined ? "missing" : "configured");
 *   },
 * };
 * ```
 */
export function readEnv(name: string, source?: EnvSource): string | undefined {
  if (typeof name !== "string" || name.length === 0) return undefined;
  return source !== undefined ? readFromSource(name, source) : detectEnvIn(globalThis, name);
}

/** @internal `true` when the last detected read of `name` was denied by Deno permissions. */
export function envAccessDenied(name: string): boolean {
  return deniedNames.has(name);
}

/**
 * @internal Runs `fn` with `process.env[name]` temporarily removed (restored in
 * `finally`). No-op where `process.env` is missing or not writable. Rethrows
 * whatever `fn` throws.
 */
export function withProcessEnvMasked<T>(name: string, fn: () => T): T {
  let env: Record<string, string | undefined> | undefined;
  let previous: string | undefined;
  let masked = false;
  try {
    env = (globalThis as RuntimeEnvGlobals).process?.env;
    if (env !== undefined && Object.hasOwn(env, name)) {
      previous = env[name];
      if (previous !== undefined) {
        delete env[name];
        masked = true;
      }
    }
  } catch {
    masked = false;
  }
  try {
    return fn();
  } finally {
    if (masked && env !== undefined) {
      try {
        env[name] = previous;
      } catch {
        // Ignore restore errors on restricted env objects.
      }
    }
  }
}
