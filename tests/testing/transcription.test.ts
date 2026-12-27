import { describe, expect, it } from "vitest";
import { PelenError } from "../../src/ai/errors.js";
import {
  PelenScriptError,
  createTestRouter,
  expectRoutes,
  fail,
  reply,
  scriptedProvider,
} from "../../src/testing/index.js";

const SAMPLE_AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);

describe("@pelen/kit/testing scripted transcription", () => {
  it("replays reply.transcript outcomes on scriptedProvider and traces them via expectRoutes", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [
          reply.transcript("Hello from scripted STT", {
            language: "en",
            durationSec: 1.8,
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          }),
        ]),
      ],
    });

    const result = await t.router.transcribe({
      audio: SAMPLE_AUDIO,
      mimeType: "audio/wav",
      language: "en-US",
      prompt: "greeting",
    });

    expect(result).toEqual({
      text: "Hello from scripted STT",
      route: { provider: "openai", model: "test-model" },
      language: "en",
      durationSec: 1.8,
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    });

    expectRoutes(result).toHaveSucceededOn("openai/test-model");
    expect(t.trace.last().method).toBe("transcribe");

    const call = t.provider("openai").calls[0];
    expect(call?.method).toBe("transcribe");
    expect(call?.outcome).toBe("reply.transcript");
    expect(call?.transcription?.mimeType).toBe("audio/wav");
    expect(call?.transcription?.language).toBe("en-US");
    expect(call?.transcription?.prompt).toBe("greeting");
    expect(t.usage.records).toHaveLength(1);
    t.verify();
  });

  it("supports fallback, cooldowns, and TestClock progression for transcribe()", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [fail.rateLimited({ retryAfterMs: 30_000 })]),
        scriptedProvider("gemini", [reply.transcript("fallback transcript", { language: "de" })]),
      ],
    });

    const first = await t.router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/webm" });
    expect(first.text).toBe("fallback transcript");
    expectRoutes(first)
      .toHaveFailedWith("openai", "rate_limited")
      .toHaveSucceededOn("gemini")
      .toHaveSetCooldown("openai", { reason: "rate_limited", forMs: 30_000 });

    t.provider("gemini").enqueue(reply.transcript("while openai cooled down"));
    const second = await t.router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/webm" });
    expectRoutes(second).toHaveSkipped("openai", "cooldown").toHaveSucceededOn("gemini");

    t.clock.advance(30_000);
    t.provider("openai").enqueue(reply.transcript("openai recovered"));
    const third = await t.router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/webm" });
    expectRoutes(third).toHaveSucceededOn("openai");
    t.verify();
  });

  it("supports a dedicated transcription queue separate from chat completions on one scriptedProvider", async () => {
    const provider = scriptedProvider("openai", [reply.text("chat reply")], {
      defaultModel: "gpt-6-luna",
      transcription: [reply.transcript("voice transcript")],
    });
    const t = createTestRouter({ providers: [provider] });

    const chat = await t.router.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(chat.text).toBe("chat reply");

    const stt = await t.router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(stt.text).toBe("voice transcript");
    expect(provider.remaining).toBe(0);
    t.verify();
  });

  it("allows simulating a custom provider without STT support via supportsTranscription: false", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("chat-only", [reply.text("ok")], { supportsTranscription: false }),
      ],
    });

    await expect(
      t.router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "chat-only" }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
    expect((await t.router.transcriptionSettings!.status()).providers).toEqual([]);
  });

  it("surfaces script violations on exhausted transcription queues in strict mode", async () => {
    const t = createTestRouter({
      providers: [scriptedProvider("openai", [])],
    });

    await expect(
      t.router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" }),
    ).rejects.toBeInstanceOf(PelenScriptError);
  });

  it("validates reply.transcript arguments", () => {
    expect(() => reply.transcript(123 as unknown as string)).toThrow(TypeError);
    expect(() => reply.transcript("hi", { durationSec: -1 })).toThrow(RangeError);
    expect(() => reply.transcript("hi", { durationSec: Number.NaN })).toThrow(RangeError);
    expect(new PelenError("unsupported_capability").code).toBe("unsupported_capability");
  });
});
