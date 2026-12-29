import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../demo/server/app.ts";
import { assertHealth, databaseId } from "../../scripts/lib/demo-server.mjs";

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

describe("demo /api/health", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pelen-demo-health-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    ["absolute", (path: string) => path],
    ["relative", (path: string) => relative(process.cwd(), path)],
  ])("identifies the database given by an %s path without exposing it", async (_name, spell) => {
    const file = join(dir, "private-name.db");
    const { app, close } = await createApp({
      PELENLOTH_DB_PATH: spell(file),
      PELENLOTH_ATTACHMENTS_DIR: join(dir, "attachments"),
      OPENCODE_AUTH_FILE: join(dir, "none.json"),
      DEMO_TAILSCALE: "off",
    });
    try {
      const response = await app.request("http://127.0.0.1/api/health", { headers: { host: "127.0.0.1" } });
      expect(response.status).toBe(200);
      const text = await response.text();
      const body = JSON.parse(text) as Record<string, unknown>;
      expect(body.dbId).toMatch(/^[0-9a-f]{12}$/);
      expect(body).not.toHaveProperty("dbPath");
      expect(text).not.toContain("private-name");
      expect(() => assertHealth(body, { dbPath: file })).not.toThrow();
      expect(() => assertHealth(body, { dbPath: join(dir, "other.db") })).toThrow(/isolated database/);
    } finally {
      close();
    }
  });
});
