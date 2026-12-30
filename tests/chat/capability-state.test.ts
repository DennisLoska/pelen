import { expect, it } from "vitest";
import { capabilityState, type AiCapabilityState, type AiSettingsSnapshot } from "../../src/chat/index.js";

const a = { provider: "a", model: "a1" };
const b = { provider: "b", model: "b1" };
const ladder = { revision: "1", deployment: [a], saved: [b, a], invalid: false };
const until = "2026-12-30T00:00:00.000Z";

const snapshot: AiSettingsSnapshot = {
  source: "override",
  effective: a,
  effectiveStatus: { state: "ready" },
  override: a,
  ladder: ["a"],
  ladderRoutes: [{ ...a, state: "ready" }],
  providers: [{ id: "a", state: "ready" }],
  catalog: [{ ...a, capabilities: ["tools"] }],
  quickPicks: [],
  ladderSettings: ladder,
  updatedAt: until,
};

it("projects chat from the snapshot itself", () => {
  expect(capabilityState(snapshot, "chat")).toEqual({
    editable: true,
    effective: a,
    effectiveStatus: { state: "ready" },
    override: a,
    providers: snapshot.providers,
    catalog: snapshot.catalog,
    routes: snapshot.ladderRoutes,
    ladder,
  });
});

it("returns nothing for capabilities the server does not expose", () => {
  for (const capability of ["embedding", "image", "transcription"] as const) {
    expect(capabilityState(snapshot, capability)).toBeUndefined();
  }
});

it("returns embedding and image state as sent", () => {
  const state: AiCapabilityState = {
    editable: false, effective: null, override: null, providers: [], catalog: [], routes: [],
  };
  const withState = { ...snapshot, capabilities: { embedding: state } };
  expect(capabilityState(withState, "embedding")).toBe(state);
  expect(capabilityState(withState, "image")).toBeUndefined();
});

it("projects transcription with a state per step", () => {
  const voice: AiSettingsSnapshot = {
    ...snapshot,
    voiceSettings: {
      source: "defaults",
      editable: false,
      effective: b,
      effectiveStatus: { state: "ready" },
      override: null,
      providers: [
        { id: "a", kind: "openai", configured: true, state: "cooldown", cooldownUntil: until, defaultModel: "a1" },
        // The provider's default model cools down while the effective step has its own quota.
        { id: "b", kind: "custom", configured: true, state: "cooldown", cooldownUntil: until, defaultModel: "b0" },
      ],
      catalog: [{ ...a, label: "A", default: true }],
      routes: [b, a, { provider: "gone", model: "x" }],
      ladderSettings: ladder,
    },
  };
  expect(capabilityState(voice, "transcription")).toEqual({
    editable: false,
    effective: b,
    effectiveStatus: { state: "ready" },
    override: null,
    providers: [
      { id: "a", kind: "openai", state: "cooldown", cooldownUntil: until, defaultModel: "a1" },
      { id: "b", kind: "custom", state: "cooldown", cooldownUntil: until, defaultModel: "b0" },
    ],
    catalog: [{ ...a, label: "A", default: true, capabilities: [] }],
    routes: [
      { ...b, state: "ready" },
      { ...a, state: "cooldown", cooldownUntil: until },
      { provider: "gone", model: "x", state: "unconfigured" },
    ],
    ladder,
  });
});

it("prefers the server's state per transcription step and hides Disabled Models that are not in use", () => {
  const spare = { provider: "a", model: "a2" };
  const state = capabilityState({
    ...snapshot,
    modelSettings: { editable: true, disabled: [a, b, spare], inUse: [] },
    voiceSettings: {
      source: "override",
      editable: true,
      effective: a,
      override: a,
      providers: [],
      catalog: [a, b, spare].map((entry) => ({ ...entry, label: entry.model })),
      routes: [b],
      ladderRoutes: [{ ...b, state: "cooldown", cooldownUntil: until }],
    },
  }, "transcription")!;
  expect(state.routes).toEqual([{ ...b, state: "cooldown", cooldownUntil: until }]);
  expect(state.catalog.map((entry) => entry.model)).toEqual([a.model, b.model]);
});
