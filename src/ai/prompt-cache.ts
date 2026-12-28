import type {
  PromptCacheConfig,
  PromptCacheMode,
  PromptCacheOption,
  PromptCacheRetention,
} from "./types.js";

/**
 * Normalized, fully resolved prompt cache configuration attached to a single-Route Transport request.
 */
export interface ResolvedPromptCache {
  /** Resolved prompt caching mode (`"auto"` or `"off"`). */
  readonly mode: PromptCacheMode;
  /** Resolved prompt cache retention policy (`"default"` or `"extended"`). */
  readonly retention: PromptCacheRetention;
  /** Trimmed non-empty cache key, present only when `mode` is `"auto"` and a key resolved. */
  readonly key?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function trimNonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Runtime type guard for {@link PromptCacheOption}.
 *
 * Accepts `boolean`, `"auto"`, `"off"`, or a plain object whose optional `mode`, `retention`,
 * and `key` fields have valid types and values.
 */
export function isValidPromptCacheOption(value: unknown): value is PromptCacheOption {
  if (typeof value === "boolean") {
    return true;
  }
  if (typeof value === "string") {
    return value === "auto" || value === "off";
  }
  if (!isPlainObject(value)) {
    return false;
  }
  if (value.mode !== undefined && value.mode !== "auto" && value.mode !== "off") {
    return false;
  }
  if (
    value.retention !== undefined &&
    value.retention !== "default" &&
    value.retention !== "extended"
  ) {
    return false;
  }
  if (value.key !== undefined && typeof value.key !== "string") {
    return false;
  }
  return true;
}

/**
 * Clones a {@link PromptCacheOption} so post-construction mutation of caller objects has no effect.
 *
 * Non-object shorthands and invalid runtime values are returned unchanged so downstream validation
 * still rejects malformed inputs.
 */
export function snapshotPromptCacheOption(
  option: PromptCacheOption | undefined,
): PromptCacheOption | undefined {
  if (option === undefined || !isPlainObject(option)) {
    return option;
  }
  const copy: {
    mode?: PromptCacheMode;
    retention?: PromptCacheRetention;
    key?: string;
  } = {};
  if (option.mode !== undefined) {
    copy.mode = option.mode as PromptCacheMode;
  }
  if (option.retention !== undefined) {
    copy.retention = option.retention as PromptCacheRetention;
  }
  if (option.key !== undefined) {
    if (typeof option.key === "string") {
      const trimmed = trimNonEmpty(option.key);
      if (trimmed !== undefined) {
        copy.key = trimmed;
      }
    } else {
      copy.key = option.key as string;
    }
  }
  return copy;
}

/**
 * Normalizes a {@link PromptCacheOption} shorthand or config object into a cloned {@link PromptCacheConfig}.
 */
export function normalizePromptCacheOption(
  option: PromptCacheOption | undefined,
): PromptCacheConfig | undefined {
  if (option === undefined) {
    return undefined;
  }
  if (option === true || option === "auto") {
    return { mode: "auto" };
  }
  if (option === false || option === "off") {
    return { mode: "off" };
  }
  const normalized: {
    mode?: PromptCacheMode;
    retention?: PromptCacheRetention;
    key?: string;
  } = {};
  if (option.mode !== undefined) {
    normalized.mode = option.mode;
  }
  if (option.retention !== undefined) {
    normalized.retention = option.retention;
  }
  const trimmedKey = trimNonEmpty(option.key);
  if (trimmedKey !== undefined) {
    normalized.key = trimmedKey;
  }
  return normalized;
}

/**
 * Resolves effective prompt cache settings for one candidate Route using precedence:
 * default -> router -> provider -> request for `mode` and `retention`, and
 * `request.promptCache.key` > `requestKey` > `provider.promptCache.key` > `router.promptCache.key`
 * for `key`.
 */
export function resolvePromptCache(input: {
  router?: PromptCacheOption;
  provider?: PromptCacheOption;
  request?: PromptCacheOption;
  requestKey?: string;
}): ResolvedPromptCache {
  const router = normalizePromptCacheOption(input.router);
  const provider = normalizePromptCacheOption(input.provider);
  const request = normalizePromptCacheOption(input.request);

  const mode: PromptCacheMode = request?.mode ?? provider?.mode ?? router?.mode ?? "auto";
  if (mode === "off") {
    return { mode: "off", retention: "default" };
  }

  const retention: PromptCacheRetention =
    request?.retention ?? provider?.retention ?? router?.retention ?? "default";

  const key =
    request?.key ??
    trimNonEmpty(input.requestKey) ??
    provider?.key ??
    router?.key;

  return key !== undefined ? { mode, retention, key } : { mode, retention };
}
