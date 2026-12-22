import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MATRIX_END, MATRIX_START, renderMatrixSection, ROWS } from "../scripts/lib/verification-matrix.mjs";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
const NEW_SKILLS = ["pelen-verify", "pelen-demo-e2e", "pelen-demo-data"];
const skill = (name: string) => read(`.agents/skills/${name}/SKILL.md`);

describe("verification documentation", () => {
  it("keeps the generated table in AGENTS.md current", () => {
    const agents = read("AGENTS.md");
    const start = agents.indexOf(MATRIX_START);
    expect(start, "run npm run matrix:write").toBeGreaterThan(0);
    expect(agents.slice(start, agents.indexOf(MATRIX_END) + MATRIX_END.length)).toBe(renderMatrixSection());
  });

  it("names only npm scripts that exist", () => {
    for (const text of [renderMatrixSection(), ...NEW_SKILLS.map(skill)]) {
      for (const [, name] of text.matchAll(/npm run ([\w:-]+)/g)) expect(scripts, name).toHaveProperty([name!]);
    }
  });

  it("has a short skill for every row, without copying the table", () => {
    for (const name of new Set(ROWS.flatMap((row) => row.skills))) expect(skill(name)).toContain(`name: ${name}`);
    for (const name of NEW_SKILLS) {
      expect(skill(name).split("\n").length, name).toBeLessThanOrEqual(120);
      expect(skill(name), name).not.toContain("| V0 |");
    }
  });

  it("gives Claude the same rules through a symlink", () => {
    expect(lstatSync(resolve(root, "CLAUDE.md")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(resolve(root, "CLAUDE.md"))).toBe("AGENTS.md");
  });

  it("uses one name for the PR section", () => {
    for (const path of ["AGENTS.md", "GLOSSARY.md", "README.md", "demo/README.md"]) {
      expect(read(path), path).not.toContain("## Live verification");
    }
    expect(read("docs/adr/0025-verification-matrix.md")).toContain("**Status:** accepted");
    for (const term of ["Verification Matrix", "Verification Plan", "Demo Surface", "Seed Scenario"]) {
      expect(read("GLOSSARY.md")).toContain(`\n### ${term}\n`);
    }
  });
});
