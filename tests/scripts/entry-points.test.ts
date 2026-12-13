import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ENTRY_POINTS,
  distEntryFile,
  entryPointForSourcePath,
  hostImportGuard,
  publicSpecifier,
} from "../../scripts/lib/entry-points.mjs";

const root = resolve(import.meta.dirname, "../..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  exports: Record<string, string | { types?: string; import?: string }>;
};
const codeExportKeys = Object.keys(pkg.exports).filter(
  (key) => key !== "./package.json" && !key.endsWith(".css"),
);

describe("Entry Point Manifest", () => {
  it("lists exactly the package.json code exports", () => {
    expect(ENTRY_POINTS.map((entry) => entry.specifier).sort()).toEqual([...codeExportKeys].sort());
  });

  it("points every srcDir at existing source with an index", () => {
    for (const entry of ENTRY_POINTS) {
      const path = resolve(root, "src", entry.srcDir);
      expect(existsSync(path), entry.srcDir).toBe(true);
      if (statSync(path).isDirectory()) {
        expect(existsSync(resolve(path, "index.ts")) || existsSync(resolve(path, "index.tsx")), entry.srcDir).toBe(true);
      }
    }
  });

  it("maps every entry to the dist files package.json exports", () => {
    for (const entry of ENTRY_POINTS) {
      const target = pkg.exports[entry.specifier];
      expect(typeof target, entry.specifier).toBe("object");
      expect((target as { import?: string }).import).toBe(`./${distEntryFile(entry, "js")}`);
      expect((target as { types?: string }).types).toBe(`./${distEntryFile(entry, "dts")}`);
    }
  });

  it("nests host entries under a web parent and names their capabilities", () => {
    for (const entry of ENTRY_POINTS.filter((candidate) => candidate.runtime === "host")) {
      expect(entry.capabilities?.length ?? 0, entry.specifier).toBeGreaterThan(0);
      const parent = entryPointForSourcePath(entry.srcDir.split("/").slice(0, -1).join("/") + "/index.ts");
      expect(parent?.runtime, entry.specifier).toBe("web");
    }
    for (const entry of ENTRY_POINTS.filter((candidate) => candidate.runtime === "web")) {
      expect(entry.capabilities, entry.specifier).toBeUndefined();
    }
  });

  it("resolves source paths to the longest srcDir prefix", () => {
    expect(entryPointForSourcePath("index.ts")?.specifier).toBe(".");
    expect(entryPointForSourcePath("chat/server/chat-engine.ts")?.specifier).toBe("./chat/server");
    expect(entryPointForSourcePath("chat/reducer.ts")?.specifier).toBe("./chat");
    expect(entryPointForSourcePath("ai\\router\\router.ts")?.specifier).toBe("./ai");
    expect(entryPointForSourcePath("testing/index.ts")?.runtime).toBe("web");
    expect(entryPointForSourcePath("server/create-pelen-server.ts")).toMatchObject({ specifier: "./server", runtime: "web" });
    expect(entryPointForSourcePath("cli/index.ts")).toBeUndefined();
    expect(entryPointForSourcePath("chatty/x.ts")).toBeUndefined();
  });

  it("derives public specifiers", () => {
    expect(ENTRY_POINTS.map(publicSpecifier)).toContain("@pelen/kit");
    expect(ENTRY_POINTS.map(publicSpecifier)).toContain("@pelen/kit/chat/server");
  });

  it("guards every host Entry Point by public specifier and src-relative dist path", () => {
    const guard = hostImportGuard();
    for (const host of ENTRY_POINTS.filter((candidate) => candidate.runtime === "host")) {
      const specifier = publicSpecifier(host);
      expect(guard.specifier.test(specifier), specifier).toBe(true);
      expect(guard.specifier.test(`${specifier}/nested`), `${specifier}/nested`).toBe(true);
      expect(guard.relative.test(`${host.srcDir}/index.js`), host.srcDir).toBe(true);
    }
    for (const specifier of ["@pelen/kit/system/native", "@pelen/kit/ai/fs", "@pelen/kit/eval/fs"]) {
      expect(guard.specifier.test(specifier), specifier).toBe(true);
    }
    for (const rel of ["system/native/index.js", "ai/fs/index.js", "eval/fs/index.js"]) {
      expect(guard.relative.test(rel), rel).toBe(true);
    }
    for (const specifier of ["@pelen/kit/system", "@pelen/kit/chat/server", "@pelen/kit/ai"]) {
      expect(guard.specifier.test(specifier), specifier).toBe(false);
    }
    expect(guard.relative.test("system/index.js")).toBe(false);
  });

  it("type-checks every web srcDir except ui with types: [] and excludes host srcDirs", () => {
    const config = JSON.parse(readFileSync(resolve(root, "tsconfig.web.json"), "utf8")) as {
      compilerOptions: { types: string[]; lib: string[] };
      include: string[];
      exclude: string[];
    };
    expect(config.compilerOptions.types).toEqual([]);
    expect(config.compilerOptions.lib).toEqual(expect.arrayContaining(["ES2022", "DOM", "DOM.Iterable"]));
    const expectedInclude = ENTRY_POINTS.filter((entry) => entry.runtime === "web" && entry.srcDir !== "ui").map((entry) =>
      entry.srcDir === "index.ts" ? "src/index.ts" : `src/${entry.srcDir}/**/*.ts`,
    );
    expect([...config.include].sort()).toEqual(expectedInclude.sort());
    expect(config.exclude).toContain("src/ui/**");
    for (const host of ENTRY_POINTS.filter((entry) => entry.runtime === "host")) {
      expect(config.exclude, host.srcDir).toContain(`src/${host.srcDir}/**`);
    }
  });

  it("keeps AGENTS.md and CHANGELOG.md in sync with the manifest", () => {
    const agents = readFileSync(resolve(root, "AGENTS.md"), "utf8");
    expect(agents).toContain(`${ENTRY_POINTS.length} Entry Points`);
    for (const entry of ENTRY_POINTS) {
      expect(agents, publicSpecifier(entry)).toContain(publicSpecifier(entry));
    }

    const changelog = readFileSync(resolve(root, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("## Unreleased");
    expect(changelog).toContain(`${ENTRY_POINTS.length} Entry Points`);
    expect(changelog).toContain("@pelen/kit/ai/fs");
    expect(changelog).toContain("@pelen/kit/eval/fs");
    expect(changelog).toContain("@pelen/kit/system/native");
    expect(changelog).toContain("openCodeAuthFile");
  });
});
