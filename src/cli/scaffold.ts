import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { CliUsageError } from "./args.js";

/** Entries that do not make a target directory "non-empty" (a fresh `git init`, macOS metadata). */
const IGNORED_ENTRIES = new Set([".git", ".DS_Store"]);

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : undefined;
}

/**
 * Prepares the Scaffold CLI target directory: creates it (recursively) when missing, and otherwise
 * requires it to be empty apart from `.git` and `.DS_Store`, unless `force` is set.
 *
 * @param dir - Target directory path.
 * @param force - Allow writing into a non-empty directory (existing files are kept unless overwritten).
 * @returns Resolves once the directory exists and may be written to.
 * @throws {CliUsageError} When `dir` exists but is not a directory, or is not empty and `force` is false.
 *
 * @example
 * ```ts
 * await ensureWritableTarget("/work/my-app", false);
 * ```
 */
export async function ensureWritableTarget(dir: string, force: boolean): Promise<void> {
  let isDirectory: boolean;
  try {
    isDirectory = (await stat(dir)).isDirectory();
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT") {
      await mkdir(dir, { recursive: true });
      return;
    }
    if (code === "ENOTDIR") throw new CliUsageError(`${dir} exists and is not a directory`);
    throw error;
  }
  if (!isDirectory) throw new CliUsageError(`${dir} exists and is not a directory`);
  if (force) return;
  const entries = (await readdir(dir)).filter((entry) => !IGNORED_ENTRIES.has(entry));
  if (entries.length > 0) {
    throw new CliUsageError(
      `Target directory ${dir} is not empty. Use --force to write into it (existing files are kept unless overwritten).`,
    );
  }
}

/**
 * Writes rendered Starter App files below `dir`, creating parent directories. Never deletes anything;
 * existing files at the same paths are overwritten.
 *
 * @param dir - Target directory.
 * @param files - Files with paths relative to `dir`.
 * @returns Resolves once every file is written.
 * @throws {Error} When a file path escapes `dir`, or on a filesystem error.
 *
 * @example
 * ```ts
 * await writeFiles("/work/my-app", [{ path: "README.md", content: "# my-app\n" }]);
 * ```
 */
export async function writeFiles(
  dir: string,
  files: readonly { readonly path: string; readonly content: string }[],
): Promise<void> {
  const root = resolve(dir);
  for (const file of files) {
    const target = resolve(root, file.path);
    const rel = relative(root, target);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(`Refusing to write outside the target directory: ${file.path}`);
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content);
  }
}
