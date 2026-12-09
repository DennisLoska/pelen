// @ts-check
// Local CLI helper to build and deploy `site/dist` to Cloudflare Pages (pelen.dev)
// using Wrangler OAuth login (`npx wrangler login`) or Cloudflare env vars.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_SITE_URL } from "./extract-api.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

export { DEFAULT_SITE_URL };
export const DEFAULT_PAGES_PROJECT = "pelen";
export const REQUIRED_DIST_FILES = [
  "index.html",
  "404.html",
  "_headers",
  "llms.txt",
  "llms-full.txt",
  "robots.txt",
  "sitemap.xml",
];

/**
 * Validates a Cloudflare Pages project name.
 * @param {string} name
 * @returns {string}
 */
function validateProjectName(name) {
  if (!PROJECT_NAME_RE.test(name)) {
    throw new Error(
      `Invalid Cloudflare Pages project name ${JSON.stringify(name)}; expected lowercase alphanumeric characters and hyphens (${PROJECT_NAME_RE}).`,
    );
  }
  return name;
}

/**
 * Reads a required option value from argv.
 * @param {string[]} argv
 * @param {number} index
 * @param {string} flag
 * @returns {string}
 */
function readOptionValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("-")) {
    throw new Error(`Option ${flag} requires a non-empty value.`);
  }
  return value;
}

/**
 * Parses CLI flags for `scripts/deploy-site.mjs`.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @returns {{
 *   project: string;
 *   branch: string | undefined;
 *   production: boolean;
 *   force: boolean;
 *   skipBuild: boolean;
 *   dryRun: boolean;
 *   help: boolean;
 * }}
 */
export function parseDeployArgs(argv, env = process.env) {
  const envProject = env.CLOUDFLARE_PAGES_PROJECT?.trim();
  let project = envProject || DEFAULT_PAGES_PROJECT;
  /** @type {string | undefined} */
  let branch;
  let production = false;
  let force = false;
  let skipBuild = false;
  let dryRun = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;

    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--production") {
      production = true;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--skip-build") {
      skipBuild = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--project") {
      project = readOptionValue(argv, i, "--project");
      i += 1;
    } else if (arg.startsWith("--project=")) {
      const value = arg.slice("--project=".length);
      if (value === "") {
        throw new Error("Option --project requires a non-empty value.");
      }
      project = value;
    } else if (arg === "--branch") {
      branch = readOptionValue(argv, i, "--branch");
      i += 1;
    } else if (arg.startsWith("--branch=")) {
      const value = arg.slice("--branch=".length);
      if (value === "") {
        throw new Error("Option --branch requires a non-empty value.");
      }
      branch = value;
    } else {
      throw new Error(`Unknown argument: ${arg}. Run with --help for usage.`);
    }
  }

  validateProjectName(project);

  return {
    project,
    branch: production ? "main" : branch,
    production,
    force,
    skipBuild,
    dryRun,
    help,
  };
}

/**
 * Git facts used to decide where a deploy may go.
 * @typedef {{
 *   currentBranch: string | undefined;
 *   headSha: string | undefined;
 *   originMainSha: string | undefined;
 *   dirty: boolean;
 * }} DeployGitState
 */

/**
 * Lists every reason the working copy is not safe to deploy to production (empty when safe).
 * Production requires a clean `main` checkout whose HEAD matches the latest known `origin/main`.
 * @param {DeployGitState} git
 * @returns {string[]}
 */
export function productionDeployProblems(git) {
  /** @type {string[]} */
  const problems = [];
  if (git.currentBranch !== "main") {
    problems.push(
      `current branch is ${git.currentBranch ? JSON.stringify(git.currentBranch) : "a detached HEAD"}; production deploys must run from main`,
    );
  }
  if (git.dirty) {
    problems.push("working tree has uncommitted changes; production deploys require a clean tree");
  }
  if (!git.originMainSha) {
    problems.push("origin/main sha is unknown (fetch failed or no origin remote); cannot confirm HEAD is the latest main");
  } else if (git.headSha !== git.originMainSha) {
    problems.push(
      `HEAD (${git.headSha ? git.headSha.slice(0, 7) : "unknown"}) does not match origin/main (${git.originMainSha.slice(0, 7)}); pull or push main so they are in sync`,
    );
  }
  return problems;
}

/**
 * Resolves the Cloudflare Pages deployment target, refusing unsafe combinations.
 * - Production deploys happen only with `--production` from a clean `main` matching `origin/main`
 *   (bypassable only with `--force`).
 * - Without `--production`, `main` is never targeted (explicitly or implicitly); deploys are previews of
 *   the explicit `--branch`, else the current branch, else `detached-<sha7>` for a detached HEAD.
 * @param {{ production?: boolean; branch?: string; force?: boolean }} options
 * @param {DeployGitState} git
 * @returns {{ branch: string; production: boolean }}
 */
export function resolveDeployTarget(options, git) {
  if (options.production) {
    const problems = productionDeployProblems(git);
    if (problems.length > 0 && !options.force) {
      throw new Error(
        `Refusing production deploy: ${problems.join("; ")}. Re-run with --force to override (not recommended).`,
      );
    }
    return { branch: "main", production: true };
  }

  if (options.branch !== undefined) {
    if (options.branch === "main") {
      throw new Error(
        'Refusing to deploy branch "main" without --production; use --production for production deploys.',
      );
    }
    return { branch: options.branch, production: false };
  }

  if (git.currentBranch === "main") {
    throw new Error(
      "Current branch is main; use --production for a production deploy, or --branch <name> for a preview.",
    );
  }
  if (git.currentBranch) {
    return { branch: git.currentBranch, production: false };
  }
  if (git.headSha) {
    return { branch: `detached-${git.headSha.slice(0, 7)}`, production: false };
  }
  throw new Error(
    "Cannot determine a preview branch: HEAD is detached and its sha is unknown; pass --branch <name>.",
  );
}

/**
 * Builds the shell-free Wrangler argv list for `npx`.
 * @param {{
 *   distDir: string;
 *   project: string;
 *   branch: string;
 *   commitHash?: string;
 *   commitDirty?: boolean;
 * }} options
 * @returns {string[]}
 */
export function buildWranglerArgs({ distDir, project, branch, commitHash, commitDirty }) {
  return [
    "--yes",
    "wrangler@4",
    "pages",
    "deploy",
    distDir,
    "--project-name",
    project,
    "--branch",
    branch,
    ...(commitHash ? ["--commit-hash", commitHash] : []),
    "--commit-dirty",
    String(Boolean(commitDirty)),
  ];
}

/**
 * Verifies that `site/dist` exists and contains every required Cloudflare Pages artifact.
 * @param {string} distDir
 */
export function assertDistReady(distDir) {
  if (!existsSync(distDir)) {
    throw new Error(`Built docs directory not found: ${distDir}. Run \`npm run site:build\` first.`);
  }
  const missing = REQUIRED_DIST_FILES.filter((file) => !existsSync(resolve(distDir, file)));
  if (missing.length > 0) {
    throw new Error(
      `site/dist is missing required files (${missing.join(", ")}). Run \`npm run site:build\` first.`,
    );
  }
}

/**
 * Resolves `npm` or `npx` without invoking a system command interpreter.
 * @param {"npm" | "npx"} tool
 * @returns {{ command: string; prefixArgs: string[] }}
 */
function resolveNodeCli(tool) {
  const cliFile = tool === "npm" ? "npm-cli.js" : "npx-cli.js";
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath && /(?:^|[\\/])npm(?:-cli)?\.[cm]?js$/i.test(npmExecPath) && existsSync(npmExecPath)) {
    const candidate = tool === "npm" ? npmExecPath : resolve(dirname(npmExecPath), cliFile);
    if (existsSync(candidate)) {
      return { command: process.execPath, prefixArgs: [candidate] };
    }
  }
  const bundledCli = join(dirname(process.execPath), "node_modules", "npm", "bin", cliFile);
  if (existsSync(bundledCli)) {
    return { command: process.execPath, prefixArgs: [bundledCli] };
  }
  if (process.platform === "win32") {
    throw new Error(
      `Could not locate ${cliFile} for shell-free execution on Windows; run via \`npm run site:deploy\`.`,
    );
  }
  return { command: tool, prefixArgs: [] };
}

/**
 * Runs a command synchronously without a shell.
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string; env?: NodeJS.ProcessEnv }} [options]
 */
function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: options.env ?? process.env,
    stdio: "inherit",
  });
  if (result.error) {
    throw new Error(`Failed to run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`Command exited with code ${result.status}: ${command} ${args.join(" ")}`);
  }
}

/**
 * Runs a git subcommand and returns trimmed stdout, or `undefined` on failure.
 * @param {string[]} args
 * @returns {string | undefined}
 */
function readGit(args) {
  const result = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.error || result.status !== 0) return undefined;
  return result.stdout.trim();
}

function usageText() {
  return [
    "Usage: npm run site:deploy -- [options]",
    "",
    "Build and deploy site/dist to Cloudflare Pages (pelen.dev).",
    "",
    "Options:",
    `  --project <name>   Cloudflare Pages project name (default: CLOUDFLARE_PAGES_PROJECT or "${DEFAULT_PAGES_PROJECT}")`,
    "  --branch <name>    Preview branch (default: current git branch, or \"detached-<sha7>\" if detached; never \"main\")",
    "  --production       Deploy to production (branch \"main\"); requires a clean main checkout matching origin/main",
    "  --force            With --production, bypass the main/clean/origin-main safety checks (prints a warning)",
    "  --skip-build       Skip `npm run build` and `npm run site:build`",
    "  --dry-run          Print target and Wrangler arguments without uploading",
    "  -h, --help         Show this help message",
  ].join("\n");
}

/**
 * Main CLI entrypoint.
 * @param {string[]} [argv]
 */
export function main(argv = process.argv.slice(2)) {
  const options = parseDeployArgs(argv, process.env);
  if (options.help) {
    console.log(usageText());
    return;
  }

  // Resolve the target before building so unsafe deploys are refused fast.
  const headSha = readGit(["rev-parse", "HEAD"]) || undefined;
  const currentBranchRaw = readGit(["rev-parse", "--abbrev-ref", "HEAD"]);
  const currentBranch = currentBranchRaw && currentBranchRaw !== "HEAD" ? currentBranchRaw : undefined;
  const statusOutput = readGit(["status", "--porcelain"]);
  // Treat an unreadable status as dirty so production is never assumed clean.
  const dirty = statusOutput === undefined || statusOutput.length > 0;
  if (options.production && readGit(["fetch", "--quiet", "origin", "main"]) === undefined) {
    console.warn("deploy-site: warning: `git fetch origin main` failed; using the local origin/main ref.");
  }
  const originMainSha = readGit(["rev-parse", "--verify", "--quiet", "origin/main"]) || undefined;
  /** @type {DeployGitState} */
  const git = { currentBranch, headSha, originMainSha, dirty };

  const target = resolveDeployTarget(options, git);
  if (target.production && options.force) {
    const problems = productionDeployProblems(git);
    if (problems.length > 0) {
      console.warn(
        [
          "deploy-site: WARNING: --force is bypassing production safety checks:",
          ...problems.map((problem) => `  - ${problem}`),
          "deploy-site: WARNING: this will publish to production (pelen.dev).",
        ].join("\n"),
      );
    }
  }

  if (!options.skipBuild) {
    const npm = resolveNodeCli("npm");
    runChecked(npm.command, [...npm.prefixArgs, "run", "build"]);
    runChecked(npm.command, [...npm.prefixArgs, "run", "site:build"], {
      env: {
        ...process.env,
        PELEN_BASE: "/",
        PELEN_SITE_URL: DEFAULT_SITE_URL,
      },
    });
  }

  const distDir = resolve(repoRoot, "site/dist");
  assertDistReady(distDir);

  const branch = target.branch;
  const wranglerArgs = buildWranglerArgs({
    distDir,
    project: options.project,
    branch,
    commitHash: headSha,
    commitDirty: dirty,
  });

  if (options.dryRun) {
    console.log(
      `deploy-site (dry-run): project=${options.project} branch=${branch} production=${target.production} distDir=${distDir}`,
    );
    console.log(`npx ${wranglerArgs.join(" ")}`);
    return;
  }

  const npx = resolveNodeCli("npx");
  runChecked(npx.command, [...npx.prefixArgs, ...wranglerArgs]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`deploy-site: ${message}`);
    process.exit(1);
  }
}
