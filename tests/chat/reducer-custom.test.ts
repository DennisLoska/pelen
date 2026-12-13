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

it("canonicalizes hydrated custom parts and drops invalid ones", () => {
  const data = { pct: 25, nested: { steps: [1, 2] } };
  const validPart: CustomPart = { type: "custom", id: "job", kind: "demo.job", data };
  const invalidPart: CustomPart = { type: "custom", id: "bad", kind: "demo", data: null };
  const messages = [
    {
      id: "m",
      role: "assistant" as const,
      parts: [{ type: "text" as const, text: "Loaded" }, validPart, invalidPart],
      status: "done" as const,
      createdAt: 0,
    },
  ];

  const loaded = reduceChat(initialChatState(), { type: "load", sessionId: "s", messages });

  data.pct = 99;
  data.nested.steps.push(3);

  const parts = loaded.messages[0]!.parts;
  expect(parts.map((part) => part.type)).toEqual(["text", "custom"]);
  const hydrated = parts[1] as CustomPart;
  expect(hydrated).toEqual({
    type: "custom",
    id: "job",
    kind: "demo.job",
    data: { pct: 25, nested: { steps: [1, 2] } },
  });
  expect(hydrated.data).not.toBe(data);
});

it("deduplicates and caps hydrated custom parts on load and initialChatState", () => {
  const parts: CustomPart[] = [
    { type: "custom", id: "job-0", kind: "demo.job", data: { pct: 10 } },
    { type: "custom", id: "job-0", kind: "demo.other", data: { pct: 99 } },
    { type: "custom", id: "job-0", kind: "demo.job", data: { pct: 50 } },
  ];
  for (let index = 1; index < 70; index += 1) {
    parts.push({ type: "custom", id: `job-${index}`, kind: "demo.job", data: { pct: index } });
  }
  const message = {
    id: "m",
    role: "assistant" as const,
    parts,
    status: "done" as const,
    createdAt: 0,
  };

  const loaded = reduceChat(initialChatState(), { type: "load", messages: [message] });
  expect(loaded.messages[0]!.parts).toHaveLength(64);
  expect(loaded.messages[0]!.parts[0]).toEqual({
    type: "custom",
    id: "job-0",
    kind: "demo.job",
    data: { pct: 50 },
  });
  expect((loaded.messages[0]!.parts[63] as CustomPart).id).toBe("job-63");

  const init = initialChatState({ messages: [message] });
  expect(init.messages[0]!.parts).toEqual(loaded.messages[0]!.parts);
});

it("preserves statusLabel and ignores custom events after abort or error", () => {
  let state = reduceChat(initialChatState(), { type: "session", sessionId: "s", messageId: "a" });
  state = reduceChat(state, { type: "status", phase: "running", label: "Working" });
  state = reduceChat(state, card("job", 40));
  expect(state.statusLabel).toBe("Working");
  expect(state.activityLabel).toBe("Working");

  const aborted = reduceChat(state, { type: "aborted" });
  expect(reduceChat(aborted, card("job", 60))).toBe(aborted);

  const errored = reduceChat(state, {
    type: "error",
    code: "internal",
    message: "boom",
    retryable: false,
  });
  expect(reduceChat(errored, card("job", 60))).toBe(errored);
});
