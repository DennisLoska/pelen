import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface WorkflowDefaults {
  run?: {
    "working-directory"?: string;
    shell?: string;
  };
}

interface WorkflowStep {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  "working-directory"?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

interface WorkflowJob {
  name?: string;
  needs?: string | string[];
  "runs-on"?: string;
  permissions?: Record<string, string>;
  defaults?: WorkflowDefaults;
  strategy?: {
    "fail-fast"?: boolean;
    matrix?: Record<string, unknown[]>;
  };
  environment?: string | { name?: string; url?: string };
  steps?: WorkflowStep[];
}

interface WorkflowFile {
  name?: string;
  on?: {
    push?: {
      branches?: string[];
      tags?: string[];
    };
    pull_request?: unknown;
    workflow_dispatch?: unknown;
  };
  permissions?: Record<string, string>;
  defaults?: WorkflowDefaults;
  concurrency?: {
    group?: string;
    "cancel-in-progress"?: boolean;
  };
  jobs?: Record<string, WorkflowJob>;
}

const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const readRepoFile = (path: string) => readFileSync(resolve(repoRoot, path), "utf8");
const readWorkflow = (path: string): WorkflowFile => parse(readRepoFile(path)) as WorkflowFile;

const includesAll = (actual: string, expected: string[]) => {
  for (const value of expected) {
    expect(actual, `expected file to contain ${JSON.stringify(value)}`).toContain(value);
  }
};

describe("release and documentation workflows", () => {
  it("runs the full Node, Bun, and demo checks in CI", () => {
    const ci = readWorkflow(".github/workflows/ci.yml");

    const allRuns = Object.values(ci.jobs ?? {}).flatMap((job) =>
      (job.steps ?? []).map((step) => step.run?.trim() ?? ""),
    );
    for (const command of [
      "npm run typecheck",
      "npm run lint",
      "npm run build",
      "npm run build:check-themes",
      "npm run test:coverage",
      "npm run verify:package",
      "npm run site:build",
      "npm pack --dry-run",
      "bun --bun run test:bun",
    ]) {
      expect(allRuns, `expected CI workflow to run ${JSON.stringify(command)}`).toContain(command);
    }
    expect(ci.jobs?.node?.strategy?.matrix?.["node-version"]).toEqual([22, 24]);

    expect(
      ci.defaults?.run?.["working-directory"],
      "expected CI workflow not to set workflow-level default working-directory",
    ).toBeUndefined();

    const demoJob = ci.jobs?.demo;
    expect(demoJob, "expected a demo job").toBeDefined();
    expect(
      demoJob?.defaults?.run?.["working-directory"],
      "expected demo job not to set job-level working-directory",
    ).toBeUndefined();

    const demoSteps = demoJob?.steps ?? [];
    const rootBuildIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run build" && step["working-directory"] === undefined,
    );
    const packIdx = demoSteps.findIndex((step) => step.run?.trim() === "npm pack");
    const demoCiIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm ci" && step["working-directory"] === "demo",
    );
    const demoInstallIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm install --no-save ../pelen-*.tgz",
    );
    const demoTypecheckIdx = demoSteps.findIndex((step) => step.run?.trim() === "npm run typecheck");
    const demoTestIdx = demoSteps.findIndex((step) => step.run?.trim() === "npm test");
    const demoBuildIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run build" && step["working-directory"] === "demo",
    );

    expect(rootBuildIdx, "expected root npm run build in demo job").toBeGreaterThanOrEqual(0);
    expect(
      demoSteps[rootBuildIdx]?.["working-directory"],
      "expected root npm run build step to have no working-directory",
    ).toBeUndefined();

    expect(packIdx, "expected root npm pack after root npm run build").toBeGreaterThan(rootBuildIdx);
    expect(
      demoSteps[packIdx]?.["working-directory"],
      "expected npm pack step to have no working-directory (runs from repository root)",
    ).toBeUndefined();

    expect(demoCiIdx, "expected demo npm ci after npm pack").toBeGreaterThan(packIdx);
    expect(demoSteps[demoCiIdx]?.["working-directory"]).toBe("demo");

    expect(demoInstallIdx, "expected tarball install after demo npm ci").toBeGreaterThan(demoCiIdx);
    expect(demoSteps[demoInstallIdx]?.["working-directory"]).toBe("demo");

    expect(demoTypecheckIdx, "expected demo typecheck after tarball install").toBeGreaterThan(
      demoInstallIdx,
    );
    expect(demoSteps[demoTypecheckIdx]?.["working-directory"]).toBe("demo");

    expect(demoTestIdx, "expected demo test after tarball install").toBeGreaterThan(demoInstallIdx);
    expect(demoSteps[demoTestIdx]?.["working-directory"]).toBe("demo");

    expect(demoBuildIdx, "expected demo build after tarball install").toBeGreaterThan(
      demoInstallIdx,
    );
    expect(demoSteps[demoBuildIdx]?.["working-directory"]).toBe("demo");
  });

  it("builds and deploys GitHub Pages from main with least-privilege permissions", () => {
    const pages = readWorkflow(".github/workflows/pages.yml");

    expect(pages.on?.push?.branches).toEqual(["main"]);
    expect(pages.on).toHaveProperty("workflow_dispatch");

    expect(pages.permissions?.contents).toBe("read");
    expect(pages.permissions?.pages).toBeUndefined();
    expect(pages.permissions?.["id-token"]).toBeUndefined();

    const buildJob = pages.jobs?.build;
    expect(buildJob, "expected a build job").toBeDefined();
    expect(buildJob?.permissions?.pages).toBeUndefined();
    expect(buildJob?.permissions?.["id-token"]).toBeUndefined();

    const buildSteps = buildJob?.steps ?? [];
    const siteBuildStep = buildSteps.find((step) => step.run?.trim() === "npm run site:build");
    expect(siteBuildStep, "expected npm run site:build step").toBeDefined();
    expect(siteBuildStep?.env?.PELEN_BASE).toBe("/pelen/");

    const uploadStep = buildSteps.find((step) =>
      step.uses?.startsWith("actions/upload-pages-artifact"),
    );
    expect(uploadStep, "expected actions/upload-pages-artifact step").toBeDefined();
    expect(uploadStep?.with?.path).toBe("site/dist");

    const deployJob = pages.jobs?.deploy;
    expect(deployJob, "expected a deploy job").toBeDefined();
    expect(deployJob?.permissions?.pages).toBe("write");
    expect(deployJob?.permissions?.["id-token"]).toBe("write");
    expect(
      (deployJob?.steps ?? []).some((step) => step.uses?.startsWith("actions/deploy-pages")),
      "expected actions/deploy-pages step",
    ).toBe(true);
  });

  it("keeps verify-package.mjs completely shell-free", () => {
    const script = readRepoFile("scripts/verify-package.mjs");

    expect(script).not.toMatch(/\bshell\s*:/);
    expect(script).not.toContain(".cmd");
  });

  it("packages and publishes release assets for version tags", () => {
    const release = readWorkflow(".github/workflows/release.yml");

    expect(release.on?.push?.tags).toContain("v*");
    expect(release.permissions?.contents).toBe("write");

    const releaseJob = release.jobs?.release;
    expect(releaseJob, "expected a release job").toBeDefined();
    const releaseSteps = releaseJob?.steps ?? [];
    const releaseRuns = releaseSteps.map((step) => step.run?.trim() ?? "");

    expect(releaseRuns).toContain("npm run verify:package");
    expect(releaseRuns).toContain("npm pack");
    expect(
      releaseSteps.some((step) =>
        Boolean(step.run?.includes("GITHUB_REF_NAME") && step.run?.includes("package.json")),
      ),
      "expected a step checking GITHUB_REF_NAME against package.json version",
    ).toBe(true);
    expect(
      releaseSteps.some((step) =>
        Boolean(step.run?.includes("pelen-themes.css") && step.run?.includes("SHA256SUMS")),
      ),
      "expected a step preparing pelen-themes.css and SHA256SUMS",
    ).toBe(true);
    expect(
      releaseSteps.some((step) =>
        Boolean(
          step.run?.includes("gh release create") &&
            step.run?.includes("pelen-themes.css") &&
            step.run?.includes("SHA256SUMS"),
        ),
      ),
      "expected a step running gh release create with release assets",
    ).toBe(true);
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
