/**
 * JSON data for an application-defined chat display.
 *
 * Use {@link parseCustomPart} to check number finiteness, object keys and size limits at runtime.
 */
export type ChatJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly ChatJsonValue[]
  | {
      /** Nested value under a string key other than `__proto__`, `constructor` or `prototype`. */
      readonly [key: string]: ChatJsonValue;
    };

/** An application-defined display part in an assistant message. */
export interface CustomPart {
  /** Discriminator for an application-defined display part. */
  readonly type: "custom";
  /**
   * Identifier scoped to one assistant message, up to 200 ASCII characters.
   * Start with a letter or digit, then use letters, digits, periods, underscores, colons or hyphens.
   */
  readonly id: string;
  /**
   * Renderer key of up to 128 characters with at least two dot-separated segments.
   * Each segment starts with a lowercase ASCII letter and may continue with lowercase
   * letters, digits, underscores or hyphens. The kind stays fixed for a given ID.
   */
  readonly kind: string;
  /** Complete display data for this update, replacing the previous snapshot for the same ID. */
  readonly data: ChatJsonValue;
}

/** A Chat Event that adds or updates an assistant message's Custom Part. */
export type CustomChatEvent = {
  /** Discriminator for a Custom Part event. */
  readonly type: "custom";
  /** Validated canonical Custom Part payload. */
  readonly part: CustomPart;
};

/** Maximum length of a Custom Part ID in ASCII characters. */
export const MAX_CUSTOM_PART_ID_LEN = 200;
/** Maximum length of a Custom Part kind in ASCII characters. */
export const MAX_CUSTOM_PART_KIND_LEN = 128;
/** Maximum compact UTF-8 JSON size of the complete Custom Part in bytes. */
export const MAX_CUSTOM_PART_BYTES = 65_536;
/** Maximum number of nested containers in Custom Part data. */
export const MAX_CUSTOM_PART_DEPTH = 16;
/** Maximum total number of JSON values in Custom Part data. */
export const MAX_CUSTOM_PART_NODES = 4_096;
/** Maximum distinct Custom Part IDs in an assistant message. */
export const MAX_CUSTOM_PARTS_PER_MESSAGE = 64;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const KIND_RE = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
const INVALID_CUSTOM_PART = Symbol("invalid custom part");
const UTF8_ENCODER = new TextEncoder();

function ownData(object: object, key: PropertyKey): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw INVALID_CUSTOM_PART;
  }
  return descriptor.value;
}

/**
 * Validates a Custom Part and copies its data into a fresh canonical snapshot.
 *
 * Reads `type`, `id`, `kind` and `data` from own enumerable data descriptors.
 * It drops other envelope fields, normalizes `-0` to `0` and measures the compact
 * JSON of the copy. Input getters and `toJSON` methods are not used to read the
 * fields. Reflection can still invoke proxy traps.
 *
 * Data may contain JSON primitives with finite numbers, dense arrays with
 * `Array.prototype` and plain objects with `Object.prototype` or a null prototype.
 * Cycles, accessors, extra array properties, symbol keys, hidden object properties
 * and the keys `__proto__`, `constructor` and `prototype` are rejected in data.
 * The limits are 16 nested containers, 4,096 values
 * including the data root, and 65,536 UTF-8 bytes for the complete compact JSON part.
 *
 * @param value - Candidate part from an application, transport, or store.
 * @returns A fresh canonical Custom Part, or `null` if validation or reflection fails.
 * @example
 * ```ts
 * import { parseCustomPart } from "@pelen/kit/chat";
 *
 * const part = parseCustomPart({
 *   type: "custom",
 *   id: "job-1",
 *   kind: "demo.job_status",
 *   data: { pct: 25 },
 * });
 * ```
 */
export function parseCustomPart(value: unknown): CustomPart | null {
  let nodes = 0;
  let characters = 0;
  const ancestors = new Set<object>();

  function charge(count: number): void {
    characters += count;
    if (characters > MAX_CUSTOM_PART_BYTES) {
      throw INVALID_CUSTOM_PART;
    }
  }

  function copy(data: unknown, depth: number): ChatJsonValue {
    nodes += 1;
    if (nodes > MAX_CUSTOM_PART_NODES) {
      throw INVALID_CUSTOM_PART;
    }
    charge(1);

    if (data === null || typeof data === "boolean") {
      return data;
    }
    if (typeof data === "string") {
      charge(data.length);
      return data;
    }
    if (typeof data === "number" && Number.isFinite(data)) {
      return data === 0 ? 0 : data;
    }
    if (typeof data !== "object" || depth >= MAX_CUSTOM_PART_DEPTH || ancestors.has(data)) {
      throw INVALID_CUSTOM_PART;
    }

    ancestors.add(data);
    try {
      const prototype: unknown = Object.getPrototypeOf(data);
      const keys = Reflect.ownKeys(data);

      if (Array.isArray(data)) {
        const lengthDescriptor = Object.getOwnPropertyDescriptor(data, "length");
        const length =
          lengthDescriptor !== undefined && Object.hasOwn(lengthDescriptor, "value")
            ? lengthDescriptor.value
            : undefined;
        if (
          prototype !== Array.prototype ||
          typeof length !== "number" ||
          !Number.isInteger(length) ||
          length < 0 ||
          length > MAX_CUSTOM_PART_NODES - nodes ||
          keys.length !== length + 1
        ) {
          throw INVALID_CUSTOM_PART;
        }
        const output: ChatJsonValue[] = [];
        for (let index = 0; index < length; index += 1) {
          output.push(copy(ownData(data, String(index)), depth + 1));
        }
        return output;
      }

      if (prototype !== Object.prototype && prototype !== null) {
        throw INVALID_CUSTOM_PART;
      }
      if (keys.length > MAX_CUSTOM_PART_NODES - nodes) {
        throw INVALID_CUSTOM_PART;
      }

      const output: Record<string, ChatJsonValue> = {};
      for (const key of keys) {
        if (typeof key !== "string" || FORBIDDEN_KEYS.has(key)) {
          throw INVALID_CUSTOM_PART;
        }
        charge(key.length);
        Object.defineProperty(output, key, {
          value: copy(ownData(data, key), depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return output;
    } finally {
      ancestors.delete(data);
    }
  }

  try {
    if (
      typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      ownData(value, "type") !== "custom"
    ) {
      return null;
    }

    const id = ownData(value, "id");
    const kind = ownData(value, "kind");
    if (
      typeof id !== "string" ||
      id.length === 0 ||
      id.length > MAX_CUSTOM_PART_ID_LEN ||
      /[^A-Za-z0-9._:-]/.test(id) ||
      !ID_RE.test(id) ||
      typeof kind !== "string" ||
      kind.length < 3 ||
      kind.length > MAX_CUSTOM_PART_KIND_LEN ||
      /[^a-z0-9_.-]/.test(kind) ||
      !KIND_RE.test(kind)
    ) {
      return null;
    }

    const part: CustomPart = {
      type: "custom",
      id,
      kind,
      data: copy(ownData(value, "data"), 0),
    };
    return UTF8_ENCODER.encode(JSON.stringify(part)).length <= MAX_CUSTOM_PART_BYTES ? part : null;
  } catch {
    return null;
  }
}

/**
 * Checks whether a value has a valid Custom Part shape and payload.
 *
 * This guard leaves the original value untouched. Use {@link parseCustomPart} to
 * obtain a copy with unknown envelope fields removed.
 *
 * @param value - Candidate part to validate.
 * @returns Whether the candidate passes canonical Custom Part validation.
 * @example
 * ```ts
 * import { isCustomPart } from "@pelen/kit/chat";
 *
 * const ok = isCustomPart({
 *   type: "custom",
 *   id: "job-1",
 *   kind: "demo.job_status",
 *   data: null,
 * });
 * ```
 */
export function isCustomPart(value: unknown): value is CustomPart {
  return parseCustomPart(value) !== null;
}
