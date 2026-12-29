import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
interface Manifest { devDependencies: Record<string, string>; scripts: Record<string, string> }

describe("verification setup", () => {
  const pkg = JSON.parse(read("package.json")) as Manifest;

  it("pins the browser runner and axe exactly, and mirrors them in the demo lockfile", () => {
    const pins = { "@playwright/test": "1.66.1", "axe-core": "4.14.1" };
    expect(pkg.devDependencies).toMatchObject(pins);
    const lock = JSON.parse(read("demo/package-lock.json")) as { packages: Record<string, Manifest> };
    expect(lock.packages[".."]?.devDependencies).toMatchObject(pins);
  });

  it("typechecks integration tests and ignores Vitest state", () => {
    expect(pkg.scripts["typecheck:no-build"]).toContain("tsc --noEmit -p tests/integration/tsconfig.json");
    expect(read(".gitignore").split("\n")).toContain(".vitest/");
  });

  it("keeps integration tests out of the Bun and Deno project", () => {
    const config = read("vitest.config.ts");
    expect(config).toContain('name: "integration"');
    expect(config).toMatch(/name: "node",[\s\S]*?exclude: \[[^\]]*"tests\/integration\/\*\*"/);
  });
});
