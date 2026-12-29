import { existsSync, readFileSync } from "node:fs";
import { dirname as dirnameOf, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { matchesAnyGlob } from "../scripts/lib/docs-sync/index.mjs";
import { ENTRY_POINTS } from "../scripts/lib/entry-points.mjs";

interface WorkflowDefaults {
  run?: {
    "working-directory"?: string;
    shell?: string;
  };
}

interface WorkflowStep {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  "working-directory"?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  "continue-on-error"?: boolean | string;
}

interface WorkflowConcurrency {
  group?: string;
  "cancel-in-progress"?: boolean | string;
}

interface WorkflowJob {
  "timeout-minutes"?: number;
  "continue-on-error"?: boolean | string;
  name?: string;
  if?: string;
  needs?: string | string[];
  "runs-on"?: string;
  env?: Record<string, string>;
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
      paths?: string[];
      tags?: string[];
    };
    pull_request?: {
      branches?: string[];
      paths?: string[];
    };
    workflow_dispatch?: unknown;
    schedule?: { cron?: string }[];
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
      "npm run typecheck:no-build",
      "npm run lint",
      "npm run build",
      "npm run build:check-themes",
      "npm run docs:check -- --format github && npm run docs:coverage -- --strict",
      "npm run test:coverage:no-build",
      "npm run verify:package:no-build -- --runtimes=edge --require-runtimes",
      "npm run site:build",
      "npm pack --dry-run",
      "bun --bun run typecheck:no-build",
      "bun --bun run build",
      "bun --bun run test:bun:no-build",
      "npm run verify:package:no-build -- --runtimes=bun --require-runtimes",
      "npm run test:deno:no-build",
      "npm run verify:package:no-build -- --runtimes=deno --require-runtimes --runtime-only",
    ]) {
      expect(allRuns, `expected CI workflow to run ${JSON.stringify(command)}`).toContain(command);
    }
    expect(ci.jobs?.node?.strategy?.matrix?.["node-version"]).toEqual([22, 24]);
    expect(
      (ci.jobs?.node?.steps ?? []).some(
        (step) => step.run?.trim() === "npm run verify:package:no-build -- --runtimes=edge --require-runtimes",
      ),
      "expected the node job to run the edge Runtime consumer check",
    ).toBe(true);

    const nodeSteps = ci.jobs?.node?.steps ?? [];
    const docsCommand = "npm run docs:check -- --format github && npm run docs:coverage -- --strict";
    const docsStep = nodeSteps.find((step) => step.run?.trim() === docsCommand);
    expect(docsStep, "expected one chained docs:check + docs:coverage step in ci.yml").toBeDefined();
    expect(docsStep?.if).toBe("matrix.node-version == 24");
    const runIdx = (cmd: string) => nodeSteps.findIndex((step) => step.run?.trim() === cmd);
    expect(runIdx(docsCommand)).toBeGreaterThan(runIdx("npm run build:check-themes"));
    expect(runIdx(docsCommand)).toBeLessThan(runIdx("npm run test:coverage:no-build"));
    expect(
      nodeSteps.filter((step) => step.run?.trim() === "npm run docs:coverage -- --strict"),
      "expected no standalone docs:coverage step: it is chained into the docs:check step",
    ).toEqual([]);

    expect(runIdx("npm run guard"), "expected the node job to run static guardrails").toBeGreaterThanOrEqual(0);
    const siteBundleGuardIdx = nodeSteps.findIndex(
      (step) => step.run?.trim() === "npm run guard:bundle -- --bundle site/dist",
    );
    expect(
      siteBundleGuardIdx,
      "expected the node job to verify the built docs site bundle after site:build",
    ).toBeGreaterThan(runIdx("npm run site:build"));

    expect(
      ci.defaults?.run?.["working-directory"],
      "expected CI workflow not to set workflow-level default working-directory",
    ).toBeUndefined();

    const siteBuildStep = (ci.jobs?.node?.steps ?? []).find(
      (step) => step.run?.trim() === "npm run site:build",
    );
    expect(siteBuildStep, "expected Build docs site step in ci.yml").toBeDefined();
    expect(siteBuildStep?.env?.PELEN_BASE).not.toBe("/pelen/");
    expect(siteBuildStep?.env?.PELEN_BASE ?? "/").toBe("/");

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
    const demoGuardIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run guard" && step["working-directory"] === undefined,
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
    const demoBuildIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run build" && step["working-directory"] === "demo",
    );
    const demoBundleGuardIdx = demoSteps.findIndex(
      (step) =>
        step.run?.trim() ===
        "npm run guard:bundle -- --bundle demo/dist --canary pelen-canary-demo-secret-v1",
    );

    expect(rootCiIdx, "expected root npm ci in demo job").toBeGreaterThanOrEqual(0);
    expect(rootBuildIdx, "expected root npm run build after root npm ci").toBeGreaterThan(
      rootCiIdx,
    );
    expect(rootPackIdx, "expected root npm pack after root npm run build").toBeGreaterThan(
      rootBuildIdx,
    );
    expect(demoGuardIdx, "expected root npm run guard after root npm pack").toBeGreaterThan(
      rootPackIdx,
    );
    expect(demoGuardIdx, "expected root npm run guard before demo build").toBeLessThan(demoBuildIdx);
    expect(demoCiIdx, "expected demo npm ci after root npm pack").toBeGreaterThan(rootPackIdx);
    expect(demoInstallIdx, "expected demo tarball install after demo npm ci").toBeGreaterThan(
      demoCiIdx,
    );
    expect(demoTypecheckIdx, "expected demo typecheck after tarball install").toBeGreaterThan(
      demoInstallIdx,
    );
    expect(demoBuildIdx, "expected demo build after demo typecheck").toBeGreaterThan(
      demoTypecheckIdx,
    );
    expect(
      demoBundleGuardIdx,
      "expected demo bundle guardrails after the canary demo build",
    ).toBeGreaterThan(demoBuildIdx);

    for (const step of demoSteps) {
      expect(step.run ?? "", "expected no demo job step to run tests").not.toMatch(
        /\bnpm\s+(?:run\s+)?test\b|\bvitest\b/,
      );
    }
    expect(
      JSON.stringify(demoJob),
      "expected the demo job (steps and env) not to reference secrets",
    ).not.toContain("secrets.");

    const canary = "pelen-canary-demo-secret-v1";
    const canaryKeys = [
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      "OPENCODE_API_KEY",
      "OPENCODE_GO_API_KEY",
    ];
    const envWriteIdx = demoSteps.findIndex((step) => {
      const run = step.run ?? "";
      return (
        /(?:>|tee\s+(?:-a\s+)?)\s*["']?demo\/\.env\b/.test(run) &&
        canaryKeys.every((key) => run.includes(`${key}=${canary}`))
      );
    });
    expect(
      envWriteIdx,
      "expected a demo/.env canary write step before the demo build",
    ).toBeGreaterThanOrEqual(0);
    expect(envWriteIdx).toBeLessThan(demoBuildIdx);
    const buildEnv = { ...(demoJob?.env ?? {}), ...(demoSteps[demoBuildIdx]?.env ?? {}) };
    for (const key of canaryKeys) {
      expect(buildEnv[key], `expected demo build env ${key} to be the canary`).toBe(canary);
    }
    const envRemoveIdx = demoSteps.findIndex((step) => {
      const run = step.run ?? "";
      const removesEnv = /(?:^|\s)rm\s/.test(run) && run.includes("demo/.env");
      const always = /^(?:\$\{\{\s*)?always\(\)(?:\s*\}\})?$/.test(step.if ?? "");
      return removesEnv && always;
    });
    expect(
      envRemoveIdx,
      "expected an if: always() step removing demo/.env after the demo build",
    ).toBeGreaterThan(demoBuildIdx);

    const denoSteps = ci.jobs?.deno?.steps ?? [];
    const setupDenoIdx = denoSteps.findIndex((step) => Boolean(step.uses?.startsWith("denoland/setup-deno@")));
    expect(setupDenoIdx, "expected denoland/setup-deno in the deno job").toBeGreaterThanOrEqual(0);
    expect(denoSteps[setupDenoIdx]?.with?.["deno-version"]).toBe("v2.x");
    const denoCiIdx = denoSteps.findIndex((step) => step.run?.trim() === "npm ci");
    const denoBuildIdx = denoSteps.findIndex((step) => step.run?.trim() === "npm run build");
    const denoTestIdx = denoSteps.findIndex((step) => step.run?.trim() === "npm run test:deno:no-build");
    const denoVerifyIdx = denoSteps.findIndex(
      (step) => step.run?.trim() === "npm run verify:package:no-build -- --runtimes=deno --require-runtimes --runtime-only",
    );
    expect(denoSteps.some((step) => step.uses?.startsWith("actions/setup-node"))).toBe(true);
    expect(denoCiIdx, "expected npm ci in the deno job").toBeGreaterThanOrEqual(0);
    expect(denoBuildIdx).toBeGreaterThan(denoCiIdx);
    expect(denoTestIdx).toBeGreaterThan(denoBuildIdx);
    expect(denoVerifyIdx).toBeGreaterThan(denoTestIdx);
    expect(setupDenoIdx, "expected Deno to be set up before the Deno suite runs").toBeLessThan(denoTestIdx);
    expect(
      (ci.jobs?.bun?.steps ?? []).some(
        (step) => step.run?.trim() === "npm run verify:package:no-build -- --runtimes=bun --require-runtimes",
      ),
      "expected the Bun job to run the Bun consumer check without --runtime-only",
    ).toBe(true);
    expect(
      (ci.jobs?.bun?.steps ?? []).some((step) => step.run?.includes("--runtime-only")),
      "expected the Bun job to keep the bare and server Bun smokes (no --runtime-only)",
    ).toBe(false);
  });

  it("runs the @pelen/kit/testing conformance cases on Bun and Deno in a dedicated CI job", () => {
    const job = readWorkflow(".github/workflows/ci.yml").jobs?.["testing-runtimes"];
    expect(job, "expected a testing-runtimes job in ci.yml").toBeDefined();
    expect(job?.["timeout-minutes"]).toBe(30);
    const steps = job?.steps ?? [];
    expect(steps.map((step) => step.uses?.split("@")[0])).toEqual(
      expect.arrayContaining(["actions/checkout", "actions/setup-node", "oven-sh/setup-bun", "denoland/setup-deno"]),
    );
    expect(steps.find((step) => step.uses?.startsWith("denoland/setup-deno@"))?.with?.["deno-version"]).toBe("v2.x");
    const runs = steps.map((step) => step.run?.trim() ?? "");
    expect(runs).toContain("npm ci");
    expect(runs.indexOf("npm run test:runtimes")).toBeGreaterThan(runs.indexOf("npm ci"));
    const pkg = JSON.parse(readRepoFile("package.json")) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.["test:runtimes"]).toBe(
      "npm run build && bun test ./tests/runtimes/bun.runtime.test.mjs && deno test --no-check --no-prompt tests/runtimes/deno.runtime.test.mjs",
    );
  });

  it("scaffolds the Starter App from the packed tarball under node, bun and deno without secrets", () => {
    const ci = readWorkflow(".github/workflows/ci.yml");
    const job = ci.jobs?.scaffold;
    expect(job, "expected a scaffold job").toBeDefined();
    expect(job?.["timeout-minutes"]).toBe(15);
    expect(job?.strategy?.matrix?.runtime).toEqual(["node", "bun", "deno"]);
    expect(job?.strategy?.["fail-fast"]).toBe(false);
    expect(JSON.stringify(job)).not.toContain("secrets.");

    const steps = job?.steps ?? [];
    const idx = (run: string) => steps.findIndex((step) => step.run?.trim() === run);
    const smokeIdx = steps.findIndex((step) =>
      step.run
        ?.trim()
        .startsWith(
          "node scripts/smoke-scaffold.mjs --runtime ${{ matrix.runtime }} --tarball ",
        ),
    );

    expect(idx("npm ci"), "expected npm ci in scaffold job").toBeGreaterThanOrEqual(0);
    expect(idx("npm run build"), "expected npm run build after npm ci").toBeGreaterThan(
      idx("npm ci"),
    );
    expect(idx("npm pack"), "expected npm pack after npm run build").toBeGreaterThan(
      idx("npm run build"),
    );
    expect(
      smokeIdx,
      "expected smoke-scaffold step after npm pack",
    ).toBeGreaterThan(idx("npm pack"));
    expect(
      steps.find((step) => step.uses?.startsWith("oven-sh/setup-bun"))?.if,
      "expected setup-bun gated to the bun matrix leg",
    ).toBe("matrix.runtime == 'bun'");
    expect(
      steps.find((step) => step.uses?.startsWith("denoland/setup-deno"))?.if,
      "expected setup-deno gated to the deno matrix leg",
    ).toBe("matrix.runtime == 'deno'");
  });

  it("builds on site-affecting PRs/pushes and deploys Cloudflare Pages strictly from main with zero PR secret access", () => {
    const pages = readWorkflow(".github/workflows/pages.yml");
    const expectedPaths = [
      "site/**",
      "skills/**",
      "src/**",
      "scripts/extract-api.mjs",
      "scripts/site-postbuild.mjs",
      "scripts/build-*.mjs",
      "scripts/lib/**",
      "scripts/deploy-site.mjs",
      "package.json",
      "tsconfig*.json",
      "package-lock.json",
      ".github/workflows/pages.yml",
    ];
    const sortedPaths = (paths: string[] | undefined) => [...(paths ?? [])].sort();

    expect(pages.on?.push?.branches).toEqual(["main"]);
    expect(sortedPaths(pages.on?.push?.paths)).toEqual(sortedPaths(expectedPaths));
    expect(pages.on?.pull_request?.branches).toEqual(["main"]);
    expect(sortedPaths(pages.on?.pull_request?.paths)).toEqual(sortedPaths(expectedPaths));
    expect(pages.on).toHaveProperty("workflow_dispatch");

    expect(pages.permissions?.contents).toBe("read");
    expect(pages.permissions?.deployments).toBeUndefined();
    expect(pages.permissions?.pages).toBeUndefined();
    expect(pages.permissions?.["id-token"]).toBeUndefined();

    expect(pages.concurrency?.group).toBe(
      "cloudflare-pages-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || 'production' }}",
    );
    expect(pages.concurrency?.["cancel-in-progress"]).toBe(
      "${{ github.event_name == 'pull_request' }}",
    );

    const buildJob = pages.jobs?.build;
    expect(buildJob, "expected a build job").toBeDefined();
    expect(buildJob?.permissions?.deployments).not.toBe("write");
    expect(buildJob?.permissions?.pages).toBeUndefined();
    expect(buildJob?.permissions?.["id-token"]).toBeUndefined();

    const buildSteps = buildJob?.steps ?? [];
    expect(
      JSON.stringify(buildSteps),
      "build job must not reference secrets",
    ).not.toContain("secrets.");
    const checkoutStep = buildSteps.find((step) => step.uses?.startsWith("actions/checkout"));
    expect(checkoutStep?.with?.["persist-credentials"]).toBe(false);

    const ciIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm ci");
    const buildIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run build");
    const docsIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run docs:check -- --format github");
    const siteBuildIdx = buildSteps.findIndex(
      (step) =>
        step.run?.trim() === "npm run site:build" &&
        step.env?.PELEN_BASE === "/" &&
        step.env?.PELEN_SITE_URL === "https://pelen.dev/",
    );
    const uploadIdx = buildSteps.findIndex((step) =>
      Boolean(
        step.uses?.startsWith("actions/upload-artifact") &&
          step.with?.name === "site-dist" &&
          step.with?.path === "site/dist" &&
          step.with?.["if-no-files-found"] === "error" &&
          step.with?.["retention-days"] === 1,
      ),
    );

    expect(ciIdx, "expected npm ci in pages build job").toBeGreaterThanOrEqual(0);
    expect(buildIdx, "expected npm run build after npm ci").toBeGreaterThan(ciIdx);
    expect(docsIdx, "expected docs:check after building the package").toBeGreaterThan(buildIdx);
    expect(
      siteBuildIdx,
      "expected npm run site:build with PELEN_BASE=/ and PELEN_SITE_URL=https://pelen.dev/ after docs:check",
    ).toBeGreaterThan(docsIdx);
    expect(
      uploadIdx,
      "expected actions/upload-artifact uploading site-dist from site/dist with if-no-files-found=error",
    ).toBeGreaterThan(siteBuildIdx);

    const deployJob = pages.jobs?.deploy;
    expect(deployJob, "expected a deploy job").toBeDefined();
    const deployNeeds = deployJob?.needs;
    expect(
      Array.isArray(deployNeeds) ? deployNeeds.includes("build") : deployNeeds === "build",
      "expected deploy job to need build job",
    ).toBe(true);
    expect(deployJob?.if).toBe(
      "(github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main'",
    );
    expect(deployJob?.if).not.toContain("pull_request");
    expect(deployJob?.permissions?.contents).toBe("read");
    expect(deployJob?.permissions?.deployments).toBe("write");

    expect(deployJob?.environment).toEqual({
      name: "cloudflare-pages",
      url: "https://pelen.dev",
    });

    const deploySteps = deployJob?.steps ?? [];
    expect(
      deploySteps.some((step) => step.uses?.startsWith("actions/checkout")),
      "deploy job must not checkout repository",
    ).toBe(false);
    expect(
      deploySteps.some((step) => step.run?.trim() === "npm ci"),
      "deploy job must not run npm ci",
    ).toBe(false);

    const downloadIdx = deploySteps.findIndex((step) =>
      Boolean(
        step.uses?.startsWith("actions/download-artifact") &&
          step.with?.name === "site-dist" &&
          step.with?.path === "site/dist",
      ),
    );
    const authIdx = deploySteps.findIndex((step) => step.id === "cloudflare_auth");
    const wranglerIdx = deploySteps.findIndex((step) =>
      Boolean(step.uses?.startsWith("cloudflare/wrangler-action@")),
    );

    expect(
      downloadIdx,
      "expected actions/download-artifact downloading site-dist into site/dist",
    ).toBeGreaterThanOrEqual(0);
    expect(authIdx, "expected cloudflare_auth preflight step after download-artifact").toBeGreaterThan(
      downloadIdx,
    );
    expect(
      wranglerIdx,
      "expected cloudflare/wrangler-action after cloudflare_auth preflight step",
    ).toBeGreaterThan(authIdx);

    const authStep = deploySteps[authIdx];
    expect(authStep?.env?.CLOUDFLARE_API_TOKEN).toContain("secrets.CLOUDFLARE_API_TOKEN");
    expect(authStep?.env?.CLOUDFLARE_ACCOUNT_ID).toContain("secrets.CLOUDFLARE_ACCOUNT_ID");
    expect(authStep?.run).toContain("configured=true");
    expect(authStep?.run).toContain(
      "::error::Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID in the cloudflare-pages environment.",
    );
    expect(authStep?.run).toContain("exit 1");

    expect(deploySteps[wranglerIdx]?.if).toBe("steps.cloudflare_auth.outputs.configured == 'true'");

    const wranglerWith = deploySteps[wranglerIdx]?.with;
    expect(String(wranglerWith?.apiToken ?? "")).toContain("secrets.CLOUDFLARE_API_TOKEN");
    expect(String(wranglerWith?.accountId ?? "")).toContain("secrets.CLOUDFLARE_ACCOUNT_ID");
    expect(String(wranglerWith?.gitHubToken ?? "")).toContain("secrets.GITHUB_TOKEN");

    const command = String(wranglerWith?.command ?? "");
    expect(command).toBe(
      "pages deploy site/dist --project-name=${{ vars.CLOUDFLARE_PAGES_PROJECT || 'pelen' }} --branch=main --commit-hash=${{ github.sha }} --commit-dirty=true",
    );
    expect(command).not.toContain("github.head_ref");
  });

  it("keeps verify-package.mjs and deploy-site.mjs completely shell-free and avoids stale-cache --prefer-offline installs", () => {
    const verifyScript = readRepoFile("scripts/verify-package.mjs");

    expect(verifyScript).not.toMatch(/\bshell\s*:/);
    expect(verifyScript).not.toContain(".cmd");
    expect(verifyScript).not.toContain("--prefer-offline");

    const deployScript = readRepoFile("scripts/deploy-site.mjs");

    expect(deployScript).not.toMatch(/\bshell\s*:/);
    expect(deployScript).not.toContain(".cmd");

    const smokeScript = readRepoFile("scripts/smoke-scaffold.mjs");

    expect(smokeScript).not.toMatch(/\bshell\s*:/);
    expect(smokeScript).not.toContain(".cmd");
    expect(smokeScript).toContain("PELEN_CANARY_SECRET");
    expect(smokeScript).toMatch(/await\s+assertNoCanary\(/);
    expect(smokeScript).toMatch(/await\s+fetchOk\([^)\n]*\/api\/health/);
    expect(smokeScript).not.toContain("--prefer-offline");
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
    const setupDenoIdx = buildSteps.findIndex((step) =>
      Boolean(step.uses?.startsWith("denoland/setup-deno@")),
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
    const typecheckIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run typecheck:no-build");
    const lintIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run lint");
    const buildIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run build");
    const themesIdx = buildSteps.findIndex(
      (step) => step.run?.trim() === "npm run build:check-themes",
    );
    const testIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run test:no-build");
    const bunTestIdx = buildSteps.findIndex(
      (step) => step.run?.trim() === "bun --bun run test:bun:no-build",
    );
    const denoTestIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run test:deno:no-build");
    const verifyIdx = buildSteps.findIndex(
      (step) => step.run?.trim() === "npm run verify:package:no-build -- --runtimes=bun,deno,edge --require-runtimes",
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
    expect(setupDenoIdx, "expected denoland/setup-deno in build job").toBeGreaterThan(
      setupBunIdx,
    );
    expect(buildSteps[setupDenoIdx]?.with?.["deno-version"], "expected release build to pin Deno v2.x").toBe("v2.x");
    expect(ciIdx, "expected npm ci in build job").toBeGreaterThan(setupDenoIdx);
    expect(
      tagIdx,
      "expected tag/version check with safe prerelease allowlist after npm ci",
    ).toBeGreaterThan(ciIdx);
    expect(buildIdx, "expected npm run build after tag check").toBeGreaterThan(tagIdx);
    expect(typecheckIdx, "expected typecheck:no-build after build").toBeGreaterThan(buildIdx);
    expect(lintIdx, "expected npm run lint after typecheck").toBeGreaterThan(typecheckIdx);
    expect(themesIdx, "expected npm run build:check-themes after lint").toBeGreaterThan(lintIdx);
    expect(testIdx, "expected test:no-build after theme check").toBeGreaterThan(themesIdx);
    expect(bunTestIdx, "expected test:bun:no-build after test:no-build").toBeGreaterThan(testIdx);
    expect(denoTestIdx, "expected test:deno:no-build after bun tests").toBeGreaterThan(bunTestIdx);
    expect(
      verifyIdx,
      "expected verify:package:no-build for bun, deno and edge after Deno tests",
    ).toBeGreaterThan(denoTestIdx);
    expect(packIdx, "expected npm pack after verify:package").toBeGreaterThan(verifyIdx);

    // The tarball is packed from the dist/ the steps above tested, so nothing may touch it in between.
    const record = buildSteps[buildIdx + 1]?.run ?? "";
    expect(record, "expected dist/ checksums recorded directly after Build").toMatch(/^find dist -type f .*\bsort -z\b.*\bsha256sum\b/);
    expect(record).toContain('> "$RUNNER_TEMP/dist.sha256"');
    const compare = buildSteps[packIdx - 1]?.run ?? "";
    expect(compare, "expected dist/ checksums compared directly before Pack").toMatch(/^find dist -type f .*\bsort -z\b.*\bsha256sum\b/);
    expect(compare).toContain('diff "$RUNNER_TEMP/dist.sha256" -');

    expect(
      assetsIdx,
      "expected asset prep copying pelen-themes.css and creating SHA256SUMS after npm pack",
    ).toBeGreaterThan(packIdx);
    expect(
      uploadIdx,
      "expected actions/upload-artifact uploading release-assets after asset prep",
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

  it("documents the pelen setup path (Entry Points are checked by docs:check)", () => {
    const readme = readRepoFile("README.md");

    includesAll(readme, [
      "pelen-eval",
      "createEvalTrpcRouter",
      "<EvalLab>",
      "npm install @pelen/kit",
      '@import "@pelen/kit/themes/tailwind.css"',
      "https://img.shields.io/npm/v/@pelen/kit",
      "https://www.npmjs.com/package/@pelen/kit",
      "THEME_INLINE_SCRIPT",
      "npm run site:deploy",
      "npm run demo",
      "https://pelen.dev",
      "authorize",
      "createHonoChatRoute(chatOptions)",
      "https://pelen.dev/runtimes",
      "CHANGELOG.md",
      "@pelen/kit/server",
      "createPelenServer",
      "npx @pelen/kit create my-app",
      "chatFeature",
      "PelenApiProvider",
    ]);
    expect(readme).not.toContain("nodejs_compat");
    expect(readme).toContain(`${ENTRY_POINTS.length} TypeScript/ESM Entry Points`);
    expect(readme).not.toContain("dennisloska.github.io");
    expect(readme).not.toMatch(new RegExp(String.fromCharCode(107, 101, 114, 102), "i"));

    const pkg = JSON.parse(readRepoFile("package.json")) as { homepage?: string };
    expect(pkg.homepage).toBe("https://pelen.dev");
  });

  it("declares Node, Bun and Deno engines and runtime keywords", () => {
    const pkg = JSON.parse(readRepoFile("package.json")) as {
      engines?: Record<string, string>;
      keywords?: string[];
    };

    expect(pkg.engines).toEqual({ node: ">=22.13.0", bun: ">=1.2.0", deno: ">=2.1.0" });
    expect(pkg.keywords).toEqual(
      expect.arrayContaining(["bun", "deno", "cloudflare-workers", "edge"]),
    );
  });

  it("runs only the selected demo journeys on pull requests, offline and without secrets", () => {
    const ci = readWorkflow(".github/workflows/ci.yml");
    expect(ci.permissions).toEqual({ contents: "read" });

    const job = ci.jobs?.["demo-e2e"];
    expect(job, "expected a demo-e2e job").toBeDefined();
    expect(job?.if).toBe("github.event_name == 'pull_request'");
    expect(job?.["timeout-minutes"]).toBe(30);
    expect(job?.permissions, "expected no job-level permissions on demo-e2e").toBeUndefined();
    expect(job?.["continue-on-error"], "expected demo-e2e job not to set continue-on-error").toBeUndefined();
    expect(JSON.stringify(job)).not.toMatch(/secrets\.|_API_KEY|--live|--before|--record/);

    const steps = job?.steps ?? [];
    for (const step of steps) {
      expect(step["continue-on-error"], `expected ${step.name ?? "step"} not to set continue-on-error`).toBeUndefined();
      expect(step.run ?? "", `expected ${step.name ?? "step"} not to interpolate expressions in run`).not.toContain("${{");
    }

    expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps[0]).toMatchObject({ with: { "fetch-depth": 0, "persist-credentials": false } });
    const plan = steps.findIndex((step) => step.id === "plan");
    expect(plan, "expected a plan step").toBeGreaterThanOrEqual(0);
    expect(steps[plan]?.run).toContain('node scripts/verify-matrix.mjs plan --base "HEAD^1" --surfaces >> "$GITHUB_OUTPUT"');
    // Planning needs no dependencies, so an unaffected PR stops here.
    const rest = steps.slice(plan + 1);
    expect(rest.length).toBeGreaterThan(0);
    for (const step of rest) expect(step.if, step.name).toContain("steps.plan.outputs.journeys != ''");

    const runs = rest.map((step) => step.run?.trim() ?? "");
    const npmCiIdx = runs.indexOf("npm ci");
    const installChromiumIdx = runs.indexOf("npx playwright install --with-deps --only-shell chromium");
    expect(npmCiIdx, "expected npm ci step after plan").toBeGreaterThanOrEqual(0);
    expect(installChromiumIdx, "expected Chromium install step after plan").toBeGreaterThanOrEqual(0);
    expect(npmCiIdx).toBeLessThan(installChromiumIdx);

    const runJourneys = rest.find((step) => step.name === "Run selected journeys");
    expect(runJourneys, "expected a Run selected journeys step").toBeDefined();
    expect(runJourneys?.run?.trim()).toBe(
      'npm run verify:demo -- --base "HEAD^1" --surface "$JOURNEYS" ${SHOTS:+"--shots=$SHOTS"}',
    );
    expect(runJourneys?.env).toEqual({
      JOURNEYS: "${{ steps.plan.outputs.journeys }}",
      SHOTS: "${{ steps.plan.outputs.shots }}",
    });
    expect(rest.indexOf(runJourneys!)).toBeGreaterThan(installChromiumIdx);

    const upload = rest.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
    // demo/.verify is a hidden directory: without this flag the artifact is silently empty.
    expect(upload?.with).toMatchObject({ path: "demo/.verify/runs", "include-hidden-files": true, "retention-days": 3 });
    expect(upload?.if).toContain("!cancelled()");
  });
});

const toRepoPath = (abs: string) => relative(repoRoot, abs).split("\\").join("/");
function collectSiteBuildInputs(): string[] {
  const pkg = JSON.parse(readRepoFile("package.json")) as { scripts: Record<string, string> };
  const commands = `${pkg.scripts.build} && ${pkg.scripts["site:build"]}`;
  const inputs = new Set<string>(["site/vite.config.ts", "src/index.ts", "skills/pelen/SKILL.md", "package.json", "package-lock.json"]);
  for (const m of commands.matchAll(/-p ([\w./-]+\.json)/g)) inputs.add(m[1]!);
  const queue = [...commands.matchAll(/node (scripts\/[\w./-]+\.mjs)/g)].map((m) => m[1]!);
  const seen = new Set<string>();
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    inputs.add(file);
    for (const m of readRepoFile(file).matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = toRepoPath(resolve(repoRoot, dirnameOf(file), m[1]!));
      if (target.startsWith("dist/") || !existsSync(resolve(repoRoot, target))) continue;
      if (target.endsWith(".mjs")) queue.push(target);
      else inputs.add(target);
    }
  }
  for (const m of readRepoFile("site/vite.config.ts").matchAll(/new URL\(\s*["'](\.\.\/[^"']+)["']/g)) {
    const target = toRepoPath(resolve(repoRoot, "site", m[1]!)).replace(/\/$/, "");
    if (target !== "dist" && !target.startsWith("dist/")) inputs.add(target);
  }
  return [...inputs].sort();
}
const uncovered = (inputs: string[], globs: string[]) => inputs.filter((input) => !matchesAnyGlob(input, globs));

it("pages.yml paths cover every input of `npm run build` and `npm run site:build`", () => {
  const pages = readWorkflow(".github/workflows/pages.yml");
  const inputs = collectSiteBuildInputs();
  expect(inputs).toEqual(expect.arrayContaining(["scripts/extract-api.mjs", "scripts/lib/site-docs.mjs", "scripts/site-postbuild.mjs", "tsconfig.build.json"]));
  for (const trigger of [pages.on?.push?.paths, pages.on?.pull_request?.paths]) {
    expect(uncovered(inputs, trigger ?? []), "add these to pages.yml paths (push and pull_request) and to the expected list above").toEqual([]);
  }
  // Seeded drift: dropping scripts/lib/** must be caught.
  expect(uncovered(inputs, (pages.on?.push?.paths ?? []).filter((p) => p !== "scripts/lib/**"))).toContain("scripts/lib/site-docs.mjs");
});

it("runs a weekly docs drift check on main that files a deduplicated issue with only the GitHub token", () => {
  const raw = readRepoFile(".github/workflows/docs-drift.yml");
  const wf = readWorkflow(".github/workflows/docs-drift.yml");
  expect(wf.on?.schedule).toEqual([{ cron: "17 6 * * 1" }]);
  expect(wf.on).toHaveProperty("workflow_dispatch");
  expect(wf.on?.push).toBeUndefined();
  expect(wf.on?.pull_request).toBeUndefined();
  expect(wf.permissions).toEqual({ contents: "read" });
  // Job permissions replace the workflow's, so contents: read must be repeated for the checkout.
  expect(wf.jobs?.drift?.permissions).toEqual({ contents: "read", issues: "write" });
  expect(wf.concurrency).toEqual({ group: "docs-drift", "cancel-in-progress": false });
  expect(raw).not.toMatch(/secrets\./);
  const job = wf.jobs?.drift;
  expect(job?.if).toBe("github.repository == 'DennisLoska/pelen'");
  const steps = job?.steps ?? [];
  const checkout = steps.find((s) => s.uses?.startsWith("actions/checkout@"));
  expect(checkout?.with).toMatchObject({ ref: "main", "persist-credentials": false });
  const runs = steps.map((s) => s.run?.trim() ?? "");
  const idx = (cmd: string) => runs.indexOf(cmd);
  expect(idx("npm ci")).toBeGreaterThanOrEqual(0);
  expect(idx("npm run build")).toBeGreaterThan(idx("npm ci"));
  expect(idx("npm run site:build")).toBeGreaterThan(idx("npm run build"));
  const check = steps.find((s) => s.id === "check");
  expect(check?.run?.trim()).toBe("node scripts/docs-check.mjs --json --live > docs-check.json");
  expect(check?.["continue-on-error"]).toBe(true);
  const report = steps.find((s) => s.run?.trim() === "node scripts/docs-drift-report.mjs docs-check.json");
  expect(report?.env).toEqual({ GH_TOKEN: "${{ github.token }}", GH_REPO: "${{ github.repository }}" });
  expect(steps.indexOf(report!)).toBeGreaterThan(steps.indexOf(check!));
});

it("reports docs drift even when build or site:build fails (H14)", () => {
  const wf = readWorkflow(".github/workflows/docs-drift.yml");
  const report = (wf.jobs?.drift?.steps ?? []).find(
    (s) => s.run?.trim() === "node scripts/docs-drift-report.mjs docs-check.json",
  );
  expect(report?.if).toBe("${{ !cancelled() }}");
});
