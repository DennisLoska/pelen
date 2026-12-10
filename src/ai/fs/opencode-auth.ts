import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { CredentialSource } from "../env.js";
import { resolveHomeDir } from "./home.js";

/** Options for {@link openCodeAuthFile}. */
export interface OpenCodeAuthFileOptions {
  /**
   * Path to OpenCode's `auth.json`.
   *
   * @default `<home>/.local/share/opencode/auth.json`, resolved on every call
   */
  readonly path?: string;
}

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

/**
 * Credential Source reading the OpenCode Go key (`"opencode-go".key`) from
 * OpenCode's `auth.json`. Reads lazily on every resolution (never at
 * construction), so rotated keys are seen. Node, Bun and Deno (`--allow-read`).
 *
 * @param options - Optional explicit `path`.
 * @returns A Credential Source resolving to the key, or `undefined` when the
 *   file is missing, unreadable, not JSON or has no `opencode-go` key. Never
 *   rejects.
 * @example
 * ```ts
 * import { opencodeGo, pelen } from "@pelen/kit/ai";
 * import { openCodeAuthFile } from "@pelen/kit/ai/fs";
 *
 * const router = pelen()
 *   .use(opencodeGo({ defaultModel: "glm-5", credentialSource: openCodeAuthFile() }))
 *   .build();
 * ```
 */
export function openCodeAuthFile(options?: OpenCodeAuthFileOptions): CredentialSource {
  const explicitPath = nonEmpty(options?.path);
  return async () => {
    const authPath =
      explicitPath ?? join(resolveHomeDir(), ".local", "share", "opencode", "auth.json");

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
  };
}
