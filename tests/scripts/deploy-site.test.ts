import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scriptPath = resolve(repoRoot, "scripts/deploy-site.mjs");
const scriptUrl = pathToFileURL(scriptPath).href;

interface DeploySiteModule {
  DEFAULT_PAGES_PROJECT: string;
  DEFAULT_SITE_URL: string;
  REQUIRED_DIST_FILES: readonly string[];
  parseDeployArgs: (
    argv: string[],
    env?: Record<string, string | undefined>,
  ) => {
    project: string;
    branch: string | undefined;
    production: boolean;
    force: boolean;
    skipBuild: boolean;
    dryRun: boolean;
    help: boolean;
  };
  resolveDeployTarget: (
    options: { production?: boolean; branch?: string; force?: boolean },
    git: {
      currentBranch: string | undefined;
      headSha: string | undefined;
      originMainSha: string | undefined;
      dirty: boolean;
    },
  ) => { branch: string; production: boolean };
  buildWranglerArgs: (options: {
    distDir: string;
    project: string;
    branch: string;
    commitHash?: string;
    commitDirty?: boolean;
  }) => string[];
  assertDistReady: (distDir: string) => void;
}

async function loadDeploySiteModule(): Promise<DeploySiteModule> {
  return (await import(scriptUrl)) as DeploySiteModule;
}

describe("scripts/deploy-site.mjs", () => {
  it("exports defaults and required dist files", async () => {
    const mod = await loadDeploySiteModule();

    expect(mod.DEFAULT_PAGES_PROJECT).toBe("pelen");
    expect(mod.DEFAULT_SITE_URL).toBe("https://pelen.dev/");
    expect(mod.REQUIRED_DIST_FILES).toEqual([
      "index.html",
      "404.html",
      "_headers",
      "llms.txt",
      "llms-full.txt",
      "robots.txt",
      "sitemap.xml",
    ]);
  });

  it("parses deploy flags, env defaults, and --production branch override", async () => {
    const { parseDeployArgs } = await loadDeploySiteModule();

    expect(parseDeployArgs([], {})).toEqual({
      project: "pelen",
      branch: undefined,
      production: false,
      force: false,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(parseDeployArgs([], { CLOUDFLARE_PAGES_PROJECT: "pelen-docs" })).toEqual({
      project: "pelen-docs",
      branch: undefined,
      production: false,
      force: false,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(
      parseDeployArgs(
        ["--project", "my-site-1", "--branch", "feat/preview", "--skip-build", "--dry-run"],
        { CLOUDFLARE_PAGES_PROJECT: "ignored-env" },
      ),
    ).toEqual({
      project: "my-site-1",
      branch: "feat/preview",
      production: false,
      force: false,
      skipBuild: true,
      dryRun: true,
      help: false,
    });

    expect(parseDeployArgs(["--project=pelen-2", "--branch=staging"], {})).toEqual({
      project: "pelen-2",
      branch: "staging",
      production: false,
      force: false,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(parseDeployArgs(["--production"], {})).toEqual({
      project: "pelen",
      branch: "main",
      production: true,
      force: false,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(parseDeployArgs(["--branch", "feat/other", "--production"], {})).toEqual({
      project: "pelen",
      branch: "main",
      production: true,
      force: false,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(parseDeployArgs(["--production", "--branch=feat/other"], {})).toEqual({
      project: "pelen",
      branch: "main",
      production: true,
      force: false,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(parseDeployArgs(["--force"], {})).toEqual({
      project: "pelen",
      branch: undefined,
      production: false,
      force: true,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(parseDeployArgs(["--force", "--production"], {})).toEqual({
      project: "pelen",
      branch: "main",
      production: true,
      force: true,
      skipBuild: false,
      dryRun: false,
      help: false,
    });

    expect(parseDeployArgs([], {}).force).toBe(false);

    expect(parseDeployArgs(["--help"], {}).help).toBe(true);
    expect(parseDeployArgs(["-h"], {}).help).toBe(true);
  });

  it("validates project names and rejects missing values or unknown flags", async () => {
    const { parseDeployArgs } = await loadDeploySiteModule();

    for (const invalidProject of ["Pelen", "-pelen", "pelen_site", "pelen/site", "pelen site", ""]) {
      expect(
        () => parseDeployArgs([`--project=${invalidProject}`], {}),
        `expected invalid project ${JSON.stringify(invalidProject)} to throw`,
      ).toThrow(/project/i);
    }

    expect(() => parseDeployArgs([], { CLOUDFLARE_PAGES_PROJECT: "Bad_Project" })).toThrow(
      /project/i,
    );
    expect(() => parseDeployArgs(["--project"], {})).toThrow(/--project/);
    expect(() => parseDeployArgs(["--project", "--dry-run"], {})).toThrow(/--project/);
    expect(() => parseDeployArgs(["--branch"], {})).toThrow(/--branch/);
    expect(() => parseDeployArgs(["--branch="], {})).toThrow(/--branch/);
    expect(() => parseDeployArgs(["--branch", "--dry-run"], {})).toThrow(/--branch/);
    expect(() => parseDeployArgs(["--unknown"], {})).toThrow(/unknown/i);
    expect(() => parseDeployArgs(["positional"], {})).toThrow(/unknown|unexpected/i);
  });

  it("resolves a production deploy only from a clean main that matches origin/main", async () => {
    const { resolveDeployTarget } = await loadDeploySiteModule();

    const headSha = "1".repeat(40);
    const originMainSha = headSha;
    const cleanMain = { currentBranch: "main", headSha, originMainSha, dirty: false };

    expect(resolveDeployTarget({ production: true }, cleanMain)).toEqual({
      branch: "main",
      production: true,
    });
  });

  it("refuses a production deploy from a non-main branch, a dirty tree, or a stale/unknown origin/main", async () => {
    const { resolveDeployTarget } = await loadDeploySiteModule();

    const headSha = "1".repeat(40);
    const originMainSha = headSha;
    const cleanMain = { currentBranch: "main", headSha, originMainSha, dirty: false };

    expect(() =>
      resolveDeployTarget({ production: true }, { ...cleanMain, currentBranch: "feat/x" }),
    ).toThrow(/main/i);
    expect(() =>
      resolveDeployTarget({ production: true }, { ...cleanMain, dirty: true }),
    ).toThrow(/dirty|uncommitted|clean|changes/i);
    expect(() =>
      resolveDeployTarget({ production: true }, {
        ...cleanMain,
        headSha: "2".repeat(40),
        originMainSha: "3".repeat(40),
      }),
    ).toThrow(/origin\/main|origin|head|sha|match|sync|behind|fetch|latest/i);
    expect(() =>
      resolveDeployTarget({ production: true }, { ...cleanMain, originMainSha: undefined }),
    ).toThrow(/origin\/main|origin|sha|unknown|fetch/i);

    for (const unsafeGit of [
      { ...cleanMain, currentBranch: "feat/x" },
      { ...cleanMain, dirty: true },
      { ...cleanMain, headSha: "2".repeat(40), originMainSha: "3".repeat(40) },
      { ...cleanMain, originMainSha: undefined },
    ]) {
      expect(
        resolveDeployTarget({ production: true, force: true }, unsafeGit),
        `--force must deploy production anyway from ${JSON.stringify(unsafeGit)}`,
      ).toEqual({ branch: "main", production: true });
    }
  });

  it("never treats main as an implicit production deploy without --production", async () => {
    const { resolveDeployTarget } = await loadDeploySiteModule();

    const headSha = "1".repeat(40);
    const cleanMain = { currentBranch: "main", headSha, originMainSha: headSha, dirty: false };

    expect(() => resolveDeployTarget({ branch: "main" }, cleanMain)).toThrow(/--production|production/i);
    expect(() => resolveDeployTarget({}, cleanMain)).toThrow(/--production|production/i);
    expect(() =>
      resolveDeployTarget({ branch: "main" }, { ...cleanMain, currentBranch: "feat/x" }),
    ).toThrow(/--production|production/i);
  });

  it("resolves preview deploys from an explicit branch or the current branch", async () => {
    const { resolveDeployTarget } = await loadDeploySiteModule();

    const headSha = "1".repeat(40);
    const git = { currentBranch: "feat/y", headSha, originMainSha: "2".repeat(40), dirty: true };

    expect(resolveDeployTarget({ branch: "feat-x" }, git)).toEqual({
      branch: "feat-x",
      production: false,
    });
    expect(resolveDeployTarget({}, git)).toEqual({ branch: "feat/y", production: false });
  });

  it("falls back to a detached-<sha> branch when HEAD is detached, and refuses without a sha", async () => {
    const { resolveDeployTarget } = await loadDeploySiteModule();

    const git = {
      currentBranch: undefined,
      headSha: "abcdef1234567",
      originMainSha: "abcdef1234567",
      dirty: false,
    };

    expect(resolveDeployTarget({}, git)).toEqual({
      branch: "detached-abcdef1",
      production: false,
    });
    expect(() => resolveDeployTarget({}, { ...git, headSha: undefined })).toThrow(
      /detached|branch|sha|HEAD/i,
    );
  });

  it("builds shell-free Wrangler CLI arguments with and without commit hash", async () => {
    const { buildWranglerArgs } = await loadDeploySiteModule();
    expect(
      buildWranglerArgs({
        distDir: "/tmp/site/dist",
        project: "pelen",
        branch: "main",
        commitHash: "abc1234",
        commitDirty: true,
      }),
    ).toEqual([
      "--yes",
      "wrangler@4",
      "pages",
      "deploy",
      "/tmp/site/dist",
      "--project-name",
      "pelen",
      "--branch",
      "main",
      "--commit-hash",
      "abc1234",
      "--commit-dirty",
      "true",
    ]);

    expect(
      buildWranglerArgs({
        distDir: "/tmp/site/dist",
        project: "pelen-staging",
        branch: "preview",
        commitDirty: false,
      }),
    ).toEqual([
      "--yes",
      "wrangler@4",
      "pages",
      "deploy",
      "/tmp/site/dist",
      "--project-name",
      "pelen-staging",
      "--branch",
      "preview",
      "--commit-dirty",
      "false",
    ]);
  });

  it("verifies required dist files in assertDistReady", async () => {
    const { REQUIRED_DIST_FILES, assertDistReady } = await loadDeploySiteModule();

    const dir = mkdtempSync(join(tmpdir(), "pelen-deploy-site-"));
    try {
      expect(() => assertDistReady(join(dir, "missing-dir"))).toThrow(/site\/dist|missing/i);

      for (const file of REQUIRED_DIST_FILES.slice(0, -1)) {
        writeFileSync(join(dir, file), "ok\n", "utf8");
      }
      expect(() => assertDistReady(dir)).toThrow(/sitemap\.xml/);

      writeFileSync(join(dir, REQUIRED_DIST_FILES[REQUIRED_DIST_FILES.length - 1]!), "ok\n", "utf8");
      expect(() => assertDistReady(dir)).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports CLI --help and rejects unknown CLI flags with non-zero exit", () => {
    const helpResult = spawnSync(process.execPath, [scriptPath, "--help"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(helpResult.status).toBe(0);
    expect(helpResult.stdout).toContain("--project");
    expect(helpResult.stdout).toContain("--branch");
    expect(helpResult.stdout).toContain("--production");
    expect(helpResult.stdout).toContain("--skip-build");
    expect(helpResult.stdout).toContain("--dry-run");

    const badFlagResult = spawnSync(process.execPath, [scriptPath, "--nope"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(badFlagResult.status).not.toBe(0);
    expect(badFlagResult.stderr).toContain("--nope");
  });
});
