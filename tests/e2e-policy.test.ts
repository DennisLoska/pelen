import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SURFACES } from "../scripts/lib/verification-matrix.mjs";

const dir = resolve(fileURLToPath(new URL(".", import.meta.url)), "e2e");

describe("demo journeys", () => {
  it("has one journey per Demo Surface", () => {
    for (const { id } of SURFACES) expect(existsSync(resolve(dir, `${id}.e2e.ts`)), `${id}.e2e.ts`).toBe(true);
  });

  it("uses roles and labels, never test IDs or fixed waits", () => {
    for (const name of readdirSync(dir)) {
      expect(readFileSync(resolve(dir, name), "utf8"), name).not.toMatch(/getByTestId|data-testid|waitForTimeout|\.only\(/);
    }
  });

  it("captures without product copy, because the same spec also runs against the base", () => {
    expect(readFileSync(resolve(dir, "shots.capture.ts"), "utf8")).not.toMatch(/\bname:|getByText|getByLabel/);
  });

  it("links and scopes every accepted accessibility violation", async () => {
    const { AXE_ALLOWLIST } = await import("./e2e/axe-allowlist.js");
    for (const entry of AXE_ALLOWLIST) {
      expect(entry.issue).toMatch(/^https:\/\/github\.com\/DennisLoska\/pelen\/issues\/\d+$/);
      expect(entry.within.trim().length, `${entry.surface}:${entry.rule}`).toBeGreaterThan(0);
      if (entry.scheme !== undefined) {
        expect(["light", "dark"]).toContain(entry.scheme);
      }
    }
  });
});
