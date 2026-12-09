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

interface WorkflowConcurrency {
  group?: string;
  "cancel-in-progress"?: boolean;
}

interface WorkflowJob {
  name?: string;
  needs?: string | string[];
  "runs-on"?: string;
  concurrency?: WorkflowConcurrency;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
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
  concurrency?: WorkflowConcurrency;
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
        step.run?.trim() === "npm install --no-save ../pelen-kit-*.tgz" &&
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

  it("keeps verify-package.mjs completely shell-free and avoids stale-cache --prefer-offline installs", () => {
    const script = readRepoFile("scripts/verify-package.mjs");

    expect(script).not.toMatch(/\bshell\s*:/);
    expect(script).not.toContain(".cmd");
    expect(script).not.toContain("--prefer-offline");
  });

  it("packages and publishes npm and GitHub release assets with split least-privilege build and publish jobs", () => {
    const release = readWorkflow(".github/workflows/release.yml");

    expect(release.on?.push?.tags).toContain("v*");
    expect(release.concurrency).toBeUndefined();
    expect(release.permissions?.contents).toBe("read");
    expect(release.permissions?.["id-token"]).toBeUndefined();

    const buildJob = release.jobs?.build;
    expect(buildJob, "expected a build job").toBeDefined();
    expect(buildJob?.concurrency).toEqual({
      group: "release-build-${{ github.ref }}",
      "cancel-in-progress": false,
    });
    expect(buildJob?.permissions?.contents).toBe("read");
    expect(buildJob?.permissions?.["id-token"]).toBeUndefined();
    expect(buildJob?.outputs?.version).toContain("steps.release_meta.outputs.version");
    expect(buildJob?.outputs?.dist_tag).toContain("steps.release_meta.outputs.dist_tag");
    expect(buildJob?.outputs?.is_prerelease).toContain("steps.release_meta.outputs.is_prerelease");

    const buildSteps = buildJob?.steps ?? [];
    const checkoutStep = buildSteps.find((step) => step.uses?.startsWith("actions/checkout"));
    expect(checkoutStep?.with?.["persist-credentials"]).toBe(false);

    const buildNodeStep = buildSteps.find((step) => step.uses?.startsWith("actions/setup-node"));
    expect(buildNodeStep?.with?.["node-version"]).toBe(24);
    expect(buildNodeStep?.with?.cache).toBe("npm");
    expect(buildNodeStep?.with?.["registry-url"]).toBeUndefined();

    const setupBunIdx = buildSteps.findIndex((step) =>
      Boolean(step.uses?.startsWith("oven-sh/setup-bun")),
    );
    const ciIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm ci");
    const tagIdx = buildSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("GITHUB_REF_NAME") &&
          step.run?.includes("package.json") &&
          step.run?.includes("npm run version:check") &&
          step.run?.includes("alpha") &&
          step.run?.includes("beta") &&
          step.run?.includes("rc") &&
          step.run?.includes("canary") &&
          step.run?.includes("next") &&
          step.run?.includes("dev") &&
          step.run?.includes("nightly"),
      ),
    );
    const typecheckIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run typecheck");
    const lintIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run lint");
    const buildIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run build");
    const themesIdx = buildSteps.findIndex(
      (step) => step.run?.trim() === "npm run build:check-themes",
    );
    const testIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run test");
    const bunTestIdx = buildSteps.findIndex(
      (step) => step.run?.trim() === "bun --bun run test:bun",
    );
    const verifyIdx = buildSteps.findIndex(
      (step) => step.run?.trim() === "npm run verify:package -- --bun",
    );
    const packIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm pack");
    const assetsIdx = buildSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("cp ") &&
          step.run?.includes("pelen-themes.css") &&
          step.run?.includes("sha256sum") &&
          step.run?.includes("SHA256SUMS"),
      ),
    );
    const uploadIdx = buildSteps.findIndex((step) =>
      Boolean(
        step.uses?.startsWith("actions/upload-artifact") &&
          step.with?.name === "release-assets" &&
          step.with?.["if-no-files-found"] === "error",
      ),
    );

    expect(setupBunIdx, "expected oven-sh/setup-bun in build job").toBeGreaterThanOrEqual(0);
    expect(ciIdx, "expected npm ci in build job").toBeGreaterThan(setupBunIdx);
    expect(
      tagIdx,
      "expected tag/version check with safe prerelease allowlist after npm ci",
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
    expect(packIdx, "expected npm pack after verify:package").toBeGreaterThan(verifyIdx);
    expect(
      assetsIdx,
      "expected asset prep copying pelen-themes.css and creating SHA256SUMS after npm pack",
    ).toBeGreaterThan(packIdx);
    expect(
      uploadIdx,
      "expected actions/upload-artifact@v4 uploading release-assets after asset prep",
    ).toBeGreaterThan(assetsIdx);

    const publishJob = release.jobs?.publish;
    expect(publishJob, "expected a publish job").toBeDefined();
    expect(publishJob?.concurrency).toEqual({
      group: "release-publish",
      "cancel-in-progress": false,
    });
    expect(publishJob?.concurrency?.group).not.toContain("github.ref");
    const publishNeeds = publishJob?.needs;
    expect(
      Array.isArray(publishNeeds) ? publishNeeds.includes("build") : publishNeeds === "build",
      "expected publish job to need build job",
    ).toBe(true);
    expect(publishJob?.permissions?.contents).toBe("write");
    expect(publishJob?.permissions?.["id-token"]).toBe("write");

    const publishSteps = publishJob?.steps ?? [];
    expect(
      publishSteps.some((step) => step.uses?.startsWith("actions/checkout")),
      "publish job must not checkout repository",
    ).toBe(false);
    expect(
      publishSteps.some((step) => step.run?.trim() === "npm ci"),
      "publish job must not run npm ci",
    ).toBe(false);

    const publishNodeStep = publishSteps.find((step) =>
      step.uses?.startsWith("actions/setup-node"),
    );
    expect(publishNodeStep?.with?.["node-version"]).toBe(24);
    expect(
      publishNodeStep?.with?.["registry-url"],
      "publish job setup-node must NOT set registry-url (breaks npm OIDC Trusted Publishing)",
    ).toBeUndefined();

    const downloadIdx = publishSteps.findIndex((step) =>
      Boolean(
        step.uses?.startsWith("actions/download-artifact") &&
          step.with?.name === "release-assets",
      ),
    );
    const npmVersionIdx = publishSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("11.5.1") &&
          step.run?.includes("npm@11") &&
          step.run?.includes("npm --version"),
      ),
    );
    const publishIdx = publishSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("https://registry.npmjs.org") &&
          step.run?.includes("@pelen/kit") &&
          step.run?.includes("dist-tags.latest") &&
          step.run?.includes("release-") &&
          step.run?.includes("pelen-kit-") &&
          step.run?.includes(".tgz") &&
          step.run?.includes("--provenance") &&
          step.run?.includes("--access") &&
          step.run?.includes("--ignore-scripts"),
      ),
    );
    const releaseIdx = publishSteps.findIndex((step) =>
      Boolean(
        step.run?.includes("isDraft,assets") &&
          step.run?.includes("release") &&
          step.run?.includes("create") &&
          step.run?.includes("upload") &&
          step.run?.includes("--clobber") &&
          step.run?.includes("edit") &&
          step.run?.includes("--draft=false") &&
          step.run?.includes("--prerelease") &&
          step.run?.includes("pelen-kit-") &&
          step.run?.includes("pelen-themes.css") &&
          step.run?.includes("SHA256SUMS"),
      ),
    );

    expect(downloadIdx, "expected download-artifact in publish job").toBeGreaterThanOrEqual(0);
    expect(
      npmVersionIdx,
      "expected npm >= 11.5.1 check after download-artifact",
    ).toBeGreaterThan(downloadIdx);
    expect(
      publishIdx,
      "expected idempotent npm publish of packed tarball with latest downgrade guard",
    ).toBeGreaterThan(npmVersionIdx);
    expect(
      releaseIdx,
      "expected idempotent GitHub release create/upload/edit step after npm publish",
    ).toBeGreaterThan(publishIdx);
  });

  it("documents every public entry point and the pelen setup path", () => {
    const readme = readRepoFile("README.md");

    includesAll(readme, [
      "@pelen/kit/ai",
      "@pelen/kit/themes",
      "@pelen/kit/themes/themes.css",
      "@pelen/kit/themes/tailwind.css",
      "@pelen/kit/chat",
      "@pelen/kit/chat/server",
      "@pelen/kit/system",
      "@pelen/kit/system/server",
      "@pelen/kit/eval",
      "@pelen/kit/eval/server",
      "@pelen/kit/rpc",
      "@pelen/kit/rpc/server",
      "@pelen/kit/ui",
      "@pelen/kit/ui/tailwind.css",
      "@pelen/kit/skills",
      "pelen-eval",
      "createEvalTrpcRouter",
      "<EvalLab>",
      "npm install @pelen/kit",
      '@import "@pelen/kit/themes/tailwind.css"',
      "https://img.shields.io/npm/v/@pelen/kit",
      "https://www.npmjs.com/package/@pelen/kit",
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
