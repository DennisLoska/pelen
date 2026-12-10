import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const repoPath = (path: string) => resolve(repoRoot, path);
const readRepoFile = (path: string) => readFileSync(repoPath(path), "utf8");

const MAINTAINER_SKILLS = ["pelen-release", "pelen-site-deploy"] as const;

const skillPath = (name: string) => `.agents/skills/${name}/SKILL.md`;

/**
 * Returns the file content, or null after recording a failed existence
 * assertion so callers can stop before a raw ENOENT masks the real red.
 */
const readMaintainerSkill = (name: string): string | null => {
  const relative = skillPath(name);
  const exists = existsSync(repoPath(relative));
  expect(exists, `expected maintainer skill ${relative} to exist`).toBe(true);
  return exists ? readRepoFile(relative) : null;
};

const frontmatterOf = (relative: string, content: string): Record<string, unknown> => {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
  expect(match, `expected ${relative} to start with YAML frontmatter`).not.toBeNull();
  return parse(match?.[1] ?? "") as Record<string, unknown>;
};

const prohibitionLines = (content: string, needle: string) =>
  content
    .split("\n")
    .filter((line) => line.includes(needle))
    .filter((line) => /never|do not|don't|must not/i.test(line));

/** Reads the generated public skill names when the source module is importable without a build. */
const importSkillNames = async (): Promise<string[]> => {
  try {
    const data = (await import("../src/skills/data.js")) as {
      SKILL_SOURCES: ReadonlyArray<{ name: string }>;
    };
    return data.SKILL_SOURCES.map((skill) => skill.name);
  } catch {
    return [];
  }
};

describe("maintainer agent skills", () => {
  it("ships repo-local maintainer skills with valid YAML frontmatter", () => {
    for (const name of MAINTAINER_SKILLS) {
      const content = readMaintainerSkill(name);
      if (content === null) continue;
      const relative = skillPath(name);

      expect(content.startsWith("---\n"), `expected ${relative} to start with ---`).toBe(true);

      const frontmatter = frontmatterOf(relative, content);
      expect(frontmatter.name, `expected ${relative} frontmatter name: ${name}`).toBe(name);
      const description = frontmatter.description;
      expect(typeof description, `expected ${relative} frontmatter description: string`).toBe(
        "string",
      );
      expect(
        String(description ?? "").trim().length,
        `expected ${relative} frontmatter description to be non-empty`,
      ).toBeGreaterThan(0);
    }
  });

  it("exposes maintainer skills to Claude Code through the .claude/skills symlink", () => {
    const agentsSkills = repoPath(".agents/skills");
    const claudeSkills = repoPath(".claude/skills");

    expect(existsSync(agentsSkills), "expected .agents/skills directory to exist").toBe(true);
    const claudeExists = existsSync(claudeSkills);
    expect(claudeExists, "expected .claude/skills to exist").toBe(true);
    if (!claudeExists) return;

    expect(
      lstatSync(claudeSkills).isSymbolicLink(),
      "expected .claude/skills to be a symlink so Claude Code reads the same skills",
    ).toBe(true);
    expect(realpathSync(claudeSkills), "expected .claude/skills to resolve to .agents/skills").toBe(
      realpathSync(agentsSkills),
    );
  });

  it("documents the release and site deploy procedures in the maintainer skills", () => {
    const release = readMaintainerSkill("pelen-release");
    if (release !== null) {
      for (const fact of [
        "npm version",
        "--no-git-tag-version",
        "release.yml",
        "npm trust",
        "git push origin v",
        "NPM_TOKEN",
        "npm run test:deno",
        "verify:package -- --runtimes=bun,deno,edge --require-runtimes",
      ]) {
        expect(
          release,
          `pelen-release SKILL.md must mention ${JSON.stringify(fact)}`,
        ).toContain(fact);
      }
      expect(
        prohibitionLines(release, "NPM_TOKEN").length,
        "pelen-release SKILL.md must prohibit NPM_TOKEN usage",
      ).toBeGreaterThan(0);
    }

    const deploy = readMaintainerSkill("pelen-site-deploy");
    if (deploy !== null) {
      for (const fact of [
        "site:deploy",
        "--production",
        "cloudflare-pages",
        "CLOUDFLARE_API_TOKEN",
        "pages.yml",
        "https://pelen.dev",
      ]) {
        expect(
          deploy,
          `pelen-site-deploy SKILL.md must mention ${JSON.stringify(fact)}`,
        ).toContain(fact);
      }
    }
  });

  it("never ships maintainer skills to npm or documentation consumers", async () => {
    const pkg = JSON.parse(readRepoFile("package.json")) as { files?: string[] };
    for (const entry of pkg.files ?? []) {
      expect(entry.startsWith(".agents"), `package.json files must not ship ${entry}`).toBe(false);
      expect(entry.startsWith(".claude"), `package.json files must not ship ${entry}`).toBe(false);
    }

    const pack = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: repoRoot,
      encoding: "utf8",
      shell: false,
      timeout: 60_000,
    });
    expect(pack.error, "expected npm pack --dry-run to spawn").toBeUndefined();
    expect(pack.status, `expected npm pack --dry-run to succeed: ${pack.stderr}`).toBe(0);

    const stdout = pack.stdout.trim();
    const jsonStart = stdout.search(/[[{]/);
    expect(jsonStart, "expected npm pack --json to print JSON").toBeGreaterThanOrEqual(0);
    type PackEntry = { files?: Array<{ path: string }> };
    // npm <= 11 prints an array of pack results; npm >= 12 prints an object keyed by package name.
    const parsed = JSON.parse(jsonStart >= 0 ? stdout.slice(jsonStart) : "[]") as
      | PackEntry[]
      | Record<string, PackEntry>;
    const packed: PackEntry[] = Array.isArray(parsed) ? parsed : Object.values(parsed);
    const packedPaths = packed.flatMap((entry) => (entry.files ?? []).map((file) => file.path));

    expect(packedPaths.length, "expected npm pack to list packaged files").toBeGreaterThan(0);
    for (const packedPath of packedPaths) {
      expect(packedPath, `packed tarball must not contain ${packedPath}`).not.toContain(
        "pelen-release",
      );
      expect(packedPath, `packed tarball must not contain ${packedPath}`).not.toContain(
        "pelen-site-deploy",
      );
      expect(packedPath, `packed tarball must not contain ${packedPath}`).not.toMatch(
        /^\.(agents|claude)\//,
      );
    }

    const diskSkillNames = readdirSync(repoPath("skills"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(
      diskSkillNames.length,
      "expected public skills/ directory to contain shipped skills",
    ).toBeGreaterThan(0);
    for (const name of MAINTAINER_SKILLS) {
      expect(diskSkillNames, `public skills/ must not contain ${name}`).not.toContain(name);
    }

    const importableSkillNames = await importSkillNames();
    for (const name of MAINTAINER_SKILLS) {
      expect(
        importableSkillNames,
        `public @pelen/kit/skills must not contain ${name}`,
      ).not.toContain(name);
    }

    for (const name of MAINTAINER_SKILLS) {
      expect(
        existsSync(repoPath(skillPath(name))),
        `expected maintainer skill ${skillPath(name)} to exist`,
      ).toBe(true);
    }
  }, 90_000);

  it("documents the deploy and release policy in AGENTS.md", () => {
    const agents = readRepoFile("AGENTS.md");
    const heading = /^## Deploy & Release$/m.exec(agents);
    expect(heading, "expected AGENTS.md to contain a `## Deploy & Release` heading").not.toBeNull();
    if (heading === null) return;

    const bodyStart = heading.index + heading[0].length;
    const nextHeading = agents.indexOf("\n## ", bodyStart);
    const section = nextHeading === -1 ? agents.slice(heading.index) : agents.slice(heading.index, nextHeading);

    expect(section, "## Deploy & Release must reference pelen-release").toContain("pelen-release");
    expect(section, "## Deploy & Release must reference pelen-site-deploy").toContain(
      "pelen-site-deploy",
    );
    expect(section, "## Deploy & Release must mention NPM_TOKEN").toContain("NPM_TOKEN");
    expect(
      prohibitionLines(section, "NPM_TOKEN").length,
      "## Deploy & Release must prohibit NPM_TOKEN",
    ).toBeGreaterThan(0);
  });

  it("points maintainers at repo-local skills in README.md", () => {
    const readme = readRepoFile("README.md");
    expect(readme, "README.md must point maintainers at .agents/skills/pelen-release").toContain(
      ".agents/skills/pelen-release",
    );
  });

  it("moves the Entry Points table below Quick Start in README.md", () => {
    const readme = readRepoFile("README.md");
    const entryPoints = /^## Entry Points$/m.exec(readme);
    const quickStart = /^## Quick Start$/m.exec(readme);
    expect(entryPoints, "README.md must keep a `## Entry Points` heading").not.toBeNull();
    expect(quickStart, "README.md must keep a `## Quick Start` heading").not.toBeNull();
    if (entryPoints === null || quickStart === null) return;

    expect(
      entryPoints.index,
      "expected `## Entry Points` to appear after `## Quick Start`",
    ).toBeGreaterThan(quickStart.index);
  });
});
