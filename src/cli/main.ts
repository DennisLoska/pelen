import { spawn as spawnChild } from "node:child_process";
import { readFile } from "node:fs/promises";
import { basename, relative, resolve } from "node:path";
import { CliUsageError, parseArgs, type CliCommand, type PackageManager } from "./args.js";
import { detectPackageManager, detectRuntime, type RuntimeGlobals } from "./detect.js";
import { normalizeKitSpec, renderTemplate } from "./render.js";
import { ensureWritableTarget, writeFiles } from "./scaffold.js";
import { TEMPLATE_FILES } from "./template.js";
import { validatePackageName } from "./validate-name.js";

/** Scaffold CLI usage text. */
export const USAGE = [
  "Usage: pelen create <dir> [--force] [--no-install] [--pm npm|pnpm|yarn|bun|deno] [--runtime node|bun|deno] [--kit <spec>]",
  "       pelen --help | --version",
].join("\n");

/** Host capabilities injected into {@link runCli}, so it runs identically under tests, Node, Bun and Deno. */
export interface CliDeps {
  /** Working directory the target `<dir>` and relative `--kit` paths resolve against. */
  cwd: string;
  /** Environment variables (`npm_config_user_agent` drives package manager detection). */
  env: Record<string, string | undefined>;
  /** Runtime globals for runtime/package manager detection. @default globalThis */
  globals?: RuntimeGlobals;
  /** The running `@pelen/kit` version (printed by `--version`; default `@pelen/kit` range `^<version>`). */
  version: string;
  /** `process.platform` value. */
  platform: string;
  /** Line-oriented output sinks. */
  io: {
    /** Writes one line to standard output. */
    stdout(line: string): void;
    /** Writes one line to standard error. */
    stderr(line: string): void;
  };
  /**
   * Runs a command to completion and resolves with its exit code; may reject when it cannot start.
   *
   * @param command - Executable name, e.g. `"npm"`.
   * @param args - Command arguments.
   * @param options - `cwd` is the scaffolded app directory.
   */
  spawn(command: string, args: readonly string[], options: { cwd: string }): Promise<number>;
}

function runScript(pm: PackageManager): string {
  if (pm === "npm") return "npm run";
  if (pm === "deno") return "deno task";
  return `${pm} run`;
}

function shellArg(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : JSON.stringify(value);
}

function describeFailure(error: unknown): string {
  if (typeof error === "number") return `exit ${error}`;
  if (typeof error === "object" && error !== null && "code" in error) return String(error.code);
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs the Scaffold CLI. `pelen create <dir>` renders the Starter App into `<dir>` (its basename
 * becomes the package name), optionally installs dependencies, and prints next steps.
 *
 * Exit codes: `0` success (including `--help`/`--version`), `1` usage, validation or filesystem
 * error, `2` the files were written but `<pm> install` failed.
 *
 * @param argv - Arguments after the script path, e.g. `process.argv.slice(2)`.
 * @param deps - Host capabilities (working directory, env, output, process spawning).
 * @returns The process exit code. Never rejects: errors are reported via `deps.io.stderr`.
 *
 * @example
 * ```ts
 * process.exitCode = await runCli(["create", "my-app", "--no-install"], {
 *   cwd: process.cwd(),
 *   env: process.env,
 *   version: await readOwnVersion(),
 *   platform: process.platform,
 *   io: { stdout: (line) => console.log(line), stderr: (line) => console.error(line) },
 *   spawn: defaultSpawn(process.platform),
 * });
 * ```
 */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const { io } = deps;
  let command: CliCommand;
  try {
    command = parseArgs(argv);
  } catch (error) {
    io.stderr(`pelen: ${error instanceof Error ? error.message : String(error)}`);
    io.stderr(USAGE);
    return 1;
  }
  if (command.kind === "help") {
    io.stdout(USAGE);
    return 0;
  }
  if (command.kind === "version") {
    io.stdout(deps.version);
    return 0;
  }

  const target = resolve(deps.cwd, command.dir);
  const appName = basename(target);
  const globals = deps.globals ?? (globalThis as RuntimeGlobals);
  const runtime = command.runtime ?? detectRuntime(globals);
  const pm = command.pm ?? detectPackageManager(deps.env, globals);
  try {
    const invalid = validatePackageName(appName);
    if (invalid !== undefined) {
      throw new CliUsageError(`Invalid app name "${appName}": ${invalid} (the directory name becomes the package name)`);
    }
    await ensureWritableTarget(target, command.force);
    const kitSpec = normalizeKitSpec(command.kit, deps.cwd, deps.version);
    await writeFiles(target, renderTemplate(TEMPLATE_FILES, { appName, kitSpec, runtime }));
  } catch (error) {
    io.stderr(`pelen: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  io.stdout(`Created ${appName} in ${target}`);

  const displayDir = relative(deps.cwd, target) || ".";
  if (command.install) {
    io.stdout(`Installing dependencies with ${pm} ...`);
    let failure: string | undefined;
    try {
      const code = await deps.spawn(pm, ["install"], { cwd: target });
      if (code !== 0) failure = describeFailure(code);
    } catch (error) {
      failure = describeFailure(error);
    }
    if (failure !== undefined) {
      io.stderr(`pelen: \`${pm} install\` failed (${failure}). Run it manually inside ${displayDir}.`);
      return 2;
    }
  }

  io.stdout("");
  io.stdout("Next steps:");
  if (displayDir !== ".") io.stdout(`  cd ${shellArg(displayDir)}`);
  io.stdout("  cp .env.example .env   # optional: add an API key");
  if (!command.install) io.stdout(`  ${pm} install`);
  io.stdout(`  ${runScript(pm)} dev`);
  return 0;
}

/**
 * Creates the production {@link CliDeps.spawn}: `node:child_process.spawn` with inherited stdio
 * (through a shell on Windows, where package managers are `.cmd` shims).
 *
 * @param platform - `process.platform` value.
 * @returns A spawn function resolving with the exit code (`1` when killed by a signal) and
 *   rejecting when the command cannot be started (e.g. `ENOENT`).
 *
 * @example
 * ```ts
 * const code = await defaultSpawn(process.platform)("npm", ["install"], { cwd: "/work/my-app" });
 * ```
 */
export function defaultSpawn(platform: string): CliDeps["spawn"] {
  return (command, args, options) =>
    new Promise<number>((resolvePromise, reject) => {
      const child = spawnChild(command, [...args], {
        cwd: options.cwd,
        stdio: "inherit",
        shell: platform === "win32",
      });
      child.once("error", reject);
      child.once("close", (code) => resolvePromise(code ?? 1));
    });
}

/**
 * Reads the running `@pelen/kit` version from its `package.json` (two levels above this module in
 * both `src/cli` and `dist/cli`).
 *
 * @returns The package version, e.g. `"0.1.0"`.
 * @throws {Error} When `package.json` is unreadable or has no string `version`.
 *
 * @example
 * ```ts
 * const version = await readOwnVersion();
 * ```
 */
export async function readOwnVersion(): Promise<string> {
  const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")) as {
    version?: unknown;
  };
  if (typeof pkg.version !== "string") throw new Error("@pelen/kit package.json has no version");
  return pkg.version;
}
