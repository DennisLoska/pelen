import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { providerId } from "../config.js";
import { envAccessDenied, readEnv, type EnvSource } from "../env.js";
import type { OpenCodeGoConfig, ProviderConfig } from "../types.js";

const LOCAL_PLACEHOLDER_KEY = "local";

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveHomeDir(): string {
  const fromEnv =
    process.platform === "win32"
      ? process.env.USERPROFILE?.trim() || process.env.HOME?.trim()
      : process.env.HOME?.trim() || process.env.USERPROFILE?.trim();
  return fromEnv || homedir();
}

async function readOpenCodeGoAuthKey(config: OpenCodeGoConfig): Promise<string | undefined> {
  const authPath =
    nonEmpty(config.authFile) ??
    join(resolveHomeDir(), ".local", "share", "opencode", "auth.json");

  let raw: string;
  try {
    raw = await readFile(authPath, "utf8");
  } catch {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }

  if (!isRecord(parsed) || !Object.hasOwn(parsed, "opencode-go")) {
    return undefined;
  }

  const entry = parsed["opencode-go"];
  if (!isRecord(entry) || !Object.hasOwn(entry, "key")) {
    return undefined;
  }

  return nonEmpty(entry.key);
}

/** Environment variables read for keyed providers. */
export const CREDENTIAL_ENV_VARS = {
  "opencode-go": "OPENCODE_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
} as const;

/** Options for {@link resolveCredential}. */
export interface ResolveCredentialOptions {
  /**
   * Router-level Env Source; the provider's own `env` wins when both are set.
   *
   * @default undefined (the Runtime environment is detected)
   */
  readonly env?: EnvSource;
}

async function fromCredentialSource(
  config: ProviderConfig,
  env: EnvSource | undefined,
): Promise<string | undefined> {
  const source = config.credentialSource;
  if (typeof source !== "function") {
    return undefined;
  }
  try {
    return nonEmpty(await source({ provider: providerId(config), kind: config.kind, env }));
  } catch {
    // A failing Credential Source counts as "no key"; its message never surfaces.
    return undefined;
  }
}

/**
 * Resolves a provider key: explicit `apiKey`, then the Env Source (the
 * provider's `env`, else `options.env`, else the detected Runtime
 * environment), then the Credential Source. `openai-compatible` falls back to
 * the `"local"` placeholder; `custom` providers have no key.
 *
 * @param config - Provider registration.
 * @param options - Router-level Env Source.
 * @returns The trimmed key, or `undefined` when none resolved. Never throws.
 * @example
 * ```ts
 * import { openai, resolveCredential } from "@pelen/kit/ai";
 *
 * const key = await resolveCredential(openai({ defaultModel: "gpt-5.1-mini" }), {
 *   env: { OPENAI_API_KEY: "sk-test-example" },
 * });
 * ```
 */
export async function resolveCredential(
  config: ProviderConfig,
  options?: ResolveCredentialOptions,
): Promise<string | undefined> {
  const env = config.env ?? options?.env;
  switch (config.kind) {
    case "custom":
      return undefined;

    case "openai-compatible":
      return (
        nonEmpty(config.apiKey) ??
        (await fromCredentialSource(config, env)) ??
        LOCAL_PLACEHOLDER_KEY
      );

    case "opencode-go":
    case "openai":
    case "anthropic": {
      const resolved =
        nonEmpty(config.apiKey) ??
        readEnv(CREDENTIAL_ENV_VARS[config.kind], env) ??
        (await fromCredentialSource(config, env));
      if (resolved !== undefined || config.kind !== "opencode-go") {
        return resolved;
      }
      // Legacy auth.json fallback; moves to `@pelen/kit/ai/fs` (T5).
      return readOpenCodeGoAuthKey(config);
    }
  }
}

/**
 * @internal Static, value-free diagnostic for a keyed provider whose key did
 * not resolve. Names the checked sources and variables, never their values.
 */
export function describeMissingCredential(
  config: ProviderConfig,
  options?: ResolveCredentialOptions,
): string | undefined {
  if (config.kind !== "openai" && config.kind !== "anthropic" && config.kind !== "opencode-go") {
    return undefined;
  }
  const env = config.env ?? options?.env;
  const variable = CREDENTIAL_ENV_VARS[config.kind];
  const envLabel = env === undefined ? "detected runtime environment" : "explicit Env Source";
  const sourceLabel =
    config.credentialSource === undefined
      ? "no credentialSource is configured"
      : "the configured credentialSource";
  let hint = `Checked apiKey, the ${envLabel} (${variable}) and ${sourceLabel}.`;
  if (env === undefined && envAccessDenied(variable)) {
    hint += ` Deno denied environment access; run with --allow-env=${variable}.`;
  }
  if (config.kind === "opencode-go" && config.credentialSource === undefined) {
    hint +=
      ' On Node, Bun or Deno, read OpenCode\'s auth.json with credentialSource: openCodeAuthFile() from "@pelen/kit/ai/fs".';
  }
  return hint;
}
