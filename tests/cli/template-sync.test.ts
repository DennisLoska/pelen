import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TEMPLATE_FILES } from "../../src/cli/template.js";

const root = resolve(import.meta.dirname, "../..");
const read = (p: string) => JSON.parse(readFileSync(resolve(root, p), "utf8"));

describe("Starter App template", () => {
  it("build-template --check passes", () => {
    expect(() => execFileSync(process.execPath, ["scripts/build-template.mjs", "--check"], { cwd: root, stdio: "pipe" })).not.toThrow();
  });

  it("copies dependency ranges from the root (and demo for Hono) package.json", () => {
    const tpl = read("templates/app/package.json");
    const rootPkg = read("package.json");
    const demo = read("demo/package.json");
    for (const [name, range] of Object.entries({ ...tpl.dependencies, ...tpl.devDependencies })) {
      if (name === "@pelen/kit" || name === "@hono/node-server") continue;
      const expected = rootPkg.devDependencies[name] ?? rootPkg.dependencies[name] ?? demo.dependencies[name] ?? demo.devDependencies[name];
      expect(range, name).toBe(expected);
    }
    expect(tpl.dependencies["@pelen/kit"]).toBe("__KIT_SPEC__");
    expect(tpl.scripts).toBe("__RUNTIME_SCRIPTS__");
  });

  it("embeds the exact template file tree", () => {
    expect(TEMPLATE_FILES.map((f) => f.path)).toEqual([
      ".env.example", "README.md", "_gitignore", "index.html", "package.json",
      "server/app.ts", "server/dev.ts", "server/main.ts", "server/router.ts",
      "src/app.tsx", "src/main.tsx", "src/styles.css", "tests/smoke.ts", "tsconfig.json", "vite.config.ts",
    ]);
    for (const f of TEMPLATE_FILES) expect(f.content).toBe(readFileSync(resolve(root, "templates/app", f.path), "utf8"));
  });

  it("never embeds secrets or VITE_ keys", () => {
    for (const f of TEMPLATE_FILES) {
      expect(f.content, f.path).not.toMatch(/sk-[A-Za-z0-9-]{8,}/);
      expect(f.content, f.path).not.toMatch(/VITE_[A-Z_]*KEY/);
      expect(f.content, f.path).not.toMatch(/\bdefine\s*:/);
    }
  });
});
