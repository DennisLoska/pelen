import { describe, expect, it } from "vitest";
import type { AiProviderModels, AiSettingsSnapshot } from "../../src/chat/index.js";
import { requiresReindex, sharesEveryStep, toSteps, withFirstStep } from "../../src/ui/ai/ladder-steps.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "../../src/ui/ai/validate-snapshot.js";
import {
  chatState,
  defaultsSnapshot,
  embeddingState as embedding,
  savedSnapshot,
  withCapability,
} from "./fixtures/ai-settings.js";
import { capabilityServer, SETTINGS } from "./helpers/capability-server.js";

const withEmbedding = withCapability(defaultsSnapshot, "embedding", {});
const discovered: AiProviderModels = {
  capability: "chat",
  provider: "openai",
  models: [{ provider: "openai", model: "gpt-new", label: "GPT New", capabilities: ["tools"], source: "live" }],
  issues: [],
  checkedAt: "2026-12-13T10:00:00.000Z",
};

describe("isAiSettingsSnapshot", () => {
  const chat = (patch: object) => withCapability(defaultsSnapshot, "chat", patch);
  const provider = (patch: object) => ({ ...defaultsSnapshot, providers: [{ id: "openai", state: "cooldown", ...patch }] });
  const model = (patch: object) => chat({ catalog: [{ provider: "openai", model: "gpt-x", capabilities: [], ...patch }] });
  const ladder = (patch: object) => chat({ ladder: { ...chatState.ladder, ...patch } });
  const route = { provider: "openai", model: "gpt-x" };

  it.each([
    ["defaults", defaultsSnapshot],
    ["a saved ladder", savedSnapshot],
    ["no capability", { ...defaultsSnapshot, capabilities: {} }],
    ["a repeated provider", ladder({ saved: [route, { provider: "openai", model: "gpt-mini" }] })],
    ["an unusable saved ladder", ladder({ saved: [{ provider: "legacy", model: "old" }], invalid: true })],
    ["a leap day with an offset", { ...provider({ cooldownUntil: "2026-12-06T21:00:00-05:00" }), updatedAt: "2024-02-29T23:59:59.123456+02:30" }],
    ["a year below 100", { ...provider({ cooldownUntil: "0000-02-29T00:00:00.000Z" }), updatedAt: "0099-01-01T00:00:00.000Z" }],
  ])("accepts %s", (_name, value) => {
    expect(isAiSettingsSnapshot(value)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["no capabilities", { ...defaultsSnapshot, capabilities: undefined }],
    ["a state of another capability", chat({ capability: "image" })],
    ...[null, [], { state: "unknown" }, { state: "cooldown", cooldownUntil: "2026-02-30T00:00:00Z" }, Object.assign(new Date(), { state: "ready" })]
      .map((status, index): [string, unknown] => [`effective status ${index}`, chat({ effectiveStatus: status })]),
    ["an empty effective provider", chat({ effective: { provider: "", model: "claude-x" } })],
    ...[null, { ...route, state: "disabled" }, { ...route, state: "cooldown", cooldownUntil: "soon" }, route]
      .map((step, index): [string, unknown] => [`step ${index}`, chat({ routes: [step] })]),
    ["a null provider", { ...defaultsSnapshot, providers: [null] }],
    ...[{ state: "broken" }, { label: 123 }, { cooldownUntil: "not-a-date" }, { cooldownUntil: "2026-02-31T00:00:00.000Z" }]
      .map((patch): [string, unknown] => [`provider ${JSON.stringify(patch)}`, provider(patch)]),
    ["a null model", chat({ catalog: [null] })],
    ...[{ model: 123 }, { model: " " }, { label: 99 }, { capabilities: "vision" }, { capabilities: ["vision", "audio"] }]
      .map((patch): [string, unknown] => [`model ${JSON.stringify(patch)}`, model(patch)]),
    ...[
      { revision: undefined }, { revision: "" }, { revision: 42 }, { invalid: "no" },
      { deployment: null }, { deployment: [null] }, { deployment: [{ provider: "openai" }] }, { deployment: [route, route] },
      { saved: {} }, { saved: [] }, { saved: [route, route] },
    ].map((patch): [string, unknown] => [`ladder ${JSON.stringify(patch)}`, ladder(patch)]),
    ...[
      undefined, { editable: "yes", disabled: [], inUse: [] },
      { editable: true, disabled: [{ provider: "openai" }], inUse: [] }, { editable: true, disabled: [], inUse: [route] },
    ].map((models, index): [string, unknown] => [`model settings ${index}`, { ...defaultsSnapshot, models }]),
    ...["1", "not-a-date", "2026-02-29T00:00:00.000Z", "0099-02-29T00:00:00.000Z", "2026-12-06T25:00:00.000Z", "2026-12-06T21:00:00+25:00"]
      .map((updatedAt): [string, unknown] => [`timestamp ${updatedAt}`, { ...defaultsSnapshot, updatedAt }]),
  ])("rejects %s", (_name, value) => {
    expect(isAiSettingsSnapshot(value)).toBe(false);
  });
});

describe("isAiProviderModels", () => {
  it("checks capability, provider, models, issues and timestamp", () => {
    expect(isAiProviderModels(discovered, "chat", "openai")).toBe(true);
    expect(isAiProviderModels({ ...discovered, checkedAt: null, issues: ["timeout"] }, "chat", "openai")).toBe(true);
    expect(isAiProviderModels(discovered, "chat", "anthropic")).toBe(false);
    expect(isAiProviderModels(discovered, "image", "openai")).toBe(false);
    for (const patch of [
      { checkedAt: "not-a-date" }, { checkedAt: undefined }, { models: [null] }, { issues: ["invalid"] }, { issues: "timeout" },
      { models: [{ ...discovered.models[0], source: "cache" }] }, { models: [{ ...discovered.models[0], source: undefined }] },
    ]) {
      expect(isAiProviderModels({ ...discovered, ...patch }, "chat", "openai")).toBe(false);
    }
  });
});

describe("isAiSettingsSnapshot capabilities", () => {
  const withState = (patch: object) => withCapability(withEmbedding, "embedding", patch);

  it("accepts real snapshots, unknown capabilities and unusable saved ladders", async () => {
    const server = capabilityServer();
    const snapshot = await (await server.fetch(SETTINGS)).json() as AiSettingsSnapshot;
    expect(snapshot.capabilities.transcription?.ladder).toBeDefined();
    expect(isAiSettingsSnapshot(snapshot)).toBe(true);
    expect(isAiSettingsSnapshot({ ...withEmbedding, capabilities: { video: 1 } })).toBe(true);
    for (const patch of [{ dimensions: -5 }, { dimensions: 0 }, { dimensions: 1.5 }, { space: "" }]) {
      expect(isAiSettingsSnapshot(withState({ catalog: [{ ...embedding.catalog[0]!, ...patch }] }))).toBe(false);
    }
    expect(isAiSettingsSnapshot(withState({ ladder: { ...embedding.ladder, saved: [], invalid: true } }))).toBe(true);
  });

  it.each([
    ["an array", { ...withEmbedding, capabilities: [] }],
    ["a broken provider", withState({ providers: [{ id: "x", state: "maybe" }] })],
    ["a broken model", withState({ catalog: [{ provider: "x", model: "y", capabilities: [], loaded: "no" }] })],
    ["a broken route", withState({ routes: [{ provider: "x", model: "y" }] })],
    ["an empty valid ladder", withState({ ladder: { ...embedding.ladder, saved: [] } })],
    ["a widened capability tag", withState({ catalog: [{ provider: "x", model: "y", capabilities: ["embedding"] }] })],
  ])("rejects %s", (_name, value) => {
    expect(isAiSettingsSnapshot(value)).toBe(false);
  });
});

describe("ladder steps", () => {
  const a = { provider: "p", model: "a" };
  const b = { provider: "q", model: "b" };
  const c = { provider: "q", model: "c" };
  const models = [
    { ...a, capabilities: [], space: "s", dimensions: 8 },
    { ...b, capabilities: [], space: "s", dimensions: 8 },
    { ...c, capabilities: [], space: "s", dimensions: 16 },
  ];

  it("replaces the first step or moves a known step to the front", () => {
    expect(withFirstStep([a, b], c)).toEqual([c, b]);
    expect(withFirstStep([a, b], b)).toEqual([b, a]);
    expect(withFirstStep([], a)).toEqual([a]);
    // Gemini treats both IDs as one model, and the server rejects duplicate steps.
    expect(withFirstStep([a, { provider: "gemini", model: "models/embed" }], { provider: "gemini", model: "embed" }))
      .toEqual([{ provider: "gemini", model: "embed" }, a]);
  });

  it("compares a pick with every active step", () => {
    const row = (model: string, dimensions?: number) => ({
      provider: "p", model, space: "one", capabilities: [], ...(dimensions ? { dimensions } : {}),
    });
    const catalog = [row("a"), row("b", 8), row("c", 16)];
    const step = (model: string) => ({ provider: "p", model });
    expect(requiresReindex(catalog, [step("a"), step("b")], [step("c")])).toBe(true);
    expect(requiresReindex(catalog, [step("a"), step("b")], [step("b"), step("a")])).toBe(false);
    // The first new step may be the one without dimensions.
    expect(requiresReindex(catalog, [step("b")], [step("a"), step("c")])).toBe(true);
    // The server rejects this one, so there is nothing to confirm.
    expect(requiresReindex(catalog, [step("z")], [step("a"), step("b"), step("c")])).toBe(false);
    expect(requiresReindex(catalog, [step("models/b")], [step("b")])).toBe(false);
    expect(sharesEveryStep(catalog, [step("a"), step("b")], step("c"))).toBe(false);
    expect(sharesEveryStep(catalog, [step("a"), step("b")], step("b"))).toBe(true);
  });

  it("requires a new index for another space or vector length", () => {
    expect(requiresReindex(models, [a], [b, a])).toBe(false);
    expect(requiresReindex(models, [a], [c])).toBe(true);
    expect(requiresReindex(models, [a], [{ provider: "q", model: "unlisted" }])).toBe(true);
    expect(requiresReindex(models, [], [c])).toBe(false);
    // The server rejects a mixed ladder, so there is nothing to confirm.
    expect(requiresReindex(models, [a], [c, b])).toBe(false);
  });

  it("keeps the IDs of steps that stay, move or change their model", () => {
    let next = 0;
    const ids = (routes: typeof a[], previous: ReturnType<typeof toSteps> = []) =>
      toSteps(routes, previous, () => `new-${++next}`);
    const before = ids([a, b]);
    expect(before.map(({ id }) => id)).toEqual(["new-1", "new-2"]);
    expect(ids([b, a], before).map(({ id }) => id)).toEqual(["new-2", "new-1"]);
    // `c` takes the row of its provider, and an unknown provider gets a new one.
    expect(ids([a, c, { provider: "r", model: "d" }], before).map(({ id }) => id)).toEqual(["new-1", "new-2", "new-3"]);
  });
});
