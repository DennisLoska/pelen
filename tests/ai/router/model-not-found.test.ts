import { describe, expect, it } from "vitest";
import { PelenError } from "../../../src/ai/errors.js";
import { KNOWN_MODELS } from "../../../src/ai/models.js";
import { KNOWN_TRANSCRIPTION_MODELS } from "../../../src/ai/transcription-models.js";
import { createTestRouter, fail, reply, scriptedProvider } from "../../../src/testing/index.js";

const audio = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
const notFound = () => fail.error(new PelenError("invalid_request", { status: 404 }));

describe("a Model the Provider no longer serves (HTTP 404)", () => {
  it("moves transcription to the next ladder step", async () => {
    const t = createTestRouter({
      providers: [scriptedProvider("gemini", [notFound()]), scriptedProvider("openai", [reply.transcript("heard")])],
    });
    expect(await t.router.transcribe({ audio, mimeType: "audio/wav" })).toMatchObject({
      text: "heard", route: { provider: "openai" },
    });
    t.verify();
  });

  it("moves generation to the next ladder step, but another invalid request still fails", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("gemini", [notFound(), fail.error(new PelenError("invalid_request", { status: 400 }))]),
        scriptedProvider("openai", [reply.text("ok")]),
      ],
    });
    const messages = [{ role: "user" as const, content: "hi" }];
    expect(await t.router.complete({ messages })).toMatchObject({ text: "ok" });
    await expect(t.router.complete({ messages })).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    t.verify();
  });
});

describe("default speech-to-text models", () => {
  it("are all current", () => {
    for (const [provider, models] of Object.entries(KNOWN_TRANSCRIPTION_MODELS)) {
      const known: Readonly<Record<string, { lifecycle: string }>> = KNOWN_MODELS[provider as "openai" | "gemini"] as unknown as Record<string, { lifecycle: string }>;
      for (const model of models) expect(known[model.id]?.lifecycle ?? "current", model.id).toBe("current");
    }
  });
});
