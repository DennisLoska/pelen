import type { Cooldown, CooldownStore } from "../types.js";

/** Options for {@link memoryCooldownStore}. */
export interface MemoryCooldownStoreOptions {
  /**
   * Time source in Unix epoch milliseconds used to decide whether a cooldown is still live.
   * Pass the Router's `Clock.now` (or a Test Clock) to keep store and Router in agreement.
   * @default () => Date.now() — reads the current time on each call, including after fake timers are installed.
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
 * Creates a {@link CooldownStore} that keeps Cooldowns in process memory.
 *
 * Keeps the longest live Cooldown for each key.
 *
 * @param options - Optional time source for checking expiration.
 * @returns A Cooldown store for `pelen().cooldowns(…)` or {@link RouterConfig.cooldowns}.
 * @remarks This is the Router's default store. Cooldowns are lost on restart and not shared
 * between processes; use {@link fileCooldownStore} for that. Expired entries are pruned on read.
 * Throws a `TypeError` if `options.now` is defined but is not a function.
 * @example
 * ```ts
 * import { memoryCooldownStore, openai, pelen } from "@pelen/kit/ai";
 *
 * const cooldowns = memoryCooldownStore();
 * const router = pelen().use(openai({ defaultModel: "gpt-6.2-sol" })).cooldowns(cooldowns).build();
 *
 * const active = await cooldowns.list();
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
