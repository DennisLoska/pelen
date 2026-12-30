import { describe, expect, it } from "vitest";
import {
  aiSettingsCapabilitiesEndpoint,
  aiSettingsLadderEndpoints,
  aiSettingsModelsEndpoint,
  aiSettingsVoiceEndpoint,
  chatEndpoints,
  chatTranscribeEndpoint,
} from "../../src/chat/endpoints.js";
import { evalEndpoints } from "../../src/eval/endpoints.js";
import {
  aiSettingsFeature,
  chatFeature,
  createPelenServer,
  evalFeature,
  systemFeature,
} from "../../src/server/index.js";
import { systemEndpoints } from "../../src/system/endpoints.js";
import { fakeEvalEngine } from "./feature-helpers.js";
import { fakeSampler, offlineRouter } from "./helpers.js";

describe("server manifest vs client Endpoint Helpers", () => {
  it.each(["/api", "/", "/v1/pelen"])(
    "server manifest matches client Endpoint Helpers for basePath %j",
    (basePath) => {
      const pelen = createPelenServer({
        basePath,
        router: offlineRouter(),
        chat: chatFeature({ attachments: { principal: () => "user-1" }, voice: true }),
        settings: aiSettingsFeature({ ladder: true, voice: true, capabilities: { embedding: true } }),
        system: systemFeature({ sampler: fakeSampler() }),
        eval: evalFeature({ engine: fakeEvalEngine().engine }),
      });
      const c = chatEndpoints(basePath);
      const l = aiSettingsLadderEndpoints(c.aiSettings);
      const s = systemEndpoints(basePath);
      const e = evalEndpoints(basePath);
      // Every Endpoint Helper field must appear here (key sets asserted below), so a new helper
      // field without a server route, or a new server route without a helper, fails the gate.
      const fromHelpers: Record<string, readonly (readonly [feature: string, path: string])[]> = {
        "chat.chat": [["chat", c.chat]],
        "chat.sessions": [
          ["sessions", c.sessions],
          ["sessions", `${c.sessions}/:id`],
        ],
        "chat.aiSettings": [["settings", c.aiSettings]],
        "chat.aiSettingsModels": [["settings", aiSettingsModelsEndpoint(c.aiSettings)]],
        // Attachment routes are optional in the server; mount them with `chatFeature({ attachments })`.
        "chat.attachments": [
          ["chat", c.attachments],
          ["chat", `${c.attachments}/:id`],
        ],
        // Voice transcription route is optional in the server; mount it with `chatFeature({ voice })`.
        "chat.transcribe": [["chat", chatTranscribeEndpoint(basePath)]],
        // Ladder routes are optional in the server; mount them with `aiSettingsFeature({ ladder })`.
        "chat.aiSettingsLadder": [
          ["settings", l.ladder],
          ["settings", l.models],
        ],
        // Voice settings override route is optional in the server; mount it with `aiSettingsFeature({ voice })`.
        "chat.aiSettingsVoice": [["settings", aiSettingsVoiceEndpoint(c.aiSettings)]],
        // Capability Ladder route is optional in the server; mount it with `aiSettingsFeature({ capabilities })`.
        "chat.aiSettingsCapabilities": [["settings", aiSettingsCapabilitiesEndpoint(c.aiSettings)]],
        "system.snapshot": [["system", s.snapshot]],
        "system.stream": [["system", s.stream]],
        "eval.base": [["eval", `${e.base}/*`]],
      };
      expect(Object.keys(c).sort()).toEqual(["aiSettings", "attachments", "chat", "sessions"]);
      expect(Object.keys(l).sort()).toEqual(["ladder", "models"]);
      expect(Object.keys(s).sort()).toEqual(["snapshot", "stream"]);
      expect(Object.keys(e).sort()).toEqual(["base"]);
      expect(Object.keys(fromHelpers).sort()).toEqual(
        [
          ...Object.keys(c).map((k) => `chat.${k}`),
          "chat.transcribe",
          "chat.aiSettingsModels",
          "chat.aiSettingsLadder",
          "chat.aiSettingsVoice",
          "chat.aiSettingsCapabilities",
          ...Object.keys(s).map((k) => `system.${k}`),
          ...Object.keys(e).map((k) => `eval.${k}`),
        ].sort(),
      );

      const key = ([feature, path]: readonly [string, string]) => `${feature} ${path}`;
      const manifest = pelen.routes
        .filter((r) => r.feature !== "health" && r.feature !== "route")
        .map((r) => key([r.feature, r.path]))
        .sort();
      const expected = Object.values(fromHelpers).flat().map(key).sort();
      expect(manifest.length).toBeGreaterThan(0);
      expect(manifest).toEqual(expected);
    },
  );
});
