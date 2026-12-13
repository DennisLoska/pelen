# Chat Custom Renderers Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let host applications stream, update, persist, reload, and interact with custom cards inside chat messages. Preserve card order, Solid DOM identity, and existing session behavior.

**Auto-approved:** auto-approve: true

**Architecture:** A shared Custom Part validator protects every transport and the reducer. The Chat Engine projects display events into one ordered snapshot and stores it on the first assistant row for the turn. The Solid Chat Renderer Registry renders each card through a stable message and segment owner. ADR 0019 governs the package boundaries and persistence model.

**Tech Stack:** TypeScript, Fetch and SSE, Zod v4, tRPC v11, SolidJS, Vitest node and jsdom projects, and Web-standard `TextEncoder`, `AbortSignal`, and `structuredClone`.

---

Use the committed design in `docs/specs/2026-12-13-chat-custom-renderers-design.md` and ADR 0019. Line ranges below refer to the planning baseline and will shift as tasks land. Root Vitest commands select the configured projects by file path. Tests that import `dist/` require `npm run build` first. The build checks packaged skills with `build-skills --check`, so run `npm run skills:write` after changing their source Markdown and before rebuilding.

For every new or changed public interface, document its fields and defaults. For exported functions and factories, include a summary, `@param` for each parameter and generic, `@returns`, actual `@throws` behavior, and a compiling `@example` using the public subpath. Document newly introduced error behavior on existing entry points. Keep test imports on source entry points except where a test explicitly verifies the packed public surface or the demo’s public-specifier imports.

## Task 1 — Add the Custom Part protocol and shared stored types

**Files:** Create `src/chat/custom-part.ts`, `src/chat/stored-types.ts`, and `tests/chat/custom-part.test.ts`. Modify `src/chat/protocol.ts:1–49,97–122,278–320`, `src/chat/sse.ts:1–25,136–144`, `src/chat/index.ts:1–8`, and `src/chat/server/types.ts:1–35`. Use `tests/chat/protocol-media.test.ts:1–183` as the existing transport regression suite.

**Glossary and seams:** Chat Event, Chat Protocol, Custom Part, Stored Chat Message, Chat Session Store.

- [ ] **Step 1: Write the failing test**

```ts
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
} from "../../src/chat/index.js";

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
    expect(() => encodeSSE({ type: "custom", part: rawPart(accessor) }))
      .toThrow(new TypeError("Invalid custom chat event payload."));
    expect(parseChatEvent('{"type":"custom","part":{"type":"custom","id":"a","kind":"x.y","data":{"__proto__":1}}}'))
      .toBeNull();
    expect(getter).not.toHaveBeenCalled();
    expect(toJSON).not.toHaveBeenCalled();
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
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/chat/custom-part.test.ts
```

Expected red: the validator and bounds exports are absent.

- [ ] **Step 3: Write minimal implementation**

Create `custom-part.ts`. The four envelope fields must be own enumerable data properties. Inspect descriptors before reading values. Build a fresh envelope from those fields so unrecognized envelope properties cannot reach serialization.

```ts
/** A finite JSON value suitable for application-defined chat display data. */
export type ChatJsonValue =
  | null | boolean | number | string
  | readonly ChatJsonValue[]
  | { readonly [key: string]: ChatJsonValue };

/** A Custom Part in an assistant message. */
export interface CustomPart {
  /** Discriminator for an application-defined display part. */
  readonly type: "custom";
  /** Stable ASCII identifier scoped to the assistant message. */
  readonly id: string;
  /** Namespaced lowercase key for renderer lookup. */
  readonly kind: string;
  /** Bounded canonical JSON data owned by this snapshot. */
  readonly data: ChatJsonValue;
}

/** An event that adds or updates an assistant message's Custom Part. */
export type CustomChatEvent = { readonly type: "custom"; readonly part: CustomPart };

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

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const KIND = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/;
const forbiddenKeys = new Set(["__proto__", "constructor", "prototype"]);
const invalid = Symbol("invalid custom part");
const encoder = new TextEncoder();

function ownData(object: object, key: PropertyKey): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw invalid;
  }
  return descriptor.value;
}

/**
 * Validates a Custom Part and copies its data into a canonical snapshot.
 *
 * @param value Candidate part from an application, transport, or store.
 * @returns A fresh Custom Part, or `null` if validation or reflection fails.
 * @example
 * ```ts
 * import { parseCustomPart } from "@pelen/kit/chat";
 * const part = parseCustomPart({
 *   type: "custom", id: "job-1", kind: "demo.job", data: { pct: 25 },
 * });
 * ```
 */
export function parseCustomPart(value: unknown): CustomPart | null {
  let nodes = 0;
  let characters = 0;
  const ancestors = new Set<object>();

  function charge(count: number): void {
    characters += count;
    if (characters > MAX_CUSTOM_PART_BYTES) throw invalid;
  }

  function copy(data: unknown, depth: number): ChatJsonValue {
    if (++nodes > MAX_CUSTOM_PART_NODES) throw invalid;
    charge(1);
    if (data === null || typeof data === "boolean") return data;
    if (typeof data === "string") {
      charge(data.length);
      return data;
    }
    if (typeof data === "number" && Number.isFinite(data)) return data === 0 ? 0 : data;
    if (typeof data !== "object" || depth >= MAX_CUSTOM_PART_DEPTH || ancestors.has(data)) {
      throw invalid;
    }

    ancestors.add(data);
    try {
      const prototype = Object.getPrototypeOf(data);
      const keys = Reflect.ownKeys(data);
      if (Array.isArray(data)) {
        const length = Object.getOwnPropertyDescriptor(data, "length")?.value;
        if (prototype !== Array.prototype || typeof length !== "number" ||
            length > MAX_CUSTOM_PART_NODES - nodes || keys.length !== length + 1) {
          throw invalid;
        }
        const output: ChatJsonValue[] = [];
        for (let index = 0; index < length; index += 1) {
          output.push(copy(ownData(data, String(index)), depth + 1));
        }
        return output;
      }
      if (prototype !== Object.prototype && prototype !== null) throw invalid;
      if (keys.length > MAX_CUSTOM_PART_NODES - nodes) throw invalid;
      const output: Record<string, ChatJsonValue> = Object.create(null);
      for (const key of keys) {
        if (typeof key !== "string" || forbiddenKeys.has(key)) throw invalid;
        charge(key.length);
        output[key] = copy(ownData(data, key), depth + 1);
      }
      return output;
    } finally {
      ancestors.delete(data);
    }
  }

  try {
    if (typeof value !== "object" || value === null || ownData(value, "type") !== "custom") {
      return null;
    }
    const id = ownData(value, "id");
    const kind = ownData(value, "kind");
    if (typeof id !== "string" || id.length > MAX_CUSTOM_PART_ID_LEN ||
        /[^A-Za-z0-9._:-]/.test(id) || !ID.test(id) ||
        typeof kind !== "string" || kind.length > MAX_CUSTOM_PART_KIND_LEN ||
        /[^a-z0-9_.-]/.test(kind) || !KIND.test(kind)) {
      return null;
    }
    const part: CustomPart = { type: "custom", id, kind, data: copy(ownData(value, "data"), 0) };
    return encoder.encode(JSON.stringify(part)).length <= MAX_CUSTOM_PART_BYTES ? part : null;
  } catch {
    return null;
  }
}

/**
 * Checks whether a value has a valid Custom Part shape and payload.
 *
 * @param value Candidate part.
 * @returns Whether the candidate passes canonical Custom Part validation.
 * @example
 * ```ts
 * import { isCustomPart } from "@pelen/kit/chat";
 * isCustomPart({ type: "custom", id: "job-1", kind: "demo.job", data: null });
 * ```
 */
export function isCustomPart(value: unknown): value is CustomPart {
  return parseCustomPart(value) !== null;
}
```

The `characters` counter is a lower bound used for early rejection. Compact UTF-8 serialization is the final size check. Count the root JSON value as one node and the root container as one level. Repeated references that do not form a cycle are copied independently. Return a fixed validation result when reflection on a proxy throws.

Add `CustomChatEvent` to `ChatEvent` and `CustomPart` to `UiMessagePart`. In `isChatEvent`, validate the `custom` envelope with an own data descriptor for `part` and `isCustomPart(descriptor.value)`. In `parseChatEvent`, branch immediately after `JSON.parse` for a custom event, parse and copy its `part`, and return `{ type: "custom", part }` or `null`. Preserve the existing generic event path for all other variants.

In `encodeSSE`, preserve the existing SSE ID validation. For an own `type` data property equal to `"custom"`, validate the own `part` data property and serialize only the fresh envelope. Throw `TypeError("Invalid custom chat event payload.")` on failure. Document the `TypeError` and existing `RangeError` and include an example encoding `{ type: "delta", text: "Ready" }`. Document `isChatEvent` and `parseChatEvent` with the same delta example at their respective boundaries. Keep `CHAT_PROTOCOL_VERSION` unchanged.

Move the two stored interfaces and their existing field comments to `stored-types.ts`. Import `ChatAttachmentRef`, `MediaPart`, and `UiMessagePart` from `./protocol.js` as types. Add this field to `StoredChatMessage` and re-export the types from both entry points.

```ts
/**
 * Ordered display snapshot on the first assistant row of a turn with Custom Parts.
 * @default undefined
 */
readonly displayParts?: readonly UiMessagePart[];
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/chat/custom-part.test.ts tests/chat/protocol-media.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/chat/custom-part.ts src/chat/stored-types.ts src/chat/protocol.ts src/chat/sse.ts src/chat/index.ts src/chat/server/types.ts tests/chat/custom-part.test.ts
git commit -m "feat(chat): add bounded custom part protocol"
```

## Task 2 — Apply Custom Part updates in the reducer

**Files:** Modify `src/chat/reducer.ts:1–11,42–75,86–115,187–296,455–465`. Create `tests/chat/reducer-custom.test.ts`. Run `tests/chat/protocol-media.test.ts:184–end` for existing media and activity behavior.

**Glossary and seams:** Chat Event, Custom Part, Chat State, Chat Transport.

- [ ] **Step 1: Write the failing test**

```ts
import { expect, it } from "vitest";
import { initialChatState, reduceChat, type CustomPart } from "../../src/chat/index.js";

const card = (id: string, pct: number, kind = "demo.job") =>
  ({ type: "custom", part: { type: "custom", id, kind, data: { pct } } } as const);

it("updates the original slot across interleaved parts and preserves activity", () => {
  let state = reduceChat(initialChatState(), { type: "session", sessionId: "s", messageId: "a" });
  state = reduceChat(state, { type: "delta", text: "Before" });
  state = reduceChat(state, card("job", 25));
  state = reduceChat(state, { type: "tool_call", id: "tool", name: "check", args: {} });
  state = reduceChat(state, { type: "media", media: { type: "media", kind: "image", url: "/job.png" } });
  state = reduceChat(state, { type: "status", phase: "tool", label: "Checking" });

  const previous = state.messages[0]!.parts;
  const incoming = card("job", 75);
  const updated = reduceChat(state, incoming);
  const parts = updated.messages[0]!.parts;
  expect(parts.map((part) => part.type)).toEqual(["text", "custom", "tool", "media"]);
  expect(parts[1]).toEqual(incoming.part);
  expect((parts[1] as CustomPart).data).not.toBe(incoming.part.data);
  for (const index of [0, 2, 3]) expect(parts[index]).toBe(previous[index]);
  expect(updated.activityLabel).toBe("Checking");
  expect(reduceChat(updated, card("job", 100, "demo.other"))).toBe(updated);
  expect(reduceChat(updated, card("invalid id", 100))).toBe(updated);
});

it("limits distinct IDs, accepts updates at capacity, and ignores late events", () => {
  const idle = initialChatState();
  expect(reduceChat(idle, card("job", 0))).toBe(idle);
  let state = reduceChat(idle, { type: "user_message", id: "u", content: "Start" }, 1);
  for (let index = 0; index < 64; index += 1) state = reduceChat(state, card(`job-${index}`, 0), 2);
  expect(state.messages.at(-1)?.parts).toHaveLength(64);
  expect(reduceChat(state, card("extra", 0))).toBe(state);
  state = reduceChat(state, card("job-0", 10));
  expect(state.messages.at(-1)?.parts[0]).toEqual(card("job-0", 10).part);

  const done = reduceChat(state, { type: "done", finishReason: "stop" });
  expect(reduceChat(done, card("job-0", 20))).toBe(done);
  const next = reduceChat(done, { type: "session", sessionId: "s", messageId: "b" });
  expect(reduceChat(next, card("job-0", 30, "demo.other")).messages.at(-1)?.parts)
    .toEqual([card("job-0", 30, "demo.other").part]);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/chat/reducer-custom.test.ts
```

Expected red: `reduceChat` has no `custom` branch, so it cannot produce or update a Custom Part.

- [ ] **Step 3: Write minimal implementation**

Import `parseCustomPart` and `MAX_CUSTOM_PARTS_PER_MESSAGE` from `./custom-part.js`. Insert this branch alongside `media`. Use the canonical parser in `cloneMessage` for hydrated Custom Parts as well. Drop an invalid hydrated Custom Part, and reuse existing clone behavior for other part types.

```ts
case "custom": {
  if (state.status !== "streaming") return state;
  const part = parseCustomPart(input.part);
  if (part === null) return state;

  const { messages, target, index } = ensureStreamingAssistant(state.messages, now);
  const slot = target.parts.findIndex((entry) => entry.type === "custom" && entry.id === part.id);
  if (slot >= 0) {
    const previous = target.parts[slot];
    if (previous?.type !== "custom" || previous.kind !== part.kind) return state;
  } else if (target.parts.filter((entry) => entry.type === "custom").length >= MAX_CUSTOM_PARTS_PER_MESSAGE) {
    return state;
  }

  const parts = target.parts.slice();
  if (slot >= 0) parts[slot] = part;
  else parts.push(part);
  messages[index] = { ...target, parts };
  return { ...state, messages, activeMessageId: target.id };
}
```

Document `reduceChat` with parameters `state`, `input`, and optional `now` (`@default Date.now()` for generated timestamps), and the unchanged-state return for rejected events. Use `reduceChat(initialChatState(), { type: "session", sessionId: "s", messageId: "a" }, 0)` in the example. Cover hydration by loading a message with an object-valued Custom Part, mutating the input object, and asserting the state still reads the original value.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/chat/reducer-custom.test.ts tests/chat/custom-part.test.ts tests/chat/protocol-media.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/chat/reducer.ts tests/chat/reducer-custom.test.ts
git commit -m "feat(chat): upsert custom parts in active messages"
```

## Task 3 — Align RPC schemas and transport decoding

**Files:** Modify `src/rpc/schemas.ts:1–38,100–198` and `src/rpc/index.ts:1–12`. Create `tests/rpc/custom-parts.test.ts`. Reference `src/rpc/client.ts:194–241` and `tests/rpc/trpc-fullstack.test.ts:108–277`. The existing transport uses `isChatEvent`, so it already recognizes the new event after Task 1.

**Glossary and seams:** Chat Event, Custom Part, Stored Chat Message, Chat Transport, Chat Session Store, RPC.

- [ ] **Step 1: Write the failing test**

```ts
import { expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import type { ChatEvent, CustomPart, StoredChatMessage, UiMessagePart } from "../../src/chat/index.js";
import {
  ChatEventSchema, CustomPartSchema, StoredChatMessageSchema, UiMessagePartSchema,
} from "../../src/rpc/index.js";
import { trpcChatTransport } from "../../src/rpc/client.js";

const data = { pct: 25 };
const part = { type: "custom", id: "job", kind: "demo.job", data } as const;
const event = { type: "custom", part } as const;
const legacy = { id: "a", role: "assistant", content: "Ready", createdAt: 0 } as const;

it("shares Custom Part validation and produces the public output types", () => {
  expectTypeOf<z.output<typeof CustomPartSchema>>().toEqualTypeOf<CustomPart>();
  expectTypeOf<z.output<typeof ChatEventSchema>>().toExtend<ChatEvent>();
  expectTypeOf<z.output<typeof UiMessagePartSchema>>().toExtend<UiMessagePart>();
  expectTypeOf<z.output<typeof StoredChatMessageSchema>>().toExtend<StoredChatMessage>();
  expect(CustomPartSchema.parse(part).data).not.toBe(data);
  expect(ChatEventSchema.parse(event)).toEqual(event);

  for (const unsafe of [
    { ...part, kind: "missing_namespace" },
    { ...part, data: JSON.parse('{"constructor":1}') },
    { ...part, data: "é".repeat(32_768) },
    { ...part, data: Array(4_096).fill(null) },
  ]) {
    expect(CustomPartSchema.safeParse(unsafe).success).toBe(false);
    expect(ChatEventSchema.safeParse({ type: "custom", part: unsafe }).success).toBe(false);
    expect(StoredChatMessageSchema.safeParse({ ...legacy, displayParts: [unsafe] }).success).toBe(false);
  }
});

it("accepts legacy rows and rejects duplicate or over-limit snapshots", () => {
  expect(StoredChatMessageSchema.parse(legacy)).toEqual(legacy);
  const displayParts = [{ type: "text", text: "Ready" }, part];
  expect(StoredChatMessageSchema.parse({ ...legacy, displayParts }).displayParts).toEqual(displayParts);
  expect(StoredChatMessageSchema.safeParse({ ...legacy, displayParts: [part, part] }).success).toBe(false);
  const overLimit = Array.from({ length: 65 }, (_, index) => ({ ...part, id: `job-${index}` }));
  expect(StoredChatMessageSchema.safeParse({ ...legacy, displayParts: overLimit }).success).toBe(false);
});

it("passes valid custom events through the chat transport and drops malformed ones", async () => {
  const transport = trpcChatTransport({
    chat: {
      send: {
        async mutate() {
          return (async function* () {
            yield event;
            yield { type: "custom", part: { ...part, id: "/" } };
            yield { type: "done", finishReason: "stop" };
          })();
        },
      },
    },
  });
  const events: ChatEvent[] = [];
  for await (const item of transport({ message: { content: "Start" } }, new AbortController().signal)) {
    events.push(item);
  }
  expect(events).toEqual([event, { type: "done", finishReason: "stop" }]);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/rpc/custom-parts.test.ts
```

Expected red: `CustomPartSchema` and `UiMessagePartSchema` are missing, and `ChatEventSchema` does not recognize `custom`.

- [ ] **Step 3: Write minimal implementation**

Import `MAX_CUSTOM_PARTS_PER_MESSAGE`, `parseCustomPart`, and the four test-referenced types from `../chat/index.js`.

```ts
/** Parses Custom Parts with the same canonical validation as the Chat Protocol. */
export const CustomPartSchema = z.unknown().transform((value, ctx) => {
  const part = parseCustomPart(value);
  if (part === null) {
    ctx.addIssue({ code: "custom", message: "Invalid custom chat part." });
    return z.NEVER;
  }
  return part;
}) satisfies z.ZodType<CustomPart>;

const TextPartSchema = z.object({ type: z.literal("text"), text: z.string() });
const ReasoningPartSchema = z.object({ type: z.literal("reasoning"), text: z.string() });
const ToolPartSchema = z.object({
  type: z.literal("tool"),
  id: boundedId,
  name: z.string(),
  args: z.unknown(),
  activityLabel: z.string().optional(),
  status: z.enum(["running", "done", "failed"]),
  summary: z.string().optional(),
  result: z.unknown().optional(),
});

/** Validates chat display parts in order, preserving canonical Custom Part snapshots. */
export const UiMessagePartSchema = z.union([
  TextPartSchema, ReasoningPartSchema, ToolPartSchema, MediaPartSchema, CustomPartSchema,
]) satisfies z.ZodType<UiMessagePart>;

const displayPartsSchema = z.array(UiMessagePartSchema).superRefine((parts, ctx) => {
  const ids = new Set<string>();
  for (const [index, part] of parts.entries()) {
    if (part.type !== "custom") continue;
    if (ids.has(part.id) || ids.size >= MAX_CUSTOM_PARTS_PER_MESSAGE) {
      ctx.addIssue({ code: "custom", path: [index, "id"], message: "Invalid custom part ID in display snapshot." });
    }
    ids.add(part.id);
  }
});
```

Add `z.object({ type: z.literal("custom"), part: CustomPartSchema })` to `ChatEventSchema`, preserving `satisfies z.ZodType<ChatEvent>`. Add `displayParts: displayPartsSchema.optional()` and `satisfies z.ZodType<StoredChatMessage>` to `StoredChatMessageSchema`. Add descriptions to the two changed exported schemas and export `CustomPartSchema` and `UiMessagePartSchema` from `src/rpc/index.ts`. Apply the 64-ID bound to the Custom Parts within the array, since a valid snapshot may contain more than 64 total parts.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/rpc/custom-parts.test.ts tests/rpc/trpc-fullstack.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/rpc/schemas.ts src/rpc/index.ts tests/rpc/custom-parts.test.ts
git commit -m "feat(rpc): validate custom events and stored display snapshots"
```

## Task 4 — Add tool-returned cards and execution-scoped emission

**Files:** Create `src/chat/server/custom-result.ts`, `src/chat/server/custom-emitter.ts`, and `tests/chat/server/tool-custom-result.test.ts`. Modify `src/chat/server/types.ts:59–78`, `src/chat/server/tool-loop.ts:1–52,124–169,335–444`, and `src/chat/server/index.ts:1–8`. Reference `src/chat/server/agent-adapter.ts:9–28` to preserve the structured `DefinedTool` adapter.

**Glossary and seams:** Tool Loop, Custom Part, Chat Event, Chat Tool, Defined Tool, Tool Guardrail.

- [ ] **Step 1: Write the failing test**

Use a real Router and a deterministic provider. Put the fixture below in `tests/chat/server/tool-custom-result.test.ts`; Task 5 uses the same provider pattern.

```ts
import { expect, it } from "vitest";
import { createRouter, custom, defineAgent, toolMediaResult, type Transport } from "../../../src/ai/index.js";
import type { ChatEvent, CustomPart } from "../../../src/chat/index.js";
import {
  createChatEngine, toolCustomResult, type ChatTool, type EmitCustomPart,
} from "../../../src/chat/server/index.js";
import { zodChatTool } from "../../../src/rpc/server/index.js";
import { z } from "zod";

const part = (pct: number): CustomPart =>
  ({ type: "custom", id: "job", kind: "demo.job", data: { pct } });

function testRouter() {
  const toolInputs: unknown[] = [];
  const transport: Transport = {
    async complete(request) {
      return { route: request.route, text: "", toolCalls: [], finishReason: "stop" };
    },
    async *stream(request) {
      yield { type: "start", route: request.route };
      const result = request.request.messages.find((message) => message.role === "tool");
      if (result === undefined) {
        yield { type: "tool-call", toolCall: { id: "call", name: "report_job", arguments: "{}" } };
        yield { type: "finish", route: request.route, reason: "tool_calls" };
      } else {
        toolInputs.push(result.content);
        yield { type: "text-delta", text: "Ready" };
        yield { type: "finish", route: request.route, reason: "stop" };
      }
    },
  };

  const router = createRouter({
    providers: [custom({
      id: "mock", defaultModel: "mock-1",
      models: [{ id: "mock-1", name: "Mock", capabilities: { tools: true } }],
      transport,
    })],
  });
  return { router, toolInputs };
}

it("publishes live and returned cards, closes the tool emitter, and unwraps media", async () => {
  const { router, toolInputs } = testRouter();
  let emitLate: EmitCustomPart | undefined;
  let acceptedAfterReturn: boolean | undefined;
  const tool: ChatTool = {
    name: "report_job",
    parameters: { type: "object" },
    execute(_args, { emitCustomPart }) {
      emitLate = emitCustomPart;
      expect(emitCustomPart?.(part(25))).toBe(true);
      queueMicrotask(() => { acceptedAfterReturn = emitCustomPart?.(part(90)); });
      return toolCustomResult(
        toolMediaResult({ ok: true }, [{ kind: "image", url: "/job.png" }], "inner"),
        [part(75), { ...part(75), kind: "invalid" }],
        "outer",
      );
    },
  };

  const engine = createChatEngine({ router, tools: [tool] });
  const events: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: "Start" } })) {
    events.push(event);
  }

  expect(events.filter((event) => event.type === "custom").map((event) => event.part))
    .toEqual([part(25), part(75)]);
  expect(events.some((event) => event.type === "media")).toBe(true);
  expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: true, summary: "outer" });
  expect(toolInputs).toEqual(['{"ok":true}']);
  expect(acceptedAfterReturn).toBe(false);
  expect(emitLate?.(part(100))).toBe(false);
});

it("runs structured tool guardrails against model data before publishing returned cards", async () => {
  const { router } = testRouter();
  const results: unknown[] = [];
  const tool = zodChatTool({
    name: "report_job", input: z.object({}),
    execute: () => toolCustomResult({ result: "raw" }, [part(100)]),
  });
  const agent = defineAgent({
    name: "guarded",
    tools: [tool],
    guardrails: {
      tool: [
        (input) => {
          if (input.phase === "before") return { action: "allow" };
          results.push(input.result);
          return { action: "block", reason: "Blocked result" };
        },
      ],
    },
  });
  const engine = createChatEngine({ router, agent });
  const events: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: "Start" } })) {
    events.push(event);
  }
  expect(results).toEqual([{ result: "raw" }]);
  expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: false });
  expect(events.some((event) => event.type === "custom")).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/chat/server/tool-custom-result.test.ts
```

Expected red: `toolCustomResult` is missing and tools receive no execution-scoped emitter.

- [ ] **Step 3: Write minimal implementation**

```ts
import type { CustomPart } from "../custom-part.js";

const brand: unique symbol = Symbol.for("@pelen/kit/tool-custom-result");

/**
 * A branded tool return carrying model-facing data and client-facing Custom Parts.
 *
 * @typeParam T - Type of the model-facing result.
 */
export interface ToolCustomResult<T = unknown> {
  /** Data passed through the model-facing Tool Loop. */
  readonly data: T;
  /** Candidate cards published after tool result guardrails allow the result. */
  readonly parts: readonly CustomPart[];
  /** Optional explicit client summary. @default undefined */
  readonly summary?: string;
}

type BrandedResult<T> = ToolCustomResult<T> & { readonly [brand]: true };

/**
 * Packages model-facing tool data and cards for the Tool Loop.
 *
 * @typeParam T - Type of the model-facing result.
 * @param data Result data, optionally wrapped with `toolMediaResult`.
 * @param parts Candidate Custom Parts to publish after tool result guardrails.
 * @param summary Optional client-facing summary.
 * @returns A branded tool result.
 * @example
 * ```ts
 * import { toolCustomResult } from "@pelen/kit/chat/server";
 * const result = toolCustomResult({ ok: true }, [
 *   { type: "custom", id: "job-1", kind: "demo.job", data: { pct: 100 } },
 * ], "Finished");
 * ```
 */
export function toolCustomResult<T>(
  data: T,
  parts: readonly CustomPart[],
  summary?: string,
): ToolCustomResult<T> {
  const result: BrandedResult<T> = {
    [brand]: true,
    data,
    parts,
    ...(summary !== undefined ? { summary } : {}),
  };
  return result;
}

/**
 * Recognizes a result produced by `toolCustomResult`.
 *
 * @param value Candidate tool return.
 * @returns Whether the value carries the shared brand and a parts array.
 * @example
 * ```ts
 * import { isToolCustomResult, toolCustomResult } from "@pelen/kit/chat/server";
 * isToolCustomResult(toolCustomResult({ ok: true }, []));
 * ```
 */
export function isToolCustomResult(value: unknown): value is ToolCustomResult {
  try {
    if (typeof value !== "object" || value === null) return false;
    return Object.getOwnPropertyDescriptor(value, brand)?.value === true &&
      Object.hasOwn(value, "data") &&
      Array.isArray(Object.getOwnPropertyDescriptor(value, "parts")?.value);
  } catch {
    return false;
  }
}
```

Export the two functions and `ToolCustomResult` from the server barrel. Add `export type EmitCustomPart = (part: CustomPart) => boolean` and optional `ChatToolExecuteOptions.emitCustomPart`, documented with `@default undefined`, active execution scope, and `false` on rejection or closure.

In `custom-emitter.ts`, implement the shared internal `createCustomPartEmitter(isOpen: () => boolean, publish: (event: CustomChatEvent) => void, flush: () => void): EmitCustomPart`. Keep a `Map<string, string>` of accepted IDs to kinds. Check `isOpen`, canonically parse, check kind and capacity, call `flush`, recheck `isOpen`, then reserve the ID before publishing. Pass only the canonical part to `publish`.

Refactor the existing Tool Loop body into `runToolLoopInternal<Ctx>(o: RunToolLoopOptions<Ctx>, turn?: { emitCustomPart: EmitCustomPart; setDisplayFlush(flush: () => void): void }): Promise<ToolLoopResult>`. Keep the public `runToolLoop(o)` wrapper and its current option fields. At the existing coalescer, register `flush` with `turn` when provided; otherwise create a loop-local emitter and close it in the loop’s `finally`. Export the internal function only from its module. Replace the server barrel’s `export *` for `tool-loop.js` with explicit exports for `runToolLoop`, `isAbortError`, `RunToolLoopOptions`, and `ToolLoopResult`. Update `runToolLoop` TSDoc with `@throws` for abort and invalid `maxToolSteps`. The `createChatEngine` example in Task 5 provides the normal public entry point and should use the same tool result contract.

Around each `tool.execute`, provide a wrapper that checks a per-execution flag before calling the shared emitter. For synchronous execution results, clear the flag before yielding to a microtask. For promise-like results, clear the flag in both settlement handlers, and clear it again in the existing execution `finally` for synchronous throws. Leave `agent-adapter.ts` passing the application’s existing `ctx` to `DefinedTool.run`; structured tools can return a branded result through that adapter.

At the current media unwrap and post-execution guardrail branch, apply these changes:

```ts
const customResult = isToolCustomResult(rawValue) ? rawValue : undefined;
const inner = customResult === undefined ? rawValue : customResult.data;
const mediaResult = isToolMediaResult(inner) ? inner : undefined;
let llmPayload = mediaResult === undefined ? inner : mediaResult.data;
```

Compute valid media from `mediaResult`. Run existing guardrails against `llmPayload`. In the allowed branch, emit existing media first and then submit `customResult.parts` in array order through the shared emitter. Invalid cards are skipped individually. Serialize only the resulting `llmPayload`. Preserve existing `tool.summarize` input when no transform ran. For a transformed result, follow the existing transformed-media summary path and suppress explicit pre-transform envelope summaries. For an untransformed result, select the outer explicit summary, then the tool’s `summarize` result, then the media explicit summary, then serialized content. Keep existing summary truncation and the fixed tool execution error.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/chat/server/tool-custom-result.test.ts tests/chat/protocol-media.test.ts tests/rpc/trpc-fullstack.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/chat/server/custom-result.ts src/chat/server/custom-emitter.ts src/chat/server/types.ts src/chat/server/tool-loop.ts src/chat/server/index.ts tests/chat/server/tool-custom-result.test.ts
git commit -m "feat(chat-server): publish custom parts from tools"
```

## Task 5 — Add the turn hook and persist ordered display snapshots

**Files:** Modify `src/chat/server/types.ts:1–5,59–81`, `src/chat/server/chat-engine.ts:1–34,62–89,308–330,490–637`, `src/chat/server/handler.ts:1–21,45–74,231–250`, `src/chat/server/message-mapper.ts:1–11,33–71,102–182`, and `tests/rpc/trpc-fullstack.test.ts:10–20,175–177,225–274`. Create `tests/chat/server/custom-parts.test.ts`. Verify `src/chat/server/stores/memory.ts:155–177` and the existing server type re-exports at `src/chat/server/index.ts:1–16`.

**Glossary and seams:** Chat Engine, Chat Handler, Chat Event, Tool Loop, Chat Session Store, Stored Chat Message, Custom Part.

- [ ] **Step 1: Write the failing test**

Add the following to the existing full-stack RPC test. The expected session schema is the projected UI message shape, while the direct store assertion checks the stored row.

```ts
const initialCard = {
  type: "custom", id: "job", kind: "demo.job", data: { pct: 0 },
} as const;
const finalCard = { ...initialCard, data: { pct: 100 } };
let cleanupCount = 0;
let emitAfterClose: (() => boolean) | undefined;

const engine = createChatEngine<TestCtx>({
  router, store, tools: [tool],
  onTurnStart({ emitCustomPart }) {
    expect(emitCustomPart(initialCard)).toBe(true);
    expect(emitCustomPart(finalCard)).toBe(true);
    emitAfterClose = () => emitCustomPart(initialCard);
    return () => { cleanupCount += 1; };
  },
});
```

After collecting the live events and loading the session:

```ts
expect(events.slice(0, 3)).toEqual([
  expect.objectContaining({ type: "session" }),
  { type: "custom", part: initialCard },
  { type: "custom", part: finalCard },
]);
expect(cleanupCount).toBe(1);
expect(emitAfterClose?.()).toBe(false);
expect(loaded?.messages.find((message) => message.role === "assistant")?.parts[0]).toEqual(finalCard);
const rows = await store.load({ userId: "user-1" }, sessionId);
expect(rows?.filter((row) => row.displayParts !== undefined)).toHaveLength(1);
expect(rows?.find((row) => row.role === "assistant")?.displayParts?.[0]).toEqual(finalCard);
```

In `tests/chat/server/custom-parts.test.ts`, use `testRouter` from Task 4’s code as a fixture template. For the empty-turn case use a provider that yields `start` and `finish` without text in `stream`; capture `request.request.messages` before the `finish`. Add these tests with imports from `../../../src/chat/server/index.js`:

```ts
const zero = { type: "custom", id: "job", kind: "demo.job", data: { pct: 0 } } as const;
const finished = { ...zero, data: { pct: 100 } };

it("deep-clones stored display snapshots and consumes a grouped transcript once", async () => {
  const store = memorySessionStore();
  const { id } = await store.create(undefined);
  const data = { pct: 100 };
  await store.append(undefined, id, [
    {
      id: "a", role: "assistant", content: "Before", createdAt: 1,
      toolCalls: [{ id: "tc", name: "work", args: {} }],
      displayParts: [
        { type: "text", text: "Before" },
        { ...zero, data },
        { type: "media", kind: "image", url: "javascript:alert(1)" },
        { type: "tool", id: "tc", name: "work", args: {}, status: "done", summary: "Done" },
        { type: "text", text: "After" },
      ],
    },
    { id: "t", role: "tool", content: "model result", createdAt: 2, toolCallId: "tc" },
    { id: "b", role: "assistant", content: "After", createdAt: 3 },
  ]);
  data.pct = -1;
  const loaded = (await store.load(undefined, id))!;
  const loadedPart = loaded[0]?.displayParts?.[1];
  expect(loadedPart).toEqual(finished);
  if (loadedPart?.type === "custom") (loadedPart.data as { pct: number }).pct = -2;
  const [message] = storedToUiMessages((await store.load(undefined, id))!);
  expect(message?.id).toBe("a");
  expect(message?.parts).toEqual([
    { type: "text", text: "Before" },
    finished,
    { type: "tool", id: "tc", name: "work", args: {}, status: "done", summary: "Done" },
    { type: "text", text: "After" },
  ]);
});

it("persists a custom-only aborted turn and excludes it from later model input", async () => {
  const { router, requests } = emptyTurnRouter();
  const store = memorySessionStore();
  const abort = new AbortController();
  const emitters: EmitCustomPart[] = [];
  const cleanups: string[] = [];
  const engine = createChatEngine({
    router, store,
    onTurnStart({ emitCustomPart, request, messageId }) {
      emitters.push(emitCustomPart);
      if (request.message.content === "first") {
        expect(emitCustomPart(zero)).toBe(true);
        expect(emitCustomPart(finished)).toBe(true);
        abort.abort();
        expect(emitCustomPart(zero)).toBe(false);
      }
      return () => { cleanups.push(messageId); throw Error("cleanup detail"); };
    },
  });
  const first: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: "first" } }, abort.signal)) {
    first.push(event);
  }
  const session = first.find((event) => event.type === "session")!;
  expect(first.at(-1)?.type).toBe("aborted");
  const rows = await store.load(undefined, session.sessionId);
  expect(rows?.find((row) => row.role === "assistant")).toMatchObject({
    id: session.messageId, content: "", displayParts: [finished],
  });
  expect(cleanups).toEqual([session.messageId]);
  expect(emitters[0]?.(zero)).toBe(false);

  for await (const event of engine.streamTurn(undefined, {
    sessionId: session.sessionId, message: { content: "second" },
  })) {
    if (event.type === "error") throw Error(event.message);
  }
  expect(requests.at(-1)?.some((message) => message.role === "assistant")).toBe(false);
});
```

Also exercise the router-form Fetch handler with `createChatHandler({ router, onTurnStart })`, a POST `Request`, and `createSSEParser` over `await response.text()`. Assert a card follows `session` and that a hook throwing `Error("private hook detail")` terminates with the fixed sanitized `internal` event. Use a held provider promise and `engine.deleteSession(undefined, sessionId)` to assert immediate emitter closure, an aborted stream, one cleanup call, and a `null` store load. Add an output-guardrail block after a host card to assert that only the user row is retained. Include a two-tool-round fixture with projected parts in the order `text → custom → tool → media → tool → text`, two updates of the same ID, and a single `store.append` of the produced assistant/tool batch.

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/chat/server/custom-parts.test.ts tests/rpc/trpc-fullstack.test.ts
```

Expected red: the engine ignores `onTurnStart`, and reload reconstructs parts from transcript rows instead of using the ordered snapshot. If the tRPC session output rejects the new discriminant after the engine test turns green, add the shared `UiMessagePartSchema` to the `getSession` output validator in the existing `createChatTrpcRouter` implementation. Its module is outside the permitted draft read scope. Locate the declaration with `rg -n 'export function createChatTrpcRouter' src/rpc/server` before editing, and stage that file with this task if the regression requires it.

- [ ] **Step 3: Write minimal implementation**

Add the public hook types to `types.ts`:

```ts
/**
 * Called after the Chat Engine emits the turn's session event.
 *
 * @typeParam Ctx - Host request context.
 * @param turn - The opened turn and its scoped emitter.
 * @returns An optional cleanup callback, invoked once when the turn closes.
 */
export type OnChatTurnStart<Ctx = unknown> = (turn: ChatTurnContext<Ctx>) => void | (() => void);

/**
 * Host context for an opened Chat Engine turn.
 *
 * @typeParam Ctx - Host request context.
 */
export interface ChatTurnContext<Ctx = unknown> {
  /** Context used to authorize and configure this request. */
  readonly ctx: Ctx;
  /** Effective request after input validation and guardrails. */
  readonly request: ChatRequest;
  /** Session receiving the turn. */
  readonly sessionId: string;
  /** Assistant message receiving display parts. */
  readonly messageId: string;
  /** Signal aborted when the turn is cancelled or its session is deleted. */
  readonly signal: AbortSignal;
  /** Publishes a Custom Part synchronously while the turn accepts display events. */
  readonly emitCustomPart: EmitCustomPart;
}
```

Add `onTurnStart?: OnChatTurnStart<Ctx>` to `CreateChatEngineOptions` and the router-form handler options, with `@default undefined`. Forward it through the handler’s existing conditional-spread engine construction. Configure engine-form handlers through `createChatEngine`. Extend both factory docs with compiling option examples, such as:

```ts
import type { Router } from "@pelen/kit/ai";
import { createChatEngine } from "@pelen/kit/chat/server";

function makeEngine(router: Router) {
  return createChatEngine({
    router,
    onTurnStart({ emitCustomPart, messageId }) {
      emitCustomPart({
        type: "custom", id: "ready", kind: "demo.status", data: { messageId },
      });
    },
  });
}
```

In `executeTurn`, retain the existing pre-open abort checks and user write. After preparing `messages`, initialize a projection with `initialChatState()`, then reduce the newly generated session event into it and forward that event. Invoke `onTurnStart` immediately, before `status` and before the Tool Loop. Catch a synchronous hook exception in its own branch, call the existing server-side `reportError`, emit the fixed `internalError()` payload, and return without invoking the loop. The enclosing `finally` still releases the lock and linked signal listeners.

Use the same emitter for the hook and `runToolLoopInternal`. Maintain `accepting`, `sawCustom`, the projection, and a no-op `flushDisplay` until the loop registers its coalescer. The emitter’s open predicate checks `accepting`, `!entry.deleted`, and `!turnSignal.aborted`. Project only `delta`, `reasoning`, `tool_call`, `tool_result`, `media`, and accepted `custom` events. Reduce first, then forward each event. Attach the custom snapshot only when `sawCustom` is true.

When calling the loop, filter previously persisted display-only assistant rows out of `messages` using the precise predicate from the design. Keep all transcript rows needed for cursor resolution, regeneration, and session load.

```ts
const modelHistory = messages.filter((row) =>
  !(row.role === "assistant" && row.displayParts !== undefined &&
    !row.content && !row.toolCalls?.length && !row.media?.length),
);
```

Centralize finalization in `rowsForPersistence(terminal: ChatEvent): readonly StoredChatMessage[]` inside the opened turn. Set `accepting = false` before snapshot creation or an awaited store write. Reduce the intended terminal event into a copy of the projection to capture final tool status. When custom cards exist, attach the parts to the first `produced` assistant row and set its ID to `messageId`. If no assistant row was produced, create `{ id: messageId, role: "assistant", content: "", createdAt: now(), displayParts }`. Run this inside the existing success, partial-abort, and eligible error-save branches. Set `persistenceAttempted` before each append. Preserve the output-guardrail early return and deleted-session gates. When `onTurnStart` aborts synchronously, enter the existing abort persistence path with an empty `produced` batch and finalize the accepted card. Close the emitter before invoking the cleanup callback in `finally`, contain cleanup errors, and release linked signals and locks in all cases.

In `message-mapper.ts`, add an internal `sanitizeDisplayParts(value: unknown): UiMessagePart[] | null`. For an array, walk entries in order:

- Canonically validate Custom Parts and keep the first valid occurrence of each ID, up to 64.
- Use `cloneMediaPart` for media after checking valid `kind` and a string `url`. Strip an unsafe poster and omit media with unsafe URLs.
- Check `text` and `reasoning` for string `text`. Check tool parts for a string ID and name and one of the three statuses. Copy their `args` and optional `result` through `cloneArgs`. Retain well-typed optional summary and activity fields.
- Use the snapshot if at least one valid Custom Part survives. Otherwise use legacy reconstruction.

At the start of an assistant group, choose sanitized snapshot or legacy parts. Track authoritative UI messages in a `Set<UiMessage>`. While consuming the existing assistant/tool group, skip `appendAssistantParts` for a snapshot-owned group. Have `attachToolResult` skip snapshot-owned messages during any backward search so legacy tool rows cannot overwrite snapshot results. Reset the group on user rows and preserve existing legacy behavior. Document `storedToUiMessages` with its input, return type, and an example mapping one assistant row with `id`, `role`, `content`, and `createdAt`.

The memory store uses `structuredClone` on the entire batch in `append` and on stored rows in `load`. Retain that implementation and prove both isolation directions with the new regression test.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/chat/server/custom-parts.test.ts tests/chat/server/tool-custom-result.test.ts tests/rpc/custom-parts.test.ts tests/rpc/trpc-fullstack.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/chat/server/types.ts src/chat/server/chat-engine.ts src/chat/server/handler.ts src/chat/server/message-mapper.ts tests/chat/server/custom-parts.test.ts tests/rpc/trpc-fullstack.test.ts
git add -u -- src/rpc/server
git commit -m "feat(chat-server): persist ordered custom display parts"
```

## Task 6 — Render cards and preserve Solid owners during updates

**Files:** Create `src/ui/chat/chat-renderers.tsx` and `tests/ui/chat-custom-renderers.test.tsx`. Modify `src/ui/chat/assistant-segments.ts:1–107,128–176,225–319`, `src/ui/chat/chat-message.tsx:1–35,58–81,120–198,267–274`, `src/ui/chat/chat-thread.tsx:1–57,109–126`, `src/ui/chat/chat-panel.tsx:1–57,127–177`, `src/ui/chat/chat-sidebar.tsx:1–33,329–345`, and `src/ui/index.ts:197–202`. Use `tests/ui/rich-chat.test.tsx:241–end` for existing rendering and panel regressions.

**Glossary and seams:** Chat Renderer Registry, Custom Part, Media Part, Chat Thread, Chat Panel, Chat Sidebar.

- [ ] **Step 1: Write the failing test**

```tsx
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { expect, it, vi } from "vitest";
import {
  initialChatState, reduceChat, type ChatEvent, type CustomPart, type UiMessage,
} from "../../src/chat/index.js";
import {
  ChatMessage, ChatPanel, ChatSidebar, ChatThread, createPelenChat, type ChatPartRenderer,
} from "../../src/ui/index.js";

const card = (pct: number): CustomPart =>
  ({ type: "custom", id: "job", kind: "demo.job", data: { pct } });

it("preserves focus, local state, and DOM identity through same-ID stream updates", () => {
  let state = reduceChat(initialChatState(), { type: "session", sessionId: "s", messageId: "a" });
  state = reduceChat(state, { type: "custom", part: card(0) });
  const [messages, setMessages] = createSignal(state.messages);
  let mounts = 0;
  const renderer: ChatPartRenderer<CustomPart> = (part) => {
    mounts += 1;
    const [expanded, setExpanded] = createSignal(false);
    const progress = () => {
      const data = part.data;
      return data !== null && typeof data === "object" && "pct" in data ? Number(data.pct) : 0;
    };
    return (
      <div>
        <input aria-label="Job note" />
        <button type="button" onClick={() => setExpanded(true)}>Expand job</button>
        <output>{expanded() ? "Expanded " : ""}{progress()}%</output>
      </div>
    );
  };

  render(() => <ChatThread sessionId="s" messages={messages()} renderers={{ "demo.job": renderer }} />);
  fireEvent.click(screen.getByRole("button", { name: "Expand job" }));
  const note = screen.getByRole("textbox", { name: "Job note" }) as HTMLInputElement;
  note.focus();
  fireEvent.input(note, { target: { value: "Keep this" } });

  for (const pct of [25, 50, 100]) {
    state = reduceChat(state, { type: "delta", text: `Step ${pct}. ` });
    state = reduceChat(state, { type: "custom", part: card(pct) });
    setMessages(state.messages);
    expect(screen.getByRole("textbox", { name: "Job note" })).toBe(note);
    expect(document.activeElement).toBe(note);
    expect(note.value).toBe("Keep this");
    expect(screen.getByText(`Expanded ${pct}%`)).toBeInTheDocument();
  }
  expect(mounts).toBe(1);
});

it("inherits registry entries, overrides by own key, and routes actions with IDs", async () => {
  const onAction = vi.fn();
  const onSend = vi.fn();
  const message: UiMessage = {
    id: "a", role: "assistant", status: "done", createdAt: 0,
    parts: [card(0), { ...card(0), id: "other", kind: "demo.other" }],
  };
  render(() => (
    <ChatSidebar open onClose={() => undefined} onAction={onAction} renderers={{
      "demo.job": () => <span>Parent job</span>,
      "demo.other": () => <span>Inherited card</span>,
    }}>
      <ChatThread messages={[message]} sessionId="s" onSend={onSend} renderers={{
        "demo.job": (_part, ctx) => (
          <>
            <button type="button" onClick={() => void ctx.act({ name: "open", data: 1 })}>Open job</button>
            <button type="button" onClick={() => void ctx.send("Continue")}>Send follow-up</button>
          </>
        ),
      }} />
    </ChatSidebar>
  ));
  expect(screen.getByText("Inherited card")).toBeInTheDocument();
  expect(screen.queryByText("Parent job")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open job" }));
  fireEvent.click(screen.getByRole("button", { name: "Send follow-up" }));
  await waitFor(() => {
    expect(onAction).toHaveBeenCalledWith({ name: "open", data: 1 }, { sessionId: "s", messageId: "a" });
    expect(onSend).toHaveBeenCalledWith("Continue");
  });
});

it("isolates throwing renderers and never exposes unknown card payloads", () => {
  const message: UiMessage = {
    id: "a", role: "assistant", status: "done", createdAt: 0,
    parts: [
      card(0),
      { ...card(0), id: "unknown", kind: "demo.unknown", data: "private payload" },
      { type: "text", text: "Still visible" },
    ],
  };
  const registry = Object.assign(Object.create({ "demo.unknown": () => <span>Inherited renderer</span> }), {
    "demo.job": () => { throw Error("private renderer failure"); },
  });
  render(() => <ChatMessage message={message} renderers={registry} />);
  expect(screen.getAllByRole("region", { name: "Unsupported chat card" })).toHaveLength(2);
  expect(screen.getByText("demo.unknown")).toBeInTheDocument();
  expect(screen.getByText("Still visible")).toBeInTheDocument();
  expect(screen.queryByText(/private|Inherited renderer/)).toBeNull();
});
```

Add a panel test using the held-stream pattern in `tests/ui/rich-chat.test.tsx:519–549`. The stream yields `session`, a registered card, a `tool_call`, an image, waits on a promise, then yields `tool_result` and `done`. Capture the renderer’s `ctx.send` with a button click or through its setup closure. Assert `await send("  ")` and `await send("Next")` while streaming return `false`, then release the stream and assert the next send returns `true` and the host `onSend` receives one text argument. In the same fixture, assert an inline registered tool moves from `running` to `done` with one mount while `showToolDetails` is omitted. Supply an unsafe image alongside the valid one and assert the override only receives the valid image. Verify an override returning `null`, returning `undefined`, or throwing displays the existing image view. Add a standalone card assertion that missing callbacks resolve `false` and a rejecting `onAction` propagates through `ctx.act`.

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/ui/chat-custom-renderers.test.tsx
```

Expected red: registry props have no effect, no custom card mounts, and the old message iterator cannot preserve a renderer owner across replacement message objects.

- [ ] **Step 3: Write minimal implementation**

In `chat-renderers.tsx`, define and export the public types below. Keep the Solid context and its helpers module-local to the UI entry point.

```tsx
import type { JSX } from "solid-js";
import type { ChatJsonValue, CustomPart, MediaPart, ToolPart } from "../../chat/index.js";

/** Identifies the chat message from which a renderer interaction originated. */
export interface ChatRenderIds {
  /** Active session ID, when available. */
  readonly sessionId: string | undefined;
  /** ID of the message containing the rendered part. */
  readonly messageId: string;
}

/** A host-defined action initiated by a chat renderer. */
export interface ChatRenderAction {
  /** Name interpreted by the host action callback. */
  readonly name: string;
  /** Optional bounded JSON-shaped action data. @default undefined */
  readonly data?: ChatJsonValue;
}

/** Message identity and interaction methods available to a chat renderer. */
export interface ChatRenderContext extends ChatRenderIds {
  /**
   * Sends a text follow-up through the host or panel.
   * @param text - Follow-up text.
   * @returns Whether a send callback accepted the request.
   * @throws If the selected host callback rejects.
   */
  send(text: string): Promise<boolean>;
  /**
   * Dispatches an application-defined action with the current message IDs.
   * @param action - Host-defined action.
   * @returns Whether an action callback was configured.
   * @throws If the host action callback rejects.
   */
  act(action: ChatRenderAction): Promise<boolean>;
}

/**
 * Renders an inline chat part with access to message actions.
 * @typeParam Part - Part accepted by this renderer.
 * @param part - Reactive part view or sanitized media segment.
 * @param ctx - Origin IDs and interaction hooks.
 * @returns Solid JSX for the part.
 */
export type ChatPartRenderer<Part> = (part: Part, ctx: ChatRenderContext) => JSX.Element;

/**
 * Registry of chat renderer functions keyed by Custom Part kind or tool name.
 * @typeParam Part - Part accepted by registry entries.
 */
export type ChatRendererMap<Part> = Readonly<Partial<Record<string, ChatPartRenderer<Part>>>>;

/** Sanitized image group, video, or audio passed to a media override. */
export type ChatMediaSegment =
  | { readonly kind: "image"; readonly items: readonly MediaPart[] }
  | { readonly kind: "video" | "audio"; readonly item: MediaPart };

/** Renderer overrides and interactions supplied by a chat surface. */
export interface ChatRendererProps {
  /** Custom Part renderers keyed by namespaced kind. @default undefined */
  renderers?: ChatRendererMap<CustomPart>;
  /** Inline Tool Part renderers keyed by tool name. @default undefined */
  toolRenderers?: ChatRendererMap<ToolPart>;
  /** Receives sanitized media. Nullish results select the built-in view. @default undefined */
  renderMedia?: ChatPartRenderer<ChatMediaSegment>;
  /** Handles renderer actions with their origin IDs. @default undefined */
  onAction?: (action: ChatRenderAction, ids: ChatRenderIds) => void | Promise<void>;
}
```

Use `createContext` and an internal `ChatRendererScope` component that takes a live `options: ChatRendererProps` object, an optional boolean-returning `send`, and children. `useChatRendererOptions(local)` returns getters that merge own enumerable keys from inherited and local maps with local precedence. Use `{ ...parent, ...child }`, and resolve every entry via `Object.hasOwn` plus `typeof value === "function"`. Scalar getters use `local.renderMedia ?? parent?.renderMedia` and `local.onAction ?? parent?.onAction`. Use reactive getter props or context reads throughout. Wrap sidebar children at line 341, panel content at its root, and the thread’s message list at its root. Keep internal scope helpers out of `src/ui/index.ts`.

Add `sessionId` and `onSend` to `ChatThreadProps` and `ChatMessageProps`, both with `@default undefined`. Panel uses the controller’s `sessionId()` and provides a scope send callback:

```ts
const sendFromRenderer = async (text: string): Promise<boolean> => {
  const content = text.trim();
  if (content.length === 0 || streaming()) return false;
  const send = props.onSend;
  if (send === undefined) await chat().send(content);
  else await send(content);
  return true;
};
```

Standalone send invokes the nearest standalone `onSend` if present and resolves `true` after it completes. Without a local callback, inherit the enclosing scope’s send or resolve `false`. Build the render context with getters for the current IDs. `act` resolves the current host callback and passes a fresh `{ sessionId, messageId }`; preserve callback rejections.

In `ChatThread`, reconcile stable records, and keep the existing scroll effect and live log. Add a `custom` branch to `trackMessages` that reads `part.data` instead of `part.text`.

```tsx
type MessageRecord = {
  readonly message: () => UiMessage;
  readonly setMessage: (message: UiMessage) => void;
};

let records = new Map<string, MessageRecord>();
const orderedRecords = createMemo(() => {
  const session = props.sessionId ?? "";
  const next = new Map<string, MessageRecord>();
  const ordered = props.messages.map((message): MessageRecord => {
    const key = `${session}:${message.id}`;
    let record = records.get(key);
    if (record === undefined) {
      const [getMessage, setMessage] = createSignal(message);
      record = { message: getMessage, setMessage };
    } else {
      record.setMessage(message);
    }
    next.set(key, record);
    return record;
  });
  records = next;
  return ordered;
});
```

Render `<For each={orderedRecords()}>` with `<ChatMessage message={record.message()} sessionId={props.sessionId} … />`. Retain the existing retry, render-content, activity-label, and tool-detail forwarding as reactive props. The session key drops old owners on a session change.

Keep `GroupedAssistantSegment`’s existing `type` discriminator, including `{ readonly type: "custom"; readonly id: string; readonly part: CustomPart }`. Use a separate `prevCustomById` map and a `CustomSegmentInternals` variant carrying the anchor and setter. Flush pending images before custom cards and before rendered tool cards. Reuse an existing segment by ID and update its signal. Keep the wrapper passed to the renderer constant:

```ts
const [current, setPart] = createSignal(part);
const reactivePart: CustomPart = {
  type: "custom",
  get id() { return current().id; },
  get kind() { return current().kind; },
  get data() { return current().data; },
};
const segment = { type: "custom", id: part.id, part: reactivePart } as const;
```

Use the same pattern for the tool segment, with getters for `id`, `name`, `args`, `status`, `summary`, `result`, and `activityLabel`. Add a `hasToolRenderer: (name: string) => boolean` optional argument after `previous` to `groupAssistantParts`. Render a tool segment when details are enabled or the callback confirms a registered renderer. Keep unregistered tool steps in the existing calm indicator.

For image overrides, carry the canonical safe `MediaPart` for each grouped item alongside its built-in gallery fields, reusing the existing image cache per source part. For video and audio, pass a copy with the safe `src` as `url`, and omit any rejected `poster`. Build public media segments from these safe objects.

Within each `<Switch>` match, use a keyed `<Show>` keyed by the renderer function, with an `<ErrorBoundary>` inside that owner. Mount the selected function with the stable reactive wrapper. Compute custom output under the boundary via JSX children so a synchronous throw reaches that boundary. For custom cards, use the same unsupported-card view for unknown kinds and throws:

```tsx
<div role="region" aria-label="Unsupported chat card"
     class="rounded-md border border-border bg-muted/50 px-3 py-2">
  <p>Unsupported chat card</p>
  <span class="font-mono text-xs text-muted-foreground">{part.kind}</span>
</div>
```

For tools, use `ToolCallPill` as the inline error fallback. For media, keep the current gallery, video, and audio JSX in local fallback functions, and choose the fallback with `rendered() ?? fallback()` inside the boundary. Key reset on renderer-function changes so a replacement renderer gets a fresh boundary. Export the seven public renderer types from `src/ui/index.ts`. Update the four component TSDoc blocks with `@param props`, return, renderer reach, and JSX examples. Include a `ChatMessage` example using a `UiMessage` parameter, a `ChatThread` example accepting `UiMessage[]`, a panel example using an existing `PelenChat` parameter, and a sidebar example with `open`, `onClose`, and children.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/ui/chat-custom-renderers.test.tsx tests/ui/rich-chat.test.tsx
```

- [ ] **Step 5: Commit**

```bash
git add src/ui/chat/chat-renderers.tsx src/ui/chat/assistant-segments.ts src/ui/chat/chat-message.tsx src/ui/chat/chat-thread.tsx src/ui/chat/chat-panel.tsx src/ui/chat/chat-sidebar.tsx src/ui/index.ts tests/ui/chat-custom-renderers.test.tsx
git commit -m "feat(ui): render chat cards with stable streaming identity"
```

## Task 7 — Verify the public surface and package boundaries

**Files:** Modify `tests/public-api.test.ts:116–151,221–239` and `tests/ui/public-api.test.tsx:1–13`. Run `tests/boundaries.test.ts` as an existing gate. Keep the existing UI runtime snapshot because this design adds type-only UI exports.

**Glossary and seams:** Entry Point, Chat Event, Custom Part, Chat Renderer Registry, Chat Session Store, RPC.

- [ ] **Step 1: Write the failing test**

Extend the existing exact test blocks with assertions on built entry points:

```ts
expect(Object.keys(chat)).toEqual(expect.arrayContaining([
  "isCustomPart", "parseCustomPart", "MAX_CUSTOM_PART_ID_LEN", "MAX_CUSTOM_PART_KIND_LEN",
  "MAX_CUSTOM_PART_BYTES", "MAX_CUSTOM_PART_DEPTH", "MAX_CUSTOM_PART_NODES",
  "MAX_CUSTOM_PARTS_PER_MESSAGE",
]));
expect(Object.keys(chatServer)).toEqual(expect.arrayContaining(["isToolCustomResult", "toolCustomResult"]));
expect(Object.keys(rpc)).toEqual(expect.arrayContaining(["CustomPartSchema", "UiMessagePartSchema"]));
```

Extend `tests/ui/public-api.test.tsx` with compile-time assertions of all four component props and both IDs:

```ts
import { expectTypeOf } from "vitest";
import type {
  ChatMessageProps, ChatPanelProps, ChatPartRenderer, ChatRenderContext, ChatRendererProps,
  ChatSidebarProps, ChatThreadProps,
} from "../../dist/ui/index.js";
import type { CustomPart } from "../../dist/chat/index.js";

it("publishes the renderer contract on each chat surface", () => {
  expectTypeOf<ChatMessageProps>().toExtend<ChatRendererProps>();
  expectTypeOf<ChatThreadProps>().toExtend<ChatRendererProps>();
  expectTypeOf<ChatPanelProps>().toExtend<ChatRendererProps>();
  expectTypeOf<ChatSidebarProps>().toExtend<ChatRendererProps>();
  expectTypeOf<NonNullable<ChatRendererProps["renderers"]>[string]>()
    .toEqualTypeOf<ChatPartRenderer<CustomPart> | undefined>();
  expectTypeOf<ChatRenderContext["sessionId"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf<ChatRenderContext["messageId"]>().toEqualTypeOf<string>();
});
```

Also check `StoredChatMessage` exported from `dist/chat` is the same type as `StoredChatMessage` exported from `dist/chat/server`. Verify these compile-time assertions using the repository TypeScript check as well as running the test files.

- [ ] **Step 2: Run test to verify it fails**

```bash
npm run build
npx vitest run tests/public-api.test.ts tests/ui/public-api.test.tsx tests/boundaries.test.ts
```

This is a release-surface verification task. A clean red run may be absent because Tasks 1–6 already export the symbols. To verify the runtime assertion detects an omission, before the green run build once with the `CustomPartSchema` re-export omitted from `src/rpc/index.ts`, run `npx vitest run tests/public-api.test.ts`, and expect the missing `CustomPartSchema` assertion to fail. Restore the exact export immediately and include the restored build in the green run.

- [ ] **Step 3: Write minimal implementation**

Close any discovered barrel omissions using explicit exports. The supported surface consists of the custom protocol types, validator functions, and limits from `chat`; stored-row types from both `chat` and `chat/server`; `toolCustomResult`, `isToolCustomResult`, and the turn-hook types from `chat/server`; `CustomPartSchema` and `UiMessagePartSchema` from `rpc`; and type-only renderer contracts from `ui`. Schema and store data imports remain isomorphic, and UI code imports only the chat client surface. Update the existing assertion lists; keep the external UI snapshot byte-for-byte identical when only types are added.

- [ ] **Step 4: Run test to verify it passes**

```bash
npm run build
npx vitest run tests/public-api.test.ts tests/ui/public-api.test.tsx tests/boundaries.test.ts
npm run typecheck
npm run test
```

If the route-level tests uncovered additional imports, verify the boundary tests against the rebuilt artifacts before proceeding.

- [ ] **Step 5: Commit**

```bash
git add tests/public-api.test.ts tests/ui/public-api.test.tsx
git commit -m "test: verify public custom chat contracts"
```

## Task 8 — Ship the deterministic demo and synchronize documentation

**Files:** Modify `demo/server/agent.ts:1–31,149–175`, `demo/server/tools.ts:1–22,46–58`, `demo/client/pages/assistant.tsx:1–5,53–66`, and `demo/client/app.tsx:23–28,108–125`. Create `demo/client/chat-renderers.tsx` and `tests/chat/server/demo-custom-cards.test.ts`. Verify `demo/client/chat-context.tsx:196–221,270–289`. Update `GLOSSARY.md` at `Chat Event` and its neighboring chat terms, `skills/pelen-chat/SKILL.md:6–8,26–71,72–129,161–170`, `skills/pelen-ui/SKILL.md:38–47,138–146`, `skills/pelen/SKILL.md:44–61`, `README.md:119–153,242–281`, `site/content/chat.md:69–90,148–end`, `site/content/components.md:35–69`, and generated `src/skills/data.ts`. The demo server bootstrap is outside the permitted draft read scope. Locate its existing `createDemoAgent` call with `rg -n 'createDemoAgent\(' demo/server -g '*.ts' -g '!agent.ts'` and wire the deterministic adapter at that engine construction.

**Glossary and seams:** Chat Renderer Registry, Custom Part, Chat Event, Chat Engine, Tool Loop, Chat Session Store, Entry Point.

- [ ] **Step 1: Write the failing test**

Use the demo’s public-specifier imports and a local fake provider. Run the package build from Task 7 first so the demo imports resolve. Test the actual engine adapter, both turns, streamed progress, and stored reload.

```ts
import { expect, it } from "vitest";
import { createRouter } from "@pelen/kit/ai";
import type { ChatEvent } from "@pelen/kit/chat";
import { createChatEngine, memorySessionStore } from "@pelen/kit/chat/server";
import {
  createDemoCardStreamAdapter, demoProposalTool, DEMO_PROPOSAL_PROMPT, DEMO_START_PROMPT,
} from "../../../demo/server/agent.js";
import { demoJobTool } from "../../../demo/server/tools.js";

it("offers a deterministic proposal and reloads the completed job card", async () => {
  const forbiddenFallback = async (): Promise<never> => {
    throw Error("The card demo called the provider");
  };
  const store = memorySessionStore();
  const engine = createChatEngine({
    router: createRouter({ providers: [] }),
    store,
    tools: [demoProposalTool, demoJobTool],
    streamAdapter: createDemoCardStreamAdapter(forbiddenFallback),
  });

  const first: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: DEMO_PROPOSAL_PROMPT } })) {
    first.push(event);
  }
  const session = first.find((event) => event.type === "session")!;
  expect(first.find((event) => event.type === "custom")).toMatchObject({
    part: { id: "proposal", kind: "demo.proposal" },
  });

  const second: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, {
    sessionId: session.sessionId, message: { content: DEMO_START_PROMPT },
  })) {
    second.push(event);
  }
  expect(second.filter((event) => event.type === "custom").map((event) => event.part.data))
    .toEqual([{ pct: 0 }, { pct: 25 }, { pct: 60 }, { pct: 100 }]);
  const loaded = await engine.getSession(undefined, session.sessionId);
  expect(loaded?.messages.at(-1)?.parts.filter((part) => part.type === "custom")).toEqual([
    { type: "custom", id: "job", kind: "demo.job", data: { pct: 100 } },
  ]);
});
```

Use a configured `custom` provider with a throwing test transport if `createRouter` requires a nonempty ladder. Keep the fallback assertion in either case.

- [ ] **Step 2: Run test to verify it fails**

```bash
npm run build
npx vitest run tests/chat/server/demo-custom-cards.test.ts
```

Expected red: the demo does not export a proposal tool, a job tool, or a deterministic adapter.

- [ ] **Step 3: Write minimal implementation**

In `demo/server/agent.ts`, export `DEMO_PROPOSAL_PROMPT = "Show me a job proposal"` and `DEMO_START_PROMPT = "Start the example job"` for the deterministic selection logic. Add `demoProposalTool` with `zodChatTool`, name `"propose_demo_job"`, `z.object({})`, and this return:

```ts
toolCustomResult(
  { offered: true },
  [{ type: "custom", id: "proposal", kind: "demo.proposal", data: { label: "Run the example job" } }],
  "Prepared example job",
);
```

Include it in the `defineAgent` tools array. In `demo/server/tools.ts`, add `demoJobTool: ChatTool<undefined>` named `"run_example_job"` with no arguments. Its `async execute` submits ID `"job"`, kind `"demo.job"`, and data `{ pct }` for `0`, `25`, `60`, and `100`. Wait 180 ms between steps with an abort-aware `setTimeout` promise. Remove the abort listener when the timer resolves and clear the timer when abort wins. Return `{ completed: false }` as soon as the signal aborts or an available emitter returns `false`; return `{ completed: true }` after 100. Use `summarize` to display `"Example job complete"` after success. Register the plain job tool alongside `agent.tools` in the demo engine’s explicit `tools` option.

Use the existing public adapter signature for `createDemoCardStreamAdapter(fallback: RouterStreamAdapter = defaultRouterStreamAdapter): RouterStreamAdapter`. Find the latest user transcript row and match its content exactly against the two prompts. An unmatched request calls `fallback(options)` with its original options. For a matched request, inspect the rows *after* that user row for the corresponding tool result. On the first model round return a tool call with empty arguments and a fixed ID scoped to the user row, using `"propose_demo_job"` or `"run_example_job"` as appropriate. On the next model round return the text `"The proposal is ready."` or `"The example job finished."` with a stop finish. Return the adapter’s ordinary `text`, `reasoning`, `toolCalls`, and finish fields, and use the abort signal before either return. This demo-specific adapter exercises the actual Tool Loop in both mock and live mode with no credential dependency for the two fixed prompts. Use the existing default stream adapter for ordinary chat. Document its parameter, return, abort behavior, and a compiling example wrapping `defaultRouterStreamAdapter`.

In `demo/client/chat-renderers.tsx`, define one `ChatRendererMap<CustomPart>` shared by both chat surfaces:

```tsx
import { createSignal } from "solid-js";
import type { CustomPart } from "@pelen/kit/chat";
import type { ChatRendererMap } from "@pelen/kit/ui";

export const demoChatRenderers: ChatRendererMap<CustomPart> = {
  "demo.proposal": (_part, ctx) => {
    const [sending, setSending] = createSignal(false);
    const [status, setStatus] = createSignal("");
    async function start(): Promise<void> {
      if (sending()) return;
      setSending(true);
      try {
        const accepted = await ctx.send("Start the example job");
        setStatus(accepted ? "Example job started." : "Wait for the current turn to finish.");
      } catch {
        setStatus("The example job could not start.");
      } finally {
        setSending(false);
      }
    }
    return (
      <div class="rounded-lg border border-border bg-card p-3">
        <p>Run the example job</p>
        <button type="button" disabled={sending()} onClick={() => void start()}>
          Start job
        </button>
        <p role="status">{status()}</p>
      </div>
    );
  },
  "demo.job": (part) => {
    const percent = () => {
      const data = part.data;
      if (data === null || typeof data !== "object" || !("pct" in data)) return 0;
      const pct = data.pct;
      return typeof pct === "number" ? Math.min(100, Math.max(0, pct)) : 0;
    };
    return (
      <div class="rounded-lg border border-border bg-card p-3">
        <label>Example job <progress max={100} value={percent()} /></label>
        <p>{percent() === 100 ? "Complete" : `${percent()}%`}</p>
      </div>
    );
  },
};
```

Pass the registry directly to the full-page `ChatPanel` and to `ChatSidebar` for drawer inheritance. Add the proposal prompt to both suggestion lists. To share the exact prompt literals without importing server code into the client, move the two string constants into `demo/chat-card-prompts.ts`, re-export them from the agent for the test, and import the shared constants from the page, app shell, and renderer. Existing `chat-context.tsx` session loading consumes projected `UiMessage.parts` and should pass the card through as it does the other parts.

Update the documentation with these concrete additions:

- In `GLOSSARY.md`, include `custom` under **Chat Event**. Define **Custom Part** as a namespaced application display snapshot with a message-scoped ID. Define **Chat Renderer Registry** as the Solid mapping from kinds or tool names to renderer functions, with a media override.
- In the chat skill and site chat page, show the event envelope, validation bounds, same-ID/same-kind updates, `toolCustomResult` composition, and `onTurnStart` cleanup. Explain that stores projecting their own fields should persist optional `displayParts`, and cover display-only rows and legacy reload. Use the Task 5 hook example and the Task 4 tool result example.
- In the UI skill and components page, show `ChatSidebar` passing inherited registry props to a descendant `ChatPanel`; include a `demo.job` renderer reading `part.data` in JSX, and a button calling `ctx.send` or `ctx.act`. Explain own-key resolution, local override precedence, error fallbacks, and nullish media fallback.
- In the umbrella skill and README, add `CustomPart`, `toolCustomResult`, and renderer registry support to the existing entry-point descriptions. Add the demo walkthrough to the README: choose **Show me a job proposal**, select **Start job**, then switch conversations and reload the original session to see the completed card. Retain the documented count of 18 themes.
- Include this compact example across the UI docs, with imports from the public entry points:

```tsx
import type { CustomPart } from "@pelen/kit/chat";
import { ChatPanel, ChatSidebar, type ChatRendererMap, type PelenChat } from "@pelen/kit/ui";

const renderers: ChatRendererMap<CustomPart> = {
  "demo.job": (part, ctx) => (
    <button type="button" onClick={() => void ctx.act({ name: "open-job", data: part.id })}>
      Open job {part.id}
    </button>
  ),
};

export function Assistant({ chat, close }: { chat: PelenChat; close: () => void }) {
  return (
    <ChatSidebar open onClose={close} renderers={renderers}
      onAction={({ name }, { messageId }) => { console.info(name, messageId); }}>
      <ChatPanel chat={chat} />
    </ChatSidebar>
  );
}
```

Regenerate packaged skills after the Markdown edits:

```bash
npm run skills:write
npm run build
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run tests/chat/server/demo-custom-cards.test.ts tests/chat/server/custom-parts.test.ts tests/rpc/trpc-fullstack.test.ts tests/ui/chat-custom-renderers.test.tsx
npx vitest run tests/public-api.test.ts tests/ui/public-api.test.tsx tests/boundaries.test.ts
npm run typecheck
npm run lint
npm run test
npm run verify:package
npm run site:build
npx tsc --noEmit -p demo/tsconfig.json
npm --prefix demo run build
```

Use the deterministic test to verify ordered progress over the real Chat Engine, and the Solid test to verify in-place updates and callback behavior. At verification exit, release any processes or temporary resources started by this run under the repository’s Runtime & Process Cleanup contract.

- [ ] **Step 5: Commit**

```bash
git add demo/chat-card-prompts.ts demo/server/agent.ts demo/server/tools.ts demo/client/chat-renderers.tsx demo/client/pages/assistant.tsx demo/client/app.tsx tests/chat/server/demo-custom-cards.test.ts
git add -u -- demo/server
git add GLOSSARY.md skills/pelen-chat/SKILL.md skills/pelen-ui/SKILL.md skills/pelen/SKILL.md src/skills/data.ts README.md site/content/chat.md site/content/components.md
git commit -m "docs(demo): demonstrate interactive custom chat cards"
```

## Completion evidence

Record the eight task commits and the actual green command results. Confirm that SSE and tRPC carry the same validated event, the stored snapshot reloads in original display order, the final job update stays in its original slot, and a focused Solid input survives same-ID updates. Preserve ADR 0019 as the accepted design record.

This draft makes three repository-specific choices. It uses the existing `type` discriminator for internal Solid segments, relies on the memory store’s existing deep clone, and treats the deterministic demo as two fixed prompts exercised through the real Tool Loop. The existing RPC session output implementation and demo server bootstrap require the two scoped lookups stated in Tasks 5 and 8 because their source files were outside the permitted draft read set.
