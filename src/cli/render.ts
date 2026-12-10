import { isAbsolute, resolve } from "node:path";
import type { Runtime } from "./args.js";
import type { TemplateFile } from "./template.js";

/** One rendered Starter App file, ready to write relative to the target directory. */
export interface RenderedFile {
  /** POSIX-style path relative to the target directory (`_gitignore` already renamed to `.gitignore`). */
  path: string;
  /** Final file content with every placeholder replaced. */
  content: string;
}

/** Variables substituted into the Starter App template. */
export interface TemplateVars {
  /** Package name and display name (replaces `__APP_NAME__`). */
  appName: string;
  /** `@pelen/kit` dependency spec, normally from {@link normalizeKitSpec}. */
  kitSpec: string;
  /** Runtime the generated `start` and `test` scripts target. */
  runtime: Runtime;
}

/** The Starter App `package.json` `scripts`, per target runtime. */
export const RUNTIME_SCRIPTS: Readonly<Record<Runtime, Readonly<Record<string, string>>>> = {
  node: {
    dev: "vite",
    build: "vite build",
    typecheck: "tsc --noEmit",
    start: "node --env-file-if-exists=.env server/main.ts",
    test: "node tests/smoke.ts",
  },
  bun: {
    dev: "vite",
    build: "vite build",
    typecheck: "tsc --noEmit",
    start: "bun server/main.ts",
    test: "bun tests/smoke.ts",
  },
  deno: {
    dev: "vite",
    build: "vite build",
    typecheck: "tsc --noEmit",
    start: "deno run -A --env-file server/main.ts",
    test: "deno run -A tests/smoke.ts",
  },
};

/** Matches a tarball file name (`.tgz`, `.tar.gz`, `.tar`), case-insensitively. */
const TARBALL_SPEC = /\.(tgz|tar\.gz|tar)$/i;

/** Matches a URL-like spec (`https:`, `git+ssh:`, `npm:`, `github:` ...); excludes one-letter Windows drives. */
const PROTOCOL_SPEC = /^[a-z][a-z0-9+.-]+:/i;

/**
 * Normalizes the `--kit` spec for the generated `package.json`. Local paths and tarballs become
 * absolute `file:` specs (resolved against `cwd`, so they keep working from inside the new app);
 * ranges, dist-tags and URL specs pass through unchanged.
 *
 * @param spec - The `--kit` value, or `undefined` when not given.
 * @param cwd - Directory relative paths are resolved against (the CLI working directory).
 * @param ownVersion - The running `@pelen/kit` version.
 * @returns `^<ownVersion>` when `spec` is `undefined`, an absolute `file:` spec for paths and
 *   tarballs (`.tgz`, `.tar.gz`, `.tar`), otherwise `spec` unchanged.
 *
 * @example
 * ```ts
 * normalizeKitSpec(undefined, "/work", "0.1.0"); // "^0.1.0"
 * normalizeKitSpec("../pelen-kit-0.1.0.tgz", "/work/a", "0.1.0"); // "file:/work/pelen-kit-0.1.0.tgz"
 * normalizeKitSpec("next", "/work", "0.1.0"); // "next"
 * ```
 */
export function normalizeKitSpec(spec: string | undefined, cwd: string, ownVersion: string): string {
  if (spec === undefined) return `^${ownVersion}`;
  if (spec.startsWith("file:")) {
    const path = spec.slice("file:".length);
    return `file:${isAbsolute(path) ? path : resolve(cwd, path)}`;
  }
  if (spec.startsWith(".") || isAbsolute(spec)) return `file:${resolve(cwd, spec)}`;
  if (PROTOCOL_SPEC.test(spec)) return spec;
  if (TARBALL_SPEC.test(spec)) return `file:${resolve(cwd, spec)}`;
  return spec;
}

/**
 * Renders the Starter App template: renames `_gitignore` to `.gitignore`, rewrites `package.json`
 * (name, runtime scripts, `@pelen/kit` spec) via `JSON.parse`, and replaces `__APP_NAME__` elsewhere.
 * Pure: performs no I/O.
 *
 * @param files - Template sources, normally `TEMPLATE_FILES`.
 * @param vars - Substitution variables.
 * @returns The rendered files in template order.
 * @throws {SyntaxError} If the template `package.json` is not valid JSON.
 *
 * @example
 * ```ts
 * const files = renderTemplate(TEMPLATE_FILES, { appName: "my-app", kitSpec: "^0.1.0", runtime: "node" });
 * ```
 */
export function renderTemplate(files: readonly TemplateFile[], vars: TemplateVars): RenderedFile[] {
  return files.map((file) => {
    const path = file.path === "_gitignore" ? ".gitignore" : file.path;
    if (file.path === "package.json") {
      const pkg = JSON.parse(file.content) as { name: string; scripts: unknown; dependencies: Record<string, string> };
      pkg.name = vars.appName;
      pkg.scripts = RUNTIME_SCRIPTS[vars.runtime];
      pkg.dependencies["@pelen/kit"] = vars.kitSpec;
      return { path, content: `${JSON.stringify(pkg, null, 2)}\n` };
    }
    return { path, content: file.content.replaceAll("__APP_NAME__", vars.appName) };
  });
}
