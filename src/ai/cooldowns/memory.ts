import type { Cooldown, CooldownStore } from "../types.js";

/** Options for {@link memoryCooldownStore}. */
export interface MemoryCooldownStoreOptions {
  /**
   * Time source in Unix epoch milliseconds used to decide whether a cooldown is still live.
   * Pass the Router's `Clock.now` (or a Test Clock) to keep store and Router in agreement.
   * @default () => Date.now() (read on every call, so fake timers installed later still apply)
   */
  readonly now?: () => number;
}

function cloneCooldown(cooldown: Cooldown): Cooldown {
  return {
    key: cooldown.key,
    provider: cooldown.provider,
    until: cooldown.until,
    reason: cooldown.reason,
  };
}

function isLive(until: number, now: number): boolean {
  return Number.isFinite(until) && until > now;
}

/**
 * Process-local `CooldownStore` keeping the longest live cooldown per key.
 * @param options - Optional time source.
 * @returns A new in-memory cooldown store.
 * @throws {TypeError} When `options.now` is present but not a function.
 * @example
 * ```ts
 * let current = Date.UTC(2026, 0, 1);
 * const now = (): number => current;
 * const cooldowns = memoryCooldownStore({ now });
 * const router = createRouter({ providers, cooldowns, clock: { now } });
 * ```
 */
export function memoryCooldownStore(options: MemoryCooldownStoreOptions = {}): CooldownStore {
  if (options.now !== undefined && typeof options.now !== "function") {
    throw new TypeError("memoryCooldownStore: options.now must be a function returning epoch milliseconds");
  }
  const now = options.now ?? ((): number => Date.now());
  const entries = new Map<string, Cooldown>();

  return {
    async get(key: string): Promise<Cooldown | undefined> {
      const entry = entries.get(key);
      if (!entry) {
        return undefined;
      }

      if (!isLive(entry.until, now())) {
        entries.delete(key);
        return undefined;
      }

      return cloneCooldown(entry);
    },

    async set(cooldown: Cooldown): Promise<void> {
      const current = now();
      const existing = entries.get(cooldown.key);

      if (existing && !isLive(existing.until, current)) {
        entries.delete(cooldown.key);
      }

      const liveExisting = entries.get(cooldown.key);
      if (!isLive(cooldown.until, current)) {
        return;
      }

      if (liveExisting && liveExisting.until >= cooldown.until) {
        return;
      }

      entries.set(cooldown.key, cloneCooldown(cooldown));
    },

    async list(): Promise<readonly Cooldown[]> {
      const current = now();
      const active: Cooldown[] = [];

      for (const [key, entry] of entries) {
        if (!isLive(entry.until, current)) {
          entries.delete(key);
          continue;
        }
        active.push(cloneCooldown(entry));
      }

      return active;
    },
  };
}
