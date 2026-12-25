import {
  $PROXY,
  createMemo,
  getListener,
  getOwner,
  onCleanup,
  runWithOwner,
  untrack,
  type Accessor,
} from "solid-js";

/** Rows of a list, addressed by stable unique string keys. */
export interface KeyedRows<T extends object> {
  /** Unique row keys in list order; notifies only when the keys or their order change. */
  keys: Accessor<readonly string[]>;
  /** Creates an accessor of the latest value for `key`; keeps the last value once the row is gone. */
  row: (key: string) => Accessor<T>;
}

function sameArray(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isStoreProxy(value: unknown): boolean {
  return typeof value === "object" && value !== null && $PROXY in value;
}

/** `Object.is` (identity-only for Solid store proxies), or one-level equality for plain arrays and objects, including key order. */
function shallowFieldEquals(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (isStoreProxy(a) || isStoreProxy(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return sameArray(a, b);
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return sameArray(keys, Object.keys(b)) && keys.every((key) => Object.is(a[key], b[key]));
  }
  return false;
}

/** Keys rows by `keyOf`, numbering repeated ids by occurrence so that no row is dropped. */
export function createKeyedRows<T extends object>(
  list: Accessor<readonly T[]>,
  keyOf: (value: T) => string,
): KeyedRows<T> {
  const byKey = createMemo<ReadonlyMap<string, T>>(() => {
    const seen = new Map<string, number>();
    const rows = new Map<string, T>();
    for (const value of list()) {
      const id = keyOf(value);
      const nth = seen.get(id) ?? 0;
      seen.set(id, nth + 1);
      rows.set(`${nth}:${id}`, value);
    }
    return rows;
  });
  const keys = createMemo<readonly string[]>(() => Array.from(byKey().keys()), [], {
    equals: sameArray,
  });
  return {
    keys,
    row: (key) => {
      const initial = untrack(byKey).get(key)!;
      return createMemo<T>((previous) => byKey().get(key) ?? previous, initial);
    },
  };
}

/**
 * Creates a stable read-only view of `current()`. Tracked property reads subscribe to that
 * property's value only; untracked reads return the latest value.
 */
export function createLiveItem<T extends object>(current: Accessor<T>): T {
  const owner = getOwner();
  const fields = new Map<string, Accessor<unknown>>();
  let names: Accessor<readonly string[]> | undefined;
  let disposed = false;
  if (owner) {
    onCleanup(() => {
      disposed = true;
      fields.clear();
      names = undefined;
    });
  }

  // Memos belong to the row, not to the computation that happens to read the field first.
  const isTracked = (): boolean => !disposed && getListener() !== null;

  const readField = (key: string): unknown => {
    let field = fields.get(key);
    if (!field) {
      field = runWithOwner(owner, () =>
        createMemo<unknown>(() => Reflect.get(current(), key), undefined, {
          equals: shallowFieldEquals,
        }),
      )!;
      fields.set(key, field);
    }
    return field();
  };

  const readNames = (): readonly string[] => {
    if (!isTracked()) return Object.keys(untrack(current));
    names ??= runWithOwner(owner, () =>
      createMemo<readonly string[]>(() => Object.keys(current()), [], { equals: sameArray }),
    )!;
    return names();
  };

  const view: T = new Proxy({} as T, {
    get(_target, key) {
      return typeof key === "string" && isTracked()
        ? readField(key)
        : Reflect.get(untrack(current), key);
    },
    has(_target, key) {
      readNames();
      return Reflect.has(untrack(current), key);
    },
    ownKeys: () => [...readNames()],
    getOwnPropertyDescriptor(_target, key) {
      if (typeof key !== "string" || !readNames().includes(key)) return undefined;
      return { configurable: true, enumerable: true, get: () => Reflect.get(view, key) as unknown };
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
    preventExtensions: () => false,
  });
  return view;
}
