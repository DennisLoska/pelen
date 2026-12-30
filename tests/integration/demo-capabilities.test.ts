import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AiCapabilityModels, AiSettingsSnapshot } from "@pelen/kit/chat";
import { startDemoServer } from "../../scripts/lib/demo-server.mjs";

const demoRoot = fileURLToPath(new URL("../../demo", import.meta.url));

// Started as a process, like demo-health.test.ts: the root typecheck has no demo dependencies.
describe.skipIf(!existsSync(join(demoRoot, "node_modules/hono")))("demo capability settings", () => {
  it("shares saved ladders between HTTP and tRPC in Offline Mode", async () => {
    const repoRoot = mkdtempSync(join(tmpdir(), "pelen-demo-capabilities-"));
    const demo = await startDemoServer({ demoRoot, repoRoot, runId: "capabilities", ownerPid: process.pid });
    try {
      const url = `${demo.baseURL}/api/ai/settings`;
      const provider = "pelenloth-local";
      const before = (await (await fetch(url)).json()) as AiSettingsSnapshot;
      expect(before.capabilities?.embedding?.effective).toEqual({ provider, model: "pelenloth-embed-small" });
      expect(before.capabilities?.image?.effective).toEqual({ provider, model: "pelenloth-image-fast" });
      expect(before.voiceSettings?.ladderSettings?.saved).toBeNull();

      const listed = await fetch(`${url}/capabilities?capability=embedding&provider=${provider}`);
      expect(((await listed.json()) as AiCapabilityModels).models).toHaveLength(3);

      const routes = [{ provider, model: "pelenloth-image-detailed" }];
      const put = (body: unknown) =>
        fetch(`${url}/capabilities`, {
          method: "PUT",
          headers: { "content-type": "application/json", origin: demo.baseURL },
          body: JSON.stringify(body),
        });
      expect((await put({ capability: "image", expectedRevision: "0", routes })).status).toBe(200);
      const mixed = ["pelenloth-embed-small", "pelenloth-embed-large"].map((model) => ({ provider, model }));
      expect((await put({ capability: "embedding", expectedRevision: "0", routes: mixed })).status).toBe(400);

      const trpc = (await (await fetch(`${demo.baseURL}/api/trpc/aiSettings.get`)).json()) as {
        result: { data: AiSettingsSnapshot };
      };
      expect(trpc.result.data.capabilities?.image?.ladder?.saved).toEqual(routes);
      expect(trpc.result.data.capabilities?.embedding?.ladder?.saved).toBeNull();
    } finally {
      await demo.stop();
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});
