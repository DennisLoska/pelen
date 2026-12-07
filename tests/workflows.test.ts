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
    includesAll(demoJob, ["npm ci", "npm run typecheck", "npm test", "npm run build"]);
  });

  it("builds and deploys GitHub Pages from main", () => {
    const pages = readRepoFile(".github/workflows/pages.yml");

    includesAll(pages, [
      "workflow_dispatch",
      "PELEN_BASE: /pelen/",
      "npm run site:build",
      "actions/upload-pages-artifact",
      "path: site/dist",
      "actions/deploy-pages",
      "pages: write",
      "id-token: write",
    ]);
    expect(pages).toMatch(/branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main\b)/);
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
    ]);
    expect(readme).not.toContain("npm install kerf");
  });
});
