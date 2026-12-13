import { expect, expectTypeOf, it, vi } from "vitest";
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

it("allows >64 total displayParts when custom parts stay within the cap and validates all UiMessagePart variants", () => {
  expectTypeOf<z.output<typeof StoredChatMessageSchema>["displayParts"]>().toEqualTypeOf<
    UiMessagePart[] | undefined
  >();

  const parts: UiMessagePart[] = [
    { type: "text", text: "Intro" },
    { type: "reasoning", text: "Checking" },
    {
      type: "tool",
      id: "tool-1",
      name: "lookup",
      args: { query: "status" },
      activityLabel: "Looking up status",
      status: "done",
      summary: "Found",
      result: { ok: true },
    },
    { type: "media", kind: "image", url: "https://example.com/plot.png", alt: "Plot" },
    ...Array.from({ length: 64 }, (_, index) => ({
      type: "custom" as const,
      id: `job-${index}`,
      kind: "demo.job",
      data: { pct: index },
    })),
  ];

  for (const item of parts) {
    expect(UiMessagePartSchema.safeParse(item).success).toBe(true);
  }

  const parsedMessage = StoredChatMessageSchema.parse({ ...legacy, displayParts: parts });
  expect(parsedMessage.displayParts).toHaveLength(68);
  expect(parsedMessage.displayParts).toEqual(parts);

  // Duplicate custom part IDs are rejected even when kinds differ.
  expect(
    StoredChatMessageSchema.safeParse({
      ...legacy,
      displayParts: [part, { ...part, kind: "demo.other" }],
    }).success,
  ).toBe(false);

  // ChatEventSchema and StoredChatMessageSchema clone custom part data rather than aliasing caller objects.
  const parsedEvent = ChatEventSchema.parse(event);
  expect(parsedEvent.type === "custom" ? parsedEvent.part.data : null).not.toBe(data);
  const parsedRow = StoredChatMessageSchema.parse({ ...legacy, displayParts: [part] });
  const storedCustom = parsedRow.displayParts?.[0];
  expect(storedCustom?.type === "custom" ? storedCustom.data : null).not.toBe(data);
});

it("rejects custom part and event objects with getters without invoking them", () => {
  const idGetter = vi.fn(() => {
    throw new Error("boom id");
  });
  const partWithIdGetter = { type: "custom", kind: "demo.job", data: { pct: 25 } };
  Object.defineProperty(partWithIdGetter, "id", { enumerable: true, get: idGetter });

  expect(UiMessagePartSchema.safeParse(partWithIdGetter).success).toBe(false);
  expect(
    StoredChatMessageSchema.safeParse({ ...legacy, displayParts: [partWithIdGetter] }).success,
  ).toBe(false);
  expect(ChatEventSchema.safeParse({ type: "custom", part: partWithIdGetter }).success).toBe(false);
  expect(idGetter).toHaveBeenCalledTimes(0);

  const dataGetter = vi.fn(() => {
    throw new Error("boom data");
  });
  const partWithDataGetter = { type: "custom", id: "job", kind: "demo.job" };
  Object.defineProperty(partWithDataGetter, "data", { enumerable: true, get: dataGetter });

  expect(UiMessagePartSchema.safeParse(partWithDataGetter).success).toBe(false);
  expect(
    StoredChatMessageSchema.safeParse({ ...legacy, displayParts: [partWithDataGetter] }).success,
  ).toBe(false);
  expect(ChatEventSchema.safeParse({ type: "custom", part: partWithDataGetter }).success).toBe(
    false,
  );
  expect(dataGetter).toHaveBeenCalledTimes(0);

  const partGetter = vi.fn(() => {
    throw new Error("boom part");
  });
  const eventWithPartGetter = { type: "custom" };
  Object.defineProperty(eventWithPartGetter, "part", { enumerable: true, get: partGetter });

  expect(ChatEventSchema.safeParse(eventWithPartGetter).success).toBe(false);
  expect(partGetter).toHaveBeenCalledTimes(0);

  const typeGetter = vi.fn(() => "custom");
  const partWithTypeGetter = { id: "job", kind: "demo.job", data: { pct: 25 } };
  Object.defineProperty(partWithTypeGetter, "type", { enumerable: true, get: typeGetter });

  expect(UiMessagePartSchema.safeParse(partWithTypeGetter).success).toBe(false);
  expect(ChatEventSchema.safeParse(partWithTypeGetter).success).toBe(false);
  expect(typeGetter).toHaveBeenCalledTimes(0);
});

it("rejects revoked proxies from safeParse without throwing", () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();

  expect(CustomPartSchema.safeParse(proxy).success).toBe(false);
  expect(UiMessagePartSchema.safeParse(proxy).success).toBe(false);
  expect(ChatEventSchema.safeParse(proxy).success).toBe(false);
  expect(ChatEventSchema.safeParse({ type: "custom", part: proxy }).success).toBe(false);
  expect(StoredChatMessageSchema.safeParse({ ...legacy, displayParts: [proxy] }).success).toBe(
    false,
  );
});
