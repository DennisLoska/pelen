import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generateSiteArtifacts } from "../../scripts/extract-api.mjs";
import type { ExecResult, GeneratorConfig } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, pick } from "./helpers.js";

const SKILLS: GeneratorConfig = { id: "skills-bundle", kind: "exec", command: ["node", "scripts/build-skills.mjs", "--check"], file: "src/skills/data.ts", fix: "run `npm run skills:write` and commit src/skills/data.ts" };
const run = (generators: GeneratorConfig[], exec?: (cmd: readonly string[]) => Promise<ExecResult>) =>
  findingsOf("generated", fixtureContext({}, { config: { generators }, ...(exec ? { exec } : {}) }));

describe("generated gate", () => {
  it("reports a failing --check generator with its stderr and fix", async () => {
    const out = await run([SKILLS], async () => ({ code: 1, stdout: "", stderr: "src/skills/data.ts is out of date. Run `npm run skills:write`.\n" }));
    expect(out.map(pick)).toEqual([{ gate: "generated", severity: "error", code: "GENERATED_OUT_OF_DATE", file: "src/skills/data.ts", line: undefined, column: undefined }]);
    expect(out[0]!.message).toBe("skills-bundle: `node scripts/build-skills.mjs --check` exited 1: src/skills/data.ts is out of date. Run `npm run skills:write`.");
    expect(out[0]!.fix).toBe(SKILLS.fix);
  });

  it("passes a clean --check generator", async () => {
    expect(await run([SKILLS], async () => ({ code: 0, stdout: "ok", stderr: "" }))).toEqual([]);
  });

  it("detects nondeterministic output and names the first differing line", async () => {
    let n = 0;
    const flaky: GeneratorConfig = { id: "site-artifacts", kind: "deterministic", outDir: "site/generated", generate: async () => new Map([["api.json", "{}\n"], ["llms.txt", `# pelen\nbuild ${n++}\n`]]) };
    const out = await run([flaky]);
    expect(out.map(pick)).toEqual([{ gate: "generated", severity: "error", code: "GENERATED_NONDETERMINISTIC", file: "site/generated/llms.txt", line: 2, column: undefined }]);
    expect(out[0]!.message).toBe('site-artifacts produced different output for llms.txt on two runs (line 2: "build 0" vs "build 1").');
  });

  it("reports a file present in only one run at line 1, and a throwing generator", async () => {
    let first = true;
    const partial: GeneratorConfig = { id: "g", kind: "deterministic", outDir: "out", generate: async () => { const m = new Map([["a.txt", "a\n"]]); if (!first) m.set("b.txt", "b\n"); first = false; return m; } };
    expect((await run([partial])).map((f) => [f.code, f.file, f.line])).toEqual([["GENERATED_NONDETERMINISTIC", "out/b.txt", 1]]);
    const broken: GeneratorConfig = { id: "g", kind: "deterministic", outDir: "out", generate: async () => { throw new Error("props interfaces not exported from src/ui/index.ts: XProps"); } };
    const out = await run([broken]);
    expect(out.map((f) => [f.code, f.file])).toEqual([["GENERATED_FAILED", "out"]]);
    expect(out[0]!.message).toContain("XProps");
    const huge: GeneratorConfig = { ...broken, generate: async () => { throw new Error(`boom ${"x".repeat(2_000)}`); } };
    expect((await run([huge]))[0]!.message.length).toBeLessThan(600);
  });

  it("generateSiteArtifacts is deterministic and writes nothing", async () => {
    const repoRoot = process.cwd();
    const marker = resolve(repoRoot, "site/generated/llms.txt");
    const before = existsSync(marker) ? statSync(marker).mtimeMs : undefined;
    const skills = (await import("../../dist/skills/index.js")).PELEN_SKILLS;
    const a = await generateSiteArtifacts({ loadSkills: async () => skills });
    const b = await generateSiteArtifacts({ loadSkills: async () => skills });
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    for (const [key, value] of a) expect(b.get(key), key).toBe(value);
    const first = (JSON.parse(readFileSync(resolve(repoRoot, "site/content/components.json"), "utf8")) as { slug: string }[])[0]!.slug;
    for (const key of ["api.json", "llms.txt", "llms-full.txt", `docs/components/${first}.md`]) expect(a.has(key), key).toBe(true);
    expect(a.get("llms.txt")).toContain("https://pelen.dev/");
    expect(existsSync(marker) ? statSync(marker).mtimeMs : undefined).toBe(before);
  }, 60_000);
});
