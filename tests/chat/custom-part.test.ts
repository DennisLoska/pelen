import { describe, expect, it, vi } from "vitest";
import {
  createSSEParser,
  encodeSSE,
  isChatEvent,
  isCustomPart,
  MAX_CUSTOM_PART_BYTES,
  parseChatEvent,
  parseCustomPart,
  type CustomPart,
  type StoredChatMessage,
  type StoredToolCall,
} from "../../src/chat/index.js";
import type {
  StoredChatMessage as ServerStoredChatMessage,
  StoredToolCall as ServerStoredToolCall,
} from "../../src/chat/server/types.js";

const rawPart = (data: unknown) =>
  ({ type: "custom", id: "job:1", kind: "demo.job_status", data });

describe("Custom Part protocol", () => {
  it("creates an independent canonical snapshot and round-trips an unknown kind", () => {
    const data = { job: { pct: 25 } };
    const part = parseCustomPart(rawPart(data));
    expect(isCustomPart(part)).toBe(true);
    data.job.pct = 75;
    expect(part?.data).toEqual({ job: { pct: 25 } });

    const event = { type: "custom", part };
    const frames = createSSEParser().push(encodeSSE(event, 1));
    expect(frames).toHaveLength(1);
    expect(isChatEvent(event)).toBe(true);
    expect(parseChatEvent(frames[0]!.data)).toEqual(event);
  });

  it("rejects unsafe structure without invoking hooks", () => {
    const getter = vi.fn(() => "hidden");
    const accessor = Object.defineProperty({}, "value", { enumerable: true, get: getter });
    const toJSON = vi.fn(() => null);
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const invalid = [
      accessor, { toJSON }, cycle, new Date(0), new Map(), new RegExp("x"),
      Array(1), Object.assign([0], { extra: 1 }), Object.create({ inherited: 1 }),
      Object.defineProperty({}, "hidden", { value: 1 }),
      { [Symbol("hidden")]: 1 }, undefined, NaN, Infinity, 1n, () => 1,
      JSON.parse('{"nested":{"__proto__":1}}'),
      JSON.parse('{"nested":{"constructor":1}}'),
      JSON.parse('{"nested":{"prototype":1}}'),
    ];
    for (const data of invalid) {
      expect(parseCustomPart(rawPart(data))).toBeNull();
      expect(isChatEvent({ type: "custom", part: rawPart(data) })).toBe(false);
    }
    expect(parseCustomPart(Object.create(rawPart(null)))).toBeNull();
    const partAccessor = Object.defineProperty({ type: "custom" }, "part", {
      enumerable: true,
      get: getter,
    });
    expect(isChatEvent(partAccessor)).toBe(false);
    expect(() => encodeSSE(partAccessor)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );
    expect(() => encodeSSE({ type: "custom", part: rawPart(accessor) }))
      .toThrow(new TypeError("Invalid custom chat event payload."));
    expect(parseChatEvent('{"type":"custom","part":{"type":"custom","id":"a","kind":"x.y","data":{"__proto__":1}}}'))
      .toBeNull();
    expect(getter).not.toHaveBeenCalled();
    expect(toJSON).not.toHaveBeenCalled();
  });

  it("rejects type accessors and inherited type getters without invoking them", () => {
    const typeGetter = vi.fn(() => "custom");
    const ownTypeAccessor = Object.defineProperty(
      { part: { type: "custom", id: "a", kind: "x.y", data: null } },
      "type",
      { enumerable: true, get: typeGetter },
    );
    expect(() => encodeSSE(ownTypeAccessor)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );
    expect(isChatEvent(ownTypeAccessor)).toBe(false);

    const inheritedTypeAccessor = Object.create({
      get type() {
        return typeGetter();
      },
    });
    expect(isChatEvent(inheritedTypeAccessor)).toBe(false);
    expect(() => encodeSSE(inheritedTypeAccessor)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );

    const nonEnumerableTypeAccessor = Object.defineProperty({}, "type", {
      enumerable: false,
      get: typeGetter,
    });
    expect(isChatEvent(nonEnumerableTypeAccessor)).toBe(false);
    expect(() => encodeSSE(nonEnumerableTypeAccessor)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );

    const setterOnlyType = Object.defineProperty({}, "type", {
      enumerable: true,
      set() {},
    });
    expect(isChatEvent(setterOnlyType)).toBe(false);
    expect(() => encodeSSE(setterOnlyType)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );

    expect(isChatEvent(Object.create({ type: "aborted" }))).toBe(false);
    expect(
      isChatEvent(Object.defineProperty({}, "type", { enumerable: false, value: "aborted" })),
    ).toBe(false);

    expect(typeGetter).not.toHaveBeenCalled();
    expect(encodeSSE({ type: "delta", text: "ok" })).toBe('data: {"type":"delta","text":"ok"}\n\n');
    expect(encodeSSE([1, 2])).toBe("data: [1,2]\n\n");
    expect(encodeSSE("ok")).toBe('data: "ok"\n\n');
    expect(encodeSSE(null)).toBe("data: null\n\n");
  });

  it("rejects non-enumerable and inherited custom type without invoking part getters", () => {
    const getter = vi.fn(() => {
      throw new Error("secret getter error");
    });
    const nonEnumType = Object.defineProperty({}, "type", {
      value: "custom",
      enumerable: false,
    });
    Object.defineProperty(nonEnumType, "part", {
      enumerable: true,
      get: getter,
    });
    expect(() => encodeSSE(nonEnumType)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );

    const inheritedType = Object.create({ type: "custom" }) as Record<string, unknown>;
    Object.defineProperty(inheritedType, "part", {
      enumerable: true,
      get: getter,
    });
    expect(() => encodeSSE(inheritedType)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );

    expect(getter).not.toHaveBeenCalled();

    const validPart = rawPart({ ok: true });
    const nonEnumWithValidPart = Object.defineProperty({ part: validPart }, "type", {
      value: "custom",
      enumerable: false,
    });
    expect(() => encodeSSE(nonEnumWithValidPart)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );

    const inheritedWithValidPart = Object.assign(Object.create({ type: "custom" }), {
      part: validPart,
    });
    expect(() => encodeSSE(inheritedWithValidPart)).toThrow(
      new TypeError("Invalid custom chat event payload."),
    );
  });

  it("enforces ASCII identifiers, UTF-8 bytes, container depth, and JSON value count", () => {
    const valid = rawPart(null);
    for (const id of ["", "-leading", "a/b", "é", "a\n", "a".repeat(201)]) {
      expect(parseCustomPart({ ...valid, id })).toBeNull();
    }
    for (const kind of ["job", "Demo.job", "a..b", "a.3b", "a.b\n", `a.${"b".repeat(127)}`]) {
      expect(parseCustomPart({ ...valid, kind })).toBeNull();
    }
    expect(parseCustomPart({ ...valid, id: "a".repeat(200), kind: `a.${"b".repeat(126)}` }))
      .not.toBeNull();

    const nesting = (depth: number): unknown =>
      Array.from({ length: depth }).reduce<unknown>((inner) => [inner], null);
    expect(parseCustomPart(rawPart(nesting(16)))).not.toBeNull();
    expect(parseCustomPart(rawPart(nesting(17)))).toBeNull();
    expect(parseCustomPart(rawPart(Array(4_095).fill(null)))).not.toBeNull();
    expect(parseCustomPart(rawPart(Array(4_096).fill(null)))).toBeNull();

    const overhead = new TextEncoder().encode(JSON.stringify(rawPart(""))).length;
    const bytes = MAX_CUSTOM_PART_BYTES - overhead;
    const data = "é".repeat(Math.floor(bytes / 2)) + "x".repeat(bytes % 2);
    const canonical: CustomPart | null = parseCustomPart(rawPart(data));
    expect(canonical).not.toBeNull();
    expect(parseCustomPart(rawPart(`${data}x`))).toBeNull();
  });

  it("accepts null-prototype records and normalizes negative zero", () => {
    const data = Object.assign(Object.create(null), { ok: true, n: -0 });
    const part = parseCustomPart(rawPart(data));
    expect(part).not.toBeNull();
    expect(part?.data).toEqual({ ok: true, n: 0 });
    expect(Object.is((part?.data as { readonly n: number } | undefined)?.n, 0)).toBe(true);
    expect(isChatEvent({ type: "custom", part })).toBe(true);
  });

  it("strips unrecognized envelope properties from the canonical snapshot", () => {
    const input = { ...rawPart({ pct: 50 }), extra: "dropped", nested: { ignored: true } };
    const part = parseCustomPart(input);
    expect(part).not.toBeNull();
    expect(isCustomPart(input)).toBe(true);
    expect(part?.data).toEqual({ pct: 50 });
    expect(Object.keys(part!).sort()).toEqual(["data", "id", "kind", "type"]);
    expect(parseChatEvent(JSON.stringify(input))).toBeNull();
    const canonicalEvent = {
      type: "custom",
      part: { type: "custom", id: "job:1", kind: "demo.job_status", data: { pct: 50 } },
    };
    expect(
      parseChatEvent(JSON.stringify({ type: "custom", part: input, extra: "dropped" })),
    ).toEqual(canonicalEvent);
    const frames = createSSEParser().push(encodeSSE({ type: "custom", part: input, extra: "dropped" }));
    expect(frames).toHaveLength(1);
    expect(JSON.parse(frames[0]!.data)).toEqual(canonicalEvent);
  });

  it("clones repeated non-cyclic references independently and shares stored message types", () => {
    const shared = { pct: 10 };
    const part = parseCustomPart(rawPart([shared, shared]));
    expect(part).not.toBeNull();
    shared.pct = 90;
    const items = part?.data as readonly { readonly pct: number }[];
    expect(items).toEqual([{ pct: 10 }, { pct: 10 }]);
    expect(items[0]).not.toBe(items[1]);

    const toolCall: StoredToolCall = { id: "t1", name: "job", args: { ok: true } };
    const serverToolCall: ServerStoredToolCall = toolCall;
    const stored: StoredChatMessage = {
      id: "m1",
      role: "assistant",
      content: "",
      createdAt: 1,
      toolCalls: [serverToolCall],
      displayParts: part ? [part] : [],
    };
    const serverStored: ServerStoredChatMessage = stored;
    expect(serverStored.displayParts).toEqual([part]);
  });
});
