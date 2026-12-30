import { describe, expect, it, vi } from "vitest";
import { aiSettingsCapabilitiesEndpoint, transcribeChatAudio, type AiVoiceOverride } from "../../src/chat/index.js";
import { memoryLadderStore } from "../../src/chat/server/index.js";
import { aiSettingsFeature, chatFeature, createPelenServer, type AiSettingsFeatureOptions, type ChatFeatureOptions } from "../../src/server/index.js";
import { brokenStore, capabilityRouter, hear, listen, sketch } from "../chat/server/capability-fixtures.js";

const PATH = aiSettingsCapabilitiesEndpoint("/api/ai/settings");
const AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

function setup(settings: AiSettingsFeatureOptions, voice: ChatFeatureOptions = { voice: true }) {
  const onError = vi.fn();
  const server = createPelenServer<undefined>({
    router: capabilityRouter(), onError, chat: chatFeature(voice), settings: aiSettingsFeature(settings),
  });
  const fetchApp = (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has("origin")) headers.set("origin", "https://app.example");
    return server.fetch(new Request(new URL(String(input), "https://app.example"), { ...init, headers }));
  };
  const put = (body: unknown, headers: Record<string, string> = {}) =>
    fetchApp(PATH, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const transcribe = () => transcribeChatAudio(AUDIO, { mimeType: "audio/wav", fetch: fetchApp });
  return { server, onError, fetchApp, put, transcribe };
}

describe("aiSettingsFeature({ capabilities })", () => {
  it("mounts the route only when a capability is named", async () => {
    const paths = (options: AiSettingsFeatureOptions) => setup(options).server.routes.map((route) => route.path);
    expect(paths({ capabilities: { image: true } })).toContain(PATH);
    expect(paths({})).not.toContain(PATH);
    expect(paths({ capabilities: {} })).not.toContain(PATH);
    expect(paths({ capabilities: { image: undefined } })).not.toContain(PATH);
  });

  it("serves the ladder behind the Origin Guard, the JSON gate and the body cap", async () => {
    const { put, fetchApp, onError } = setup({ capabilities: { image: true } });
    const write = { capability: "image", expectedRevision: "0", routes: [sketch] };
    expect((await put(write, { origin: "https://evil.example" })).status).toBe(403);
    expect((await put(write, { "content-type": "text/plain" })).status).toBe(415);
    expect((await put({ ...write, pad: "x".repeat(16_384) })).status).toBe(413);
    const saved = await put(write);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await saved.json()).toMatchObject({ capabilities: { image: { effective: sketch } } });
    expect(await (await fetchApp("/api/ai/settings")).json()).toMatchObject({
      capabilities: { image: { ladder: { revision: "1", saved: [sketch] } } },
    });
    const listed = await fetchApp(`${PATH}?capability=image&provider=beta`);
    expect(await listed.json()).toMatchObject({ capability: "image", models: [{ model: sketch.model }] });
    expect((await put({ capability: "embedding", expectedRevision: "0", routes: null })).status).toBe(404);
    expect(onError).not.toHaveBeenCalled();
  });

  it("answers the settings request and reports the error when one store fails", async () => {
    const broken = brokenStore();
    const { fetchApp, onError } = setup({ capabilities: { embedding: { store: broken.store }, image: true } });
    const response = await fetchApp("/api/ai/settings");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      capabilities: { embedding: { editable: false, routes: [] }, image: { editable: true } },
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(broken.error, expect.objectContaining({ feature: "settings" }));
  });

  it.each([
    ["an unknown capability", { chat: true }],
    ["false", { embedding: false }],
    ["an incomplete store", { embedding: { store: { read: () => null } } }],
    ["null", null],
    ["an array", []],
  ])("throws for %s", (_name, capabilities) => {
    expect(() => aiSettingsFeature({ capabilities } as unknown as AiSettingsFeatureOptions)).toThrow(TypeError);
  });

  it("throws at mount time when two ladders share a store", () => {
    const store = memoryLadderStore();
    expect(() => setup({ capabilities: { embedding: { store }, image: { store } } })).toThrow(TypeError);
    expect(() => setup({ ladder: { store }, capabilities: { image: { store } } })).toThrow(TypeError);
  });
});

describe("POST /chat/transcribe with a saved transcription ladder", () => {
  it("follows the voice override first, then the saved ladder, then the deployment ladder", async () => {
    let override: AiVoiceOverride | null = null;
    const { put, transcribe } = setup({
      voice: { getOverride: () => override, setOverride: (_ctx, next) => { override = next; } },
      capabilities: { transcription: true },
    });
    expect((await transcribe()).route).toEqual(hear);
    await put({ capability: "transcription", expectedRevision: "0", routes: [listen, hear] });
    expect((await transcribe()).route).toEqual(listen);
    override = hear;
    expect((await transcribe()).route).toEqual(hear);
    override = null;
    await put({ capability: "transcription", expectedRevision: "1", routes: null });
    expect((await transcribe()).route).toEqual(hear);
  });

  it("works without the voice setting and yields to an explicit voice.route", async () => {
    const write = { capability: "transcription", expectedRevision: "0", routes: [listen] };
    const plain = setup({ capabilities: { transcription: true } });
    await plain.put(write);
    expect((await plain.transcribe()).route).toEqual(listen);
    const explicit = setup({ capabilities: { transcription: true } }, { voice: { route: () => null } });
    await explicit.put(write);
    expect((await explicit.transcribe()).route).toEqual(hear);
  });

  it("fails instead of using another ladder when the store cannot be read", async () => {
    const { transcribe, onError } = setup({ capabilities: { transcription: { store: brokenStore().store } } });
    await expect(transcribe()).rejects.toMatchObject({ status: 500 });
    expect(onError).toHaveBeenCalledOnce();
  });
});
