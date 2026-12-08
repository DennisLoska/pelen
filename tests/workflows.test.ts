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
    const rootCiIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm ci" && step["working-directory"] === undefined,
    );
    const rootBuildIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run build" && step["working-directory"] === undefined,
    );
    const rootPackIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm pack" && step["working-directory"] === undefined,
    );
    const demoCiIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm ci" && step["working-directory"] === "demo",
    );
    const demoInstallIdx = demoSteps.findIndex(
      (step) =>
        step.run?.trim() === "npm install --no-save ../pelen-*.tgz" &&
        step["working-directory"] === "demo",
    );
    const demoTypecheckIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run typecheck" && step["working-directory"] === "demo",
    );
    const demoTestIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm test" && step["working-directory"] === "demo",
    );
    const demoBuildIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run build" && step["working-directory"] === "demo",
    );

    expect(rootCiIdx, "expected root npm ci in demo job").toBeGreaterThanOrEqual(0);
    expect(rootBuildIdx, "expected root npm run build after root npm ci").toBeGreaterThan(
      rootCiIdx,
    );
    expect(rootPackIdx, "expected root npm pack after root npm run build").toBeGreaterThan(
      rootBuildIdx,
    );
    expect(demoCiIdx, "expected demo npm ci after root npm pack").toBeGreaterThan(rootPackIdx);
    expect(demoInstallIdx, "expected demo tarball install after demo npm ci").toBeGreaterThan(
      demoCiIdx,
    );
    expect(demoTypecheckIdx, "expected demo typecheck after tarball install").toBeGreaterThan(
      demoInstallIdx,
    );
    expect(demoTestIdx, "expected demo test after demo typecheck").toBeGreaterThan(
      demoTypecheckIdx,
    );
    expect(demoBuildIdx, "expected demo build after demo test").toBeGreaterThan(demoTestIdx);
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
    const ciIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm ci");
    const buildIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run build");
    const siteBuildIdx = buildSteps.findIndex(
      (step) => step.run?.trim() === "npm run site:build" && step.env?.PELEN_BASE === "/pelen/",
    );
    const configurePagesIdx = buildSteps.findIndex((step) =>
      Boolean(step.uses?.startsWith("actions/configure-pages")),
    );
    const uploadIdx = buildSteps.findIndex((step) =>
      Boolean(
        step.uses?.startsWith("actions/upload-pages-artifact") && step.with?.path === "site/dist",
      ),
    );

    expect(ciIdx, "expected npm ci in pages build job").toBeGreaterThanOrEqual(0);
    expect(buildIdx, "expected npm run build after npm ci").toBeGreaterThan(ciIdx);
    expect(
      siteBuildIdx,
      "expected npm run site:build with PELEN_BASE=/pelen/ after npm run build",
    ).toBeGreaterThan(buildIdx);
    expect(
      configurePagesIdx,
      "expected actions/configure-pages after npm run site:build",
    ).toBeGreaterThan(siteBuildIdx);
    expect(
      uploadIdx,
      "expected actions/upload-pages-artifact with path site/dist after actions/configure-pages",
    ).toBeGreaterThan(configurePagesIdx);

    const deployJob = pages.jobs?.deploy;
    expect(deployJob, "expected a deploy job").toBeDefined();
    const deployNeeds = deployJob?.needs;
    expect(
      Array.isArray(deployNeeds) ? deployNeeds.includes("build") : deployNeeds === "build",
      "expected deploy job to need build job",
    ).toBe(true);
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

  it("packages and publishes npm and GitHub release assets for version tags", () => {
    const release = readWorkflow(".github/workflows/release.yml");

    expect(release.on?.push?.tags).toContain("v*");
    expect(release.concurrency).toEqual({
      group: "release-${{ github.ref }}",
      "cancel-in-progress": false,
    });
    expect(release.permissions?.contents).toBe("write");
    expect(release.permissions?.["id-token"]).toBe("write");

    const releaseJob = release.jobs?.release;
    expect(releaseJob, "expected a release job").toBeDefined();
    const releaseSteps = releaseJob?.steps ?? [];

    const setupNodeStep = releaseSteps.find((step) => step.uses?.startsWith("actions/setup-node"));
    expect(setupNodeStep?.with?.["node-version"]).toBe(24);
    expect(setupNodeStep?.with?.["registry-url"]).toBe("https://registry.npmjs.org");

    const setupBunIdx = releaseSteps.findIndex((step) =>
      Boolean(step.uses?.startsWith("oven-sh/setup-bun")),
    );
    const ciIdx = releaseSteps.findIndex((step) => step.run?.trim() === "npm ci");
    const tagIdx = releaseSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("GITHUB_REF_NAME") &&
          step.run?.includes("package.json") &&
          step.run?.includes("npm run version:check") &&
          !step.run?.includes("gh release create"),
      ),
    );
    const typecheckIdx = releaseSteps.findIndex((step) => step.run?.trim() === "npm run typecheck");
    const lintIdx = releaseSteps.findIndex((step) => step.run?.trim() === "npm run lint");
    const buildIdx = releaseSteps.findIndex((step) => step.run?.trim() === "npm run build");
    const themesIdx = releaseSteps.findIndex(
      (step) => step.run?.trim() === "npm run build:check-themes",
    );
    const testIdx = releaseSteps.findIndex((step) => step.run?.trim() === "npm run test");
    const bunTestIdx = releaseSteps.findIndex(
      (step) => step.run?.trim() === "bun --bun run test:bun",
    );
    const verifyIdx = releaseSteps.findIndex(
      (step) => step.run?.trim() === "npm run verify:package -- --bun",
    );
    const npmVersionIdx = releaseSteps.findIndex((step) =>
      Boolean(step.run?.includes("11.5.1") || (step.run?.includes("npm@11") && step.run?.includes("npm --version"))),
    );
    const publishIdx = releaseSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("npm view") &&
          step.run?.includes("npm publish --provenance --access public"),
      ),
    );
    const packIdx = releaseSteps.findIndex((step) => step.run?.trim() === "npm pack");
    const assetsIdx = releaseSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("cp ") &&
          step.run?.includes("pelen-themes.css") &&
          step.run?.includes("sha256sum") &&
          step.run?.includes("SHA256SUMS") &&
          !step.run?.includes("gh release create"),
      ),
    );
    const releaseIdx = releaseSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("gh release view") &&
          step.run?.includes("gh release create") &&
          step.run?.includes("--prerelease") &&
          step.run?.includes("pelen-themes.css") &&
          step.run?.includes("SHA256SUMS"),
      ),
    );

    expect(setupBunIdx, "expected oven-sh/setup-bun in release job").toBeGreaterThanOrEqual(0);
    expect(ciIdx, "expected npm ci in release job").toBeGreaterThan(setupBunIdx);
    expect(
      tagIdx,
      "expected tag/version check referencing GITHUB_REF_NAME, package.json, and npm run version:check after npm ci",
    ).toBeGreaterThan(ciIdx);
    expect(typecheckIdx, "expected npm run typecheck after tag check").toBeGreaterThan(tagIdx);
    expect(lintIdx, "expected npm run lint after typecheck").toBeGreaterThan(typecheckIdx);
    expect(buildIdx, "expected npm run build after lint").toBeGreaterThan(lintIdx);
    expect(themesIdx, "expected npm run build:check-themes after build").toBeGreaterThan(buildIdx);
    expect(testIdx, "expected npm run test after theme check").toBeGreaterThan(themesIdx);
    expect(bunTestIdx, "expected bun --bun run test:bun after npm run test").toBeGreaterThan(testIdx);
    expect(
      verifyIdx,
      "expected npm run verify:package -- --bun after bun tests",
    ).toBeGreaterThan(bunTestIdx);
    expect(
      npmVersionIdx,
      "expected npm >= 11.5.1 check before npm publish",
    ).toBeGreaterThan(verifyIdx);
    expect(
      publishIdx,
      "expected idempotent npm publish with provenance after npm version check",
    ).toBeGreaterThan(npmVersionIdx);
    expect(packIdx, "expected npm pack after npm publish").toBeGreaterThan(publishIdx);
    expect(
      assetsIdx,
      "expected asset prep copying pelen-themes.css and creating SHA256SUMS after npm pack",
    ).toBeGreaterThan(packIdx);
    expect(
      releaseIdx,
      "expected idempotent gh release create with release assets after asset prep",
    ).toBeGreaterThan(assetsIdx);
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
      "pelen/system",
      "pelen/system/server",
      "pelen/eval",
      "pelen/eval/server",
      "pelen/rpc",
      "pelen/rpc/server",
      "pelen/ui",
      "pelen/ui/tailwind.css",
      "pelen/skills",
      "pelen-eval",
      "createEvalTrpcRouter",
      "<EvalLab>",
      "npm install pelen",
      '@import "pelen/themes/tailwind.css"',
      "THEME_INLINE_SCRIPT",
      "npm run demo",
      "https://dennisloska.github.io/pelen/",
      "authorize",
      "createHonoChatRoute(chatOptions)",
      "nodejs_compat",
    ]);
    expect(readme).not.toMatch(new RegExp(String.fromCharCode(107, 101, 114, 102), "i"));
  });
});
