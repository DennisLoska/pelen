import { describe, expect, it } from "vitest";
import type { Router } from "../../src/ai/types.js";
import {
  PelenScriptError,
  attemptRecorder,
  createTestRouter,
  expectRoutes,
  fail,
  reply,
  scriptedProvider,
  traceRouter,
} from "../../src/testing/index.js";

const embedding = { routes: [{ provider: "openai", model: "embedder" }] };

describe("@pelen/kit/testing scripted embeddings", () => {
  it("replays vectors, records the call and traces it", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [reply.text("chat")], {
          embedding: [reply.embedding([[1, 0], [0, 1]], { usage: { inputTokens: 4 } }), reply.embedding([0.5])],
        }),
      ],
      embedding,
    });

    const result = await t.router.embed({ input: ["a", "b"], dimensions: 2 });
    expect(result).toMatchObject({ embeddings: [[1, 0], [0, 1]], usage: { inputTokens: 4, outputTokens: 0 } });
    expectRoutes(result).toHaveSucceededOn("openai/embedder");
    expect(t.trace.last().method).toBe("embed");
    expect(t.provider("openai").calls[0]).toMatchObject({
      method: "embed",
      outcome: "reply.embedding",
      embedding: { input: ["a", "b"], dimensions: 2 },
      settled: true,
    });
    expect((await t.router.embed({ input: ["a", "b", "c"] })).embeddings).toEqual([[0.5], [0.5], [0.5]]);
    expect(t.usage.records).toHaveLength(2);
    expect((await t.router.complete({ messages: [{ role: "user", content: "hi" }] })).text).toBe("chat");
    expect(t.router.capabilitySettings).toBeDefined();
    t.verify();
  });

  it("raises invalid_output when the script returns the wrong number of vectors", async () => {
    const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.embedding([[1], [2]])])], embedding });
    await expect(t.router.embed({ input: "one" })).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("reports outcomes that do not fit the call as script violations", async () => {
    const t = createTestRouter({
      providers: [scriptedProvider("openai", [reply.text("nope"), reply.embedding([1])])],
      embedding,
    });
    await expect(t.router.embed({ input: "x" })).rejects.toBeInstanceOf(PelenScriptError);
    await expect(t.router.complete({ messages: [{ role: "user", content: "hi" }] })).rejects.toBeInstanceOf(PelenScriptError);
  });

  it("can hide embed() and count unconsumed embedding outcomes", () => {
    expect(() => createTestRouter({ providers: [scriptedProvider("openai", [], { supportsEmbedding: false })], embedding }))
      .toThrow(expect.objectContaining({ code: "configuration" }));
    const provider = scriptedProvider("openai", [], { embedding: [fail.auth()] });
    expect(provider.remaining).toBe(1);
    expect(() => provider.assertConsumed()).toThrow(/fail\.auth/);
  });

  it("passes a Router without embed() through traceRouter unchanged", () => {
    const { router } = createTestRouter({ providers: [scriptedProvider("openai")] });
    const plain: Router = {
      complete: (request) => router.complete(request),
      stream: (request) => router.stream(request),
      completeObject: (request) => router.completeObject(request),
      transcribe: (request) => router.transcribe(request),
      listModels: (options) => router.listModels(options),
      status: (options) => router.status(options),
    };
    const traced = traceRouter(plain, attemptRecorder());
    expect(traced).not.toHaveProperty("embed");
    expect(traced).not.toHaveProperty("capabilitySettings");
    expect(traceRouter(router, attemptRecorder()).embed).toBeTypeOf("function");
  });

  it("validates reply.embedding arguments", () => {
    for (const bad of [[], [[]], "x", [["a"]], [1, [2]]]) {
      expect(() => reply.embedding(bad as never)).toThrow(TypeError);
    }
  });
});
