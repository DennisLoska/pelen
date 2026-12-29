import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertHealth, databaseId, startDemoServer } from "../../scripts/lib/demo-server.mjs";

const offline = { status: "ok", mode: "offline", activeProviders: ["pelenloth-local"] };
const dbPath = "/t/pelenloth.db";

describe("assertHealth database check", () => {
  it("accepts the ID of the isolated database", () => {
    expect(() => assertHealth({ ...offline, dbId: databaseId(dbPath) }, { dbPath })).not.toThrow();
  });

  it("accepts the path from a base commit that has no ID yet", () => {
    expect(() => assertHealth({ ...offline, dbPath }, { dbPath })).not.toThrow();
  });

  it.each([
    ["another ID", { dbId: databaseId("/home/real/db") }],
    ["another path", { dbPath: "/home/real/db" }],
    ["another ID next to the right path", { dbId: databaseId("/home/real/db"), dbPath }],
    ["an empty ID next to the right path", { dbId: null, dbPath }],
    ["neither field", {}],
  ])("rejects %s", (_name, fields) => {
    expect(() => assertHealth({ ...offline, ...fields }, { dbPath })).toThrow(/isolated database/);
  });
});

// Started as a process: importing the app would need the demo dependencies for the root typecheck, too.
const demoRoot = fileURLToPath(new URL("../../demo", import.meta.url));
describe.skipIf(!existsSync(join(demoRoot, "node_modules/hono")))("demo /api/health", () => {
  let repoRoot: string;
  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), "pelen-demo-health-"));
  });
  afterEach(() => rmSync(repoRoot, { recursive: true, force: true }));

  it("identifies the database without exposing its path", async () => {
    const demo = await startDemoServer({ demoRoot, repoRoot, runId: "health", ownerPid: process.pid });
    try {
      const text = await (await fetch(`${demo.baseURL}/api/health`)).text();
      const body = JSON.parse(text) as Record<string, unknown>;
      expect(body.dbId).toMatch(/^[0-9a-f]{12}$/);
      expect(body).not.toHaveProperty("dbPath");
      expect(text).not.toContain(demo.tempDir);
      expect(text).not.toContain("pelenloth.db");
      expect(() => assertHealth(body, { dbPath: demo.dbPath })).not.toThrow();
      expect(() => assertHealth(body, { dbPath: `${demo.dbPath}.other` })).toThrow(/isolated database/);
    } finally {
      await demo.stop();
    }
  });
});
