import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const readRepoFile = (path: string) => readFileSync(resolve(repoRoot, path), "utf8");

const includesAll = (actual: string, expected: string[]) => {
  for (const value of expected) {
    expect(actual, `expected file to contain ${JSON.stringify(value)}`).toContain(value);
  }
};

describe("release and documentation workflows", () => {
  it("runs the full Node, Bun, and demo checks in CI", () => {
    const ci = readRepoFile(".github/workflows/ci.yml");

    includesAll(ci, [
      "npm run typecheck",
      "npm run lint",
      "npm run build",
      "npm run build:check-themes",
      "npm run test:coverage",
      "npm run verify:package",
      "npm run site:build",
      "npm pack --dry-run",
      "bun --bun run test:bun",
    ]);
    expect(ci).toMatch(/node-version:\s*\[?\s*22\s*,\s*24\s*\]?/);

    const demoJob = ci.match(/(?:^|\n) {2}demo:\s*([\s\S]*?)(?=\n {2}[\w-]+:|\s*$)/)?.[1] ?? "";
    expect(demoJob, "expected a demo job").not.toBe("");
    expect(demoJob).toMatch(/working-directory:\s*demo|(?:^|\n)\s*directory:\s*demo/);
    includesAll(demoJob, [
      "npm run build",
      "npm pack",
      "npm ci",
      "npm install --no-save ../pelen-*.tgz",
      "npm run typecheck",
      "npm test",
    ]);

    const ciHeader = ci.split(/\r?\njobs:\s*\r?\n/)[0] ?? "";
    const ciTopLevelDefaults =
      ci.match(/(?:^|\r?\n)defaults:[\s\S]*?(?=\r?\n[\w-]+:|\s*$)/g)?.join("\n") ?? "";
    expect(
      `${ciHeader}\n${ciTopLevelDefaults}`,
      "expected CI workflow not to set workflow-level default working-directory",
    ).not.toMatch(/\bworking-directory\s*:/);

    const [demoHeader = "", demoStepsBody = ""] = demoJob.split(/\r?\n\s*steps:\s*\r?\n/);
    expect(demoHeader, "expected demo job not to set job-level working-directory").not.toMatch(
      /\bworking-directory\s*:/,
    );
    const stepIndent = demoStepsBody.match(/^([ \t]*)- /)?.[1] ?? "      ";
    const demoSteps = demoStepsBody.split(new RegExp(`\\r?\\n(?=${stepIndent}- )`));
    const isDemoStep = (step: string, command: RegExp) =>
      /^\s*working-directory:\s*demo\s*$/m.test(step) && command.test(step);

    const buildPelenIdx = demoSteps.findIndex(
      (step) => /^\s*run:\s*npm run build\s*$/m.test(step) && !/^\s*working-directory:/m.test(step),
    );
    const packIdx = demoSteps.findIndex((step) => /^\s*run:\s*npm pack\s*$/m.test(step));
    const demoCiIdx = demoSteps.findIndex((step) => isDemoStep(step, /^\s*run:\s*npm ci\s*$/m));
    const demoTarballIdx = demoSteps.findIndex((step) =>
      isDemoStep(step, /^\s*run:\s*npm install --no-save \.\.\/pelen-\*\.tgz\s*$/m),
    );
    const demoTypecheckIdx = demoSteps.findIndex((step) =>
      isDemoStep(step, /^\s*run:\s*npm run typecheck\s*$/m),
    );
    const demoTestIdx = demoSteps.findIndex((step) => isDemoStep(step, /^\s*run:\s*npm test\s*$/m));
    const demoBuildIdx = demoSteps.findIndex((step) =>
      isDemoStep(step, /^\s*run:\s*npm run build\s*$/m),
    );

    expect(buildPelenIdx, "expected root npm run build in demo job").toBeGreaterThanOrEqual(0);
    expect(packIdx, "expected root npm pack in demo job").toBeGreaterThan(buildPelenIdx);
    expect(
      demoSteps[packIdx],
      "expected npm pack step to have no working-directory (runs from repository root)",
    ).not.toMatch(/^\s*working-directory:/m);
    expect(demoCiIdx, "expected demo npm ci after npm pack").toBeGreaterThan(packIdx);
    expect(demoTarballIdx, "expected tarball install after demo npm ci").toBeGreaterThan(demoCiIdx);
    expect(demoTypecheckIdx, "expected demo typecheck after tarball install").toBeGreaterThan(demoTarballIdx);
    expect(demoTestIdx, "expected demo test after tarball install").toBeGreaterThan(demoTarballIdx);
    expect(demoBuildIdx, "expected demo build after tarball install").toBeGreaterThan(demoTarballIdx);
  });

  it("builds and deploys GitHub Pages from main with least-privilege permissions", () => {
    const pages = readRepoFile(".github/workflows/pages.yml");

    includesAll(pages, [
      "workflow_dispatch",
      "PELEN_BASE: /pelen/",
      "npm run site:build",
      "actions/upload-pages-artifact",
      "path: site/dist",
      "actions/deploy-pages",
    ]);
    expect(pages).toMatch(/branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main\b)/);

    const topLevelHeader = pages.split(/\njobs:\s*\n/)[0] ?? "";
    expect(topLevelHeader).toContain("contents: read");
    expect(topLevelHeader).not.toContain("pages: write");
    expect(topLevelHeader).not.toContain("id-token: write");

    const buildJob = pages.match(/(?:^|\n) {2}build:\s*([\s\S]*?)(?=\n {2}[\w-]+:|\s*$)/)?.[1] ?? "";
    expect(buildJob, "expected a build job").not.toBe("");
    expect(buildJob).not.toContain("pages: write");
    expect(buildJob).not.toContain("id-token: write");

    const deployJob = pages.match(/(?:^|\n) {2}deploy:\s*([\s\S]*?)(?=\n {2}[\w-]+:|\s*$)/)?.[1] ?? "";
    expect(deployJob, "expected a deploy job").not.toBe("");
    includesAll(deployJob, ["pages: write", "id-token: write"]);
  });

  it("keeps verify-package.mjs completely shell-free", () => {
    const script = readRepoFile("scripts/verify-package.mjs");

    expect(script).not.toMatch(/\bshell\s*:/);
    expect(script).not.toContain(".cmd");
  });

  it("packages and publishes release assets for version tags", () => {
    const release = readRepoFile(".github/workflows/release.yml");

    includesAll(release, [
      "tags:",
      "npm run verify:package",
      "npm pack",
      "pelen-themes.css",
      "SHA256SUMS",
      "gh release create",
      "contents: write",
    ]);
    expect(release).toMatch(/tags:[\s\S]{0,100}[-\s]+v\*/);
    expect(release).toMatch(/GITHUB_REF_NAME[\s\S]*package\.json|package\.json[\s\S]*GITHUB_REF_NAME/);
  });

  it("documents every public entry point and the pelen setup path", () => {
    const readme = readRepoFile("README.md");

    includesAll(readme, [
      "pelen/ai",
      "pelen/themes",
      "pelen/themes/themes.css",
      "pelen/themes/tailwind.css",
      "pelen/chat",
      "pelen/chat/server",
      "pelen/ui",
      "pelen/ui/tailwind.css",
      "pelen/skills",
      "npm install pelen",
      '@import "pelen/themes/tailwind.css"',
      "THEME_INLINE_SCRIPT",
      "npm run demo",
      "https://dennisloska.github.io/pelen/",
      "## Migrating from kerf",
      "authorize",
      "createHonoChatRoute(chatOptions)",
      "nodejs_compat",
    ]);
    expect(readme).not.toContain("npm install kerf");
  });
});
