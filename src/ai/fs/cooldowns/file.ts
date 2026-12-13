import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Cooldown, CooldownStore } from "../../types.js";
import { resolveHomeDir } from "../home.js";
import { withFileLock } from "./lock.js";

/** Options for {@link fileCooldownStore}. */
export interface FileCooldownStoreOptions {
  /**
   * JSON file holding the cooldown snapshot. Its directory is created on the
   * first write; the file is written atomically with mode `0600`.
   *
   * @default `$XDG_CACHE_HOME/pelen/cooldowns.json`, else `<home>/.cache/pelen/cooldowns.json`
   */
  path?: string;
  /**
   * Maximum time in milliseconds to wait for the cross-process write lock.
   *
   * @default 2000
   */
  lockTimeoutMs?: number;
}

interface CooldownSnapshot {
  version: 1;
  cooldowns: Cooldown[];
}

const DEFAULT_LOCK_TIMEOUT_MS = 2_000;
const VALID_REASONS: ReadonlySet<Cooldown["reason"]> = new Set([
  "rate_limited",
  "provider_unavailable",
  "timeout",
]);

function getErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error as { code?: unknown };
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function resolveCacheRoot(): string {
  const xdgCacheHome = process.env.XDG_CACHE_HOME?.trim();
  if (xdgCacheHome) {
    return xdgCacheHome;
  }
  return join(resolveHomeDir(), ".cache");
}

function resolveDefaultCooldownPath(): string {
  return join(resolveCacheRoot(), "pelen", "cooldowns.json");
}

function cloneCooldown(cooldown: Cooldown): Cooldown {
  return {
    key: cooldown.key,
    provider: cooldown.provider,
    until: cooldown.until,
    reason: cooldown.reason,
  };
}

function isValidCooldown(value: unknown): value is Cooldown {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.key === "string" &&
    candidate.key.length > 0 &&
    typeof candidate.provider === "string" &&
    candidate.provider.length > 0 &&
    typeof candidate.until === "number" &&
    Number.isFinite(candidate.until) &&
    typeof candidate.reason === "string" &&
    VALID_REASONS.has(candidate.reason as Cooldown["reason"])
  );
}

async function readActiveCooldowns(
  filePath: string,
  now: number,
): Promise<Map<string, Cooldown>> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if (getErrorCode(error) === "ENOENT") {
      return new Map();
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Map();
  }

  if (typeof parsed !== "object" || parsed === null) {
    return new Map();
  }

  const record = parsed as Record<string, unknown>;
  if (record.version !== 1 || !Array.isArray(record.cooldowns)) {
    return new Map();
  }

  const active = new Map<string, Cooldown>();
  for (const item of record.cooldowns) {
    if (!isValidCooldown(item) || item.until <= now) {
      continue;
    }

    const existing = active.get(item.key);
    if (!existing || item.until > existing.until) {
      active.set(item.key, cloneCooldown(item));
    }
  }

  return active;
}

async function writeSnapshotAtomic(filePath: string, snapshot: CooldownSnapshot): Promise<void> {
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  const payload = `${JSON.stringify(snapshot, null, 2)}\n`;

  let handle: FileHandle | undefined;
  let renamed = false;

  try {
    handle = await open(tempPath, "wx", 0o600);
    if (process.platform !== "win32") {
      await handle.chmod(0o600);
    }
    await handle.writeFile(payload, "utf8");
    await handle.close();
    handle = undefined;

    await rename(tempPath, filePath);
    renamed = true;
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (!renamed) {
      await unlink(tempPath).catch(() => {});
    }
  }
}

/**
 * Creates a file-backed {@link CooldownStore} for processes sharing a snapshot path.
 * Reads tolerate a missing or corrupt file (treated as empty); writes take a
 * cross-process lock, merge with the active cooldowns on disk (the later
 * `until` wins) and replace the file atomically. Node, Bun and Deno
 * (`--allow-read --allow-write --allow-env`).
 *
 * @param options - Optional snapshot `path` and `lockTimeoutMs`.
 * @returns A CooldownStore persisting to the snapshot file.
 * @remarks Store operations reject on filesystem errors other than a missing file.
 * If the lock cannot be acquired within `lockTimeoutMs`, `set` rejects with an
 * `Error`. When a write fails, the Router keeps the Cooldown in memory and emits
 * a `cooldown-store-error` event.
 * @example
 * ```ts
 * import { opencodeGo, pelen } from "@pelen/kit/ai";
 * import { fileCooldownStore } from "@pelen/kit/ai/fs";
 *
 * const router = pelen()
 *   .use(opencodeGo({ defaultModel: "glm-5.4" }))
 *   .cooldowns(fileCooldownStore({ path: "/var/cache/my-app/cooldowns.json" }))
 *   .build();
 * ```
 */
export function fileCooldownStore(options?: FileCooldownStoreOptions): CooldownStore {
  const filePath = options?.path ?? resolveDefaultCooldownPath();
  const lockTimeoutMs = options?.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;

  return {
    async get(key: string): Promise<Cooldown | undefined> {
      const active = await readActiveCooldowns(filePath, Date.now());
      const entry = active.get(key);
      return entry ? cloneCooldown(entry) : undefined;
    },

    async set(cooldown: Cooldown): Promise<void> {
      await mkdir(dirname(filePath), { recursive: true });

      await withFileLock(filePath, lockTimeoutMs, async () => {
        const now = Date.now();
        const active = await readActiveCooldowns(filePath, now);

        if (isValidCooldown(cooldown) && cooldown.until > now) {
          const existing = active.get(cooldown.key);
          if (!existing || cooldown.until > existing.until) {
            active.set(cooldown.key, cloneCooldown(cooldown));
          }
        }

        await writeSnapshotAtomic(filePath, {
          version: 1,
          cooldowns: Array.from(active.values()),
        });
      });
    },

    async list(): Promise<readonly Cooldown[]> {
      const active = await readActiveCooldowns(filePath, Date.now());
      return Array.from(active.values(), cloneCooldown);
    },
  };
}
