import { describe, expect, it } from "vitest";
import { chatEndpoints } from "../../src/chat/endpoints.js";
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
        chat: chatFeature(),
        settings: aiSettingsFeature(),
        system: systemFeature({ sampler: fakeSampler() }),
        eval: evalFeature({ engine: fakeEvalEngine().engine }),
      });
      const path = (feature: string, i = 0) => pelen.routes.filter((r) => r.feature === feature)[i]!.path;
      const c = chatEndpoints(basePath);
      const s = systemEndpoints(basePath);
      const e = evalEndpoints(basePath);
      expect(path("chat")).toBe(c.chat);
      expect(path("sessions")).toBe(c.sessions);
      expect(path("sessions", 1)).toBe(`${c.sessions}/:id`);
      expect(path("settings")).toBe(c.aiSettings);
      expect(path("system")).toBe(s.snapshot);
      expect(path("system", 1)).toBe(s.stream);
      expect(path("eval")).toBe(`${e.base}/*`);
    },
  );
});
