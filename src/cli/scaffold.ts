import { lstat, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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

type EntryKind = "missing" | "file" | "directory" | "symlink" | "hardlink" | "other";

async function entryKind(path: string): Promise<EntryKind> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink()) return "symlink";
    if (stats.isDirectory()) return "directory";
    if (!stats.isFile()) return "other";
    return stats.nlink > 1 ? "hardlink" : "file";
  } catch (error) {
    if (errorCode(error) === "ENOENT") return "missing";
    throw error;
  }
}

/**
 * Checks every file path before anything is written: each path must stay inside `root`, no existing
 * component below `root` may be a symlink (writes would follow it outside the target), every parent
 * must be a directory and every existing leaf a regular file with a single link.
 */
async function preflight(root: string, files: readonly { readonly path: string }[]): Promise<string[]> {
  const kinds = new Map<string, EntryKind>();
  const kindOf = async (rel: string): Promise<EntryKind> => {
    let kind = kinds.get(rel);
    if (kind === undefined) {
      kind = await entryKind(join(root, rel));
      kinds.set(rel, kind);
    }
    return kind;
  };
  const targets: string[] = [];
  for (const file of files) {
    const target = resolve(root, file.path);
    const rel = relative(root, target);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new CliUsageError(`Refusing to write outside the target directory: ${file.path}`);
    }
    const parts = rel.split(sep);
    for (let index = 0; index < parts.length; index += 1) {
      const prefix = parts.slice(0, index + 1).join(sep);
      const kind = await kindOf(prefix);
      if (kind === "missing") break;
      if (kind === "symlink") {
        throw new CliUsageError(`Refusing to write through a symlink inside the target directory: ${prefix}`);
      }
      const isLeaf = index === parts.length - 1;
      if (!isLeaf && kind !== "directory") {
        throw new CliUsageError(`Cannot write ${rel}: ${prefix} exists and is not a directory`);
      }
      if (isLeaf && kind === "directory") throw new CliUsageError(`Cannot write ${rel}: it is a directory`);
      if (isLeaf && kind === "hardlink") {
        throw new CliUsageError(`Refusing to overwrite a hard-linked file inside the target directory: ${prefix}`);
      }
      if (isLeaf && kind !== "file") throw new CliUsageError(`Cannot write ${rel}: it exists and is not a regular file`);
    }
    targets.push(target);
  }
  return targets;
}

/**
 * Writes rendered Starter App files below `dir`, creating parent directories. Never deletes anything;
 * existing single-link regular files are overwritten. Every path is checked before the first
 * write, so a rejected scaffold writes nothing: `dir` itself may be a symlink, but no existing entry
 * below it may be, and existing entries must match the needed type (directory or regular file).
 *
 * @param dir - Target directory.
 * @param files - Files with paths relative to `dir`.
 * @returns Resolves once every file is written.
 * @throws {CliUsageError} When a file path escapes `dir`, passes through a symlink below `dir`,
 *   targets a hard-linked file, or conflicts with an existing entry of the wrong type.
 * @throws {Error} On any other filesystem error.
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
  const targets = await preflight(root, files);
  for (const [index, file] of files.entries()) {
    const target = targets[index] as string;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content);
  }
}
