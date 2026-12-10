/** A package manager the Scaffold CLI can install the Starter App with. */
export type PackageManager = "npm" | "pnpm" | "yarn" | "bun" | "deno";

/** A JavaScript runtime the Starter App's `start` and `test` scripts can target. */
export type Runtime = "node" | "bun" | "deno";

/**
 * A parsed Scaffold CLI invocation.
 *
 * - `help`: print usage (`pelen`, `pelen --help`, `pelen create --help`).
 * - `version`: print the `@pelen/kit` version.
 * - `create`: scaffold the Starter App into `dir`. Optional keys are present only when the flag was given.
 */
export type CliCommand =
  | { kind: "help" }
  | { kind: "version" }
  | {
      kind: "create";
      /** Target directory (relative to the working directory or absolute); its basename becomes the package name. */
      dir: string;
      /** Write into a non-empty directory (`--force`); existing files are kept unless overwritten. @default false */
      force: boolean;
      /** Run `<pm> install` after scaffolding (`--no-install` disables it). @default true */
      install: boolean;
      /** Package manager override (`--pm`). @default detected from `npm_config_user_agent`, then the runtime */
      pm?: PackageManager;
      /** Runtime the generated scripts target (`--runtime`). @default the runtime executing the CLI */
      runtime?: Runtime;
      /** `@pelen/kit` dependency spec (`--kit`): a range, dist-tag, tarball or path. @default `^<own version>` */
      kit?: string;
    };

/**
 * A command-line usage error (unknown command or option, missing or invalid value, invalid target).
 * The Scaffold CLI prints its message and exits with code 1.
 *
 * @example
 * ```ts
 * try {
 *   parseArgs(["init"]);
 * } catch (error) {
 *   if (error instanceof CliUsageError) console.error(error.message); // "Unknown command: init"
 * }
 * ```
 */
export class CliUsageError extends Error {
  /**
   * @param message - Human-readable description of the usage problem.
   */
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

const PACKAGE_MANAGERS: readonly PackageManager[] = ["npm", "pnpm", "yarn", "bun", "deno"];
const RUNTIMES: readonly Runtime[] = ["node", "bun", "deno"];
const VALUE_OPTIONS = new Set(["--pm", "--runtime", "--kit"]);
const BOOLEAN_OPTIONS = new Set(["--force", "--no-install", "--install"]);

function oneOf<T extends string>(option: string, value: string, allowed: readonly T[]): T {
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new CliUsageError(`${option} must be one of ${allowed.join(", ")}`);
}

function parseCreate(rest: readonly string[]): CliCommand {
  let dir: string | undefined;
  let force = false;
  let install = true;
  let pm: PackageManager | undefined;
  let runtime: Runtime | undefined;
  let kit: string | undefined;
  let positionalOnly = false;

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i] as string;
    if (positionalOnly || !token.startsWith("-") || token === "-") {
      if (dir !== undefined) throw new CliUsageError(`Unexpected argument: ${token}`);
      dir = token;
      continue;
    }
    if (token === "--") {
      positionalOnly = true;
      continue;
    }
    if (token === "--help" || token === "-h") return { kind: "help" };

    const eq = token.indexOf("=");
    const name = eq === -1 ? token : token.slice(0, eq);
    if (BOOLEAN_OPTIONS.has(name)) {
      if (eq !== -1) throw new CliUsageError(`${name} does not take a value`);
      if (name === "--force") force = true;
      else install = name === "--install";
      continue;
    }
    if (!VALUE_OPTIONS.has(name)) throw new CliUsageError(`Unknown option: ${name}`);

    let value: string | undefined;
    if (eq !== -1) {
      value = token.slice(eq + 1);
    } else {
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        value = next;
        i += 1;
      }
    }
    if (value === undefined || value === "") throw new CliUsageError(`${name} requires a value`);

    if (name === "--pm") pm = oneOf(name, value, PACKAGE_MANAGERS);
    else if (name === "--runtime") runtime = oneOf(name, value, RUNTIMES);
    else kit = value;
  }

  if (dir === undefined || dir === "") throw new CliUsageError("Missing <dir>");
  return {
    kind: "create",
    dir,
    force,
    install,
    ...(pm !== undefined ? { pm } : {}),
    ...(runtime !== undefined ? { runtime } : {}),
    ...(kit !== undefined ? { kit } : {}),
  };
}

/**
 * Parses Scaffold CLI arguments (without the runtime and script path). Hand-rolled instead of
 * `node:util.parseArgs` so `--no-install` behaves identically on Node, Bun and Deno. Value options
 * accept both `--flag value` and `--flag=value`.
 *
 * @param argv - Arguments after the script path, e.g. `process.argv.slice(2)`.
 * @returns The parsed command; optional `create` keys are present only when their flag was given.
 * @throws {CliUsageError} On an unknown command or option, a missing `<dir>`, an extra positional
 *   argument, a missing option value, or an invalid `--pm`/`--runtime` value.
 *
 * @example
 * ```ts
 * parseArgs(["create", "my-app", "--pm=bun", "--no-install"]);
 * // { kind: "create", dir: "my-app", force: false, install: false, pm: "bun" }
 * ```
 */
export function parseArgs(argv: readonly string[]): CliCommand {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h") return { kind: "help" };
  if (command === "--version") return { kind: "version" };
  if (command === "create") return parseCreate(rest);
  if (command.startsWith("-")) throw new CliUsageError(`Unknown option: ${command}`);
  throw new CliUsageError(`Unknown command: ${command}`);
}
