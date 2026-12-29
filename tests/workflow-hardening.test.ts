import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ENTRY_POINTS, publicSpecifier } from "../scripts/lib/entry-points.mjs";

interface Workflow {
  concurrency?: { group?: string; "cancel-in-progress"?: boolean | string };
  jobs?: Record<
    string,
    {
      "timeout-minutes"?: number;
      steps?: { uses?: string; run?: string; "working-directory"?: string; with?: Record<string, unknown> }[];
    }
  >;
}

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const readRepoFile = (path: string) => readFileSync(resolve(repoRoot, path), "utf8");
const readWorkflow = (path: string) => parse(readRepoFile(path)) as Workflow;
const workflowDir = ".github/workflows";
const workflowPaths = readdirSync(resolve(repoRoot, workflowDir))
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => `${workflowDir}/${name}`);
const rootScripts = () => (JSON.parse(readRepoFile("package.json")) as { scripts: Record<string, string> }).scripts;

/** How often a command line runs the root `build` script, following `npm run` / `bun run` references. */
function countBuilds(command: string, scripts: Record<string, string>): number {
  let builds = 0;
  const flags = String.raw`(?:-\S+\s+)*`;
  const calls = new RegExp(String.raw`\b(?:(?:npm|bun)\s+${flags}run\s+${flags}([\w:-]+)|npm\s+${flags}(?:t|test)(?![\w:-]))`, "g");
  for (const [, name = "test"] of command.matchAll(calls)) {
    builds += name === "build" ? 1 : countBuilds(scripts[name] ?? "", scripts);
  }
  return builds;
}

describe("workflow hardening", () => {
  it("splits every dist-consuming script into a build wrapper and a :no-build variant", () => {
    const scripts = rootScripts();
    for (const name of ["typecheck", "test", "test:coverage", "test:bun", "test:deno", "verify:package"]) {
      // The trailing `--` forwards arguments: without it npm reads `--runtimes=edge` as its own config.
      expect(scripts[name]).toBe(`npm run build && npm run ${name}:no-build --`);
      expect(scripts[`${name}:no-build`], `expected a ${name}:no-build script`).toBeTruthy();
      expect(countBuilds(scripts[`${name}:no-build`]!, scripts)).toBe(0);
    }
  });

  it("builds dist/ at most once per CI and release job, before anything that needs it", () => {
    const scripts = rootScripts();
    for (const command of ["npm run build", "npm test", "npm --silent run typecheck", "npm run -s test", "bun --bun run test:bun"]) {
      expect(countBuilds(command, scripts), command).toBe(1);
    }
    for (const path of [`${workflowDir}/ci.yml`, `${workflowDir}/release.yml`]) {
      for (const [id, job] of Object.entries(readWorkflow(path).jobs ?? {})) {
        const runs = (job.steps ?? []).filter((step) => !step["working-directory"]).map((step) => step.run ?? "");
        const builds = runs.map((run) => countBuilds(run, scripts));
        expect(builds.reduce((sum, count) => sum + count, 0), `${path} ${id}: dist/ builds`).toBeLessThanOrEqual(1);
        const firstUse = runs.findIndex((run) => run.includes(":no-build"));
        if (firstUse === -1) continue;
        const build = builds.indexOf(1);
        expect(build, `${path} ${id}: expected a Build step`).toBeGreaterThanOrEqual(0);
        expect(build, `${path} ${id}: expected Build before the first :no-build step`).toBeLessThan(firstUse);
      }
    }
  });

  it("pins every action to a commit SHA with a version comment", () => {
    const pinned = /^\s*(?:- )?uses: ([\w.-]+\/[\w.-]+)@([0-9a-f]{40}) # v\d+(?:\.\d+)*$/;
    const shas = new Map<string, Set<string>>();
    for (const path of workflowPaths) {
      // The YAML parser drops comments, so check the raw lines and let the parser confirm none was missed.
      const lines = readRepoFile(path).split("\n").filter((line) => /\buses["']?\s*:/.test(line));
      const jobs = Object.values(readWorkflow(path).jobs ?? {});
      const parsed = jobs.flatMap((job) => (job.steps ?? []).filter((step) => step.uses));
      expect(lines, path).toHaveLength(parsed.length);
      for (const line of lines) {
        expect(line, path).toMatch(pinned);
        const [, action = "", sha = ""] = pinned.exec(line) ?? [];
        shas.set(action, (shas.get(action) ?? new Set()).add(sha));
      }
    }
    for (const [action, versions] of shas) expect([...versions], `${action}: one version everywhere`).toHaveLength(1);
  });

  it("limits every job in time and never persists checkout credentials", () => {
    for (const path of workflowPaths) {
      for (const [id, job] of Object.entries(readWorkflow(path).jobs ?? {})) {
        expect(job["timeout-minutes"], `${path} ${id}: timeout-minutes`).toBeGreaterThan(0);
        for (const step of job.steps ?? []) {
          if (!step.uses?.startsWith("actions/checkout@")) continue;
          expect(step.with?.["persist-credentials"], `${path} ${id}: persist-credentials`).toBe(false);
        }
      }
    }
  });

  it("cancels superseded pull request runs only", () => {
    // Pushes to main get a group of their own: a shared group drops queued runs even without cancel-in-progress.
    expect(readWorkflow(`${workflowDir}/ci.yml`).concurrency).toEqual({
      group: "ci-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || github.run_id }}",
      "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
    });
  });

  it("lets Dependabot update actions, the kit and the demo weekly in groups", () => {
    const config = parse(readRepoFile(".github/dependabot.yml")) as {
      version: number;
      updates: {
        "package-ecosystem": string;
        directory: string;
        schedule: { interval: string };
        groups?: Record<string, { "exclude-patterns"?: string[]; "update-types"?: string[] }>;
        ignore?: { "dependency-name": string }[];
        "versioning-strategy"?: string;
      }[];
    };
    expect(config.version).toBe(2);
    // templates/app has placeholder versions, so it must not be listed.
    expect(config.updates.map((update) => `${update["package-ecosystem"]} ${update.directory}`)).toEqual([
      "github-actions /",
      "npm /",
      "npm /demo",
    ]);
    for (const update of config.updates) {
      expect(update.schedule.interval).toBe("weekly");
      expect(Object.keys(update.groups ?? {}).length).toBeGreaterThan(0);
      // Majors often need manual follow-up, so they may not block the grouped PR.
      for (const group of Object.values(update.groups ?? {})) expect(group["update-types"]).toEqual(["minor", "patch"]);
      if (update["package-ecosystem"] !== "npm") continue;
      // Other strategies also rewrite public peerDependencies ranges that already allow the update.
      expect(update["versioning-strategy"]).toBe("increase-if-necessary");
    }
    expect(config.updates[1]?.groups?.npm?.["exclude-patterns"]).toEqual([
      "@playwright/test",
      "axe-core",
      "@kobalte/core",
      "class-variance-authority",
    ]);
    expect(config.updates[2]?.groups?.["npm-demo"]?.["exclude-patterns"]).toEqual([
      "@hono/vite-dev-server",
      "@kobalte/core",
      "class-variance-authority",
    ]);
    expect(config.updates[2]?.ignore).toEqual([{ "dependency-name": "@pelen/kit" }]);
  });

  it("maps every Entry Point to its source in site/tsconfig.json", () => {
    const { compilerOptions } = JSON.parse(readRepoFile("site/tsconfig.json")) as {
      compilerOptions: { paths: Record<string, string[]> };
    };
    const source = (srcDir: string) => `../src/${srcDir === "index.ts" ? srcDir : `${srcDir}/index.ts`}`;
    expect(compilerOptions.paths).toEqual(
      Object.fromEntries(ENTRY_POINTS.map((entry) => [publicSpecifier(entry), [source(entry.srcDir)]])),
    );
  });
});
