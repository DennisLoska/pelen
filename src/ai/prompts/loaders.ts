import { readdir, readFile, realpath } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { parsePromptMarkdown, type PromptTemplate } from "./frontmatter.js";

export interface LoadPromptFileOptions {
  /** Directory boundary that the resolved file and symlink target must stay inside. */
  baseDir?: string;
}

function isOutsideBoundary(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel === "" || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel);
}

/**
 * Loads and parses a Markdown prompt file from disk. When `baseDir` is provided, rejects lexical
 * path traversal (`../`) and escaping symlinks via `realpath` canonicalization.
 */
export async function loadPromptFile(
  filePath: string,
  opts?: LoadPromptFileOptions,
): Promise<PromptTemplate> {
  if (opts?.baseDir !== undefined) {
    const lexicalBase = resolve(opts.baseDir);
    const lexicalTarget = resolve(lexicalBase, filePath);
    if (isOutsideBoundary(lexicalBase, lexicalTarget)) {
      throw new Error(`Path traversal rejected: "${filePath}" resolves outside baseDir.`);
    }

    const realBase = await realpath(lexicalBase);
    const realTarget = await realpath(lexicalTarget);
    if (isOutsideBoundary(realBase, realTarget)) {
      throw new Error(`Symlink escape rejected: "${filePath}" points outside baseDir.`);
    }

    const raw = await readFile(realTarget, "utf8");
    const parsed = parsePromptMarkdown(raw);
    return { ...parsed, sourcePath: realTarget };
  }

  const realTarget = await realpath(resolve(filePath));
  const raw = await readFile(realTarget, "utf8");
  const parsed = parsePromptMarkdown(raw);
  return { ...parsed, sourcePath: realTarget };
}

/**
 * Loads all `.md` prompt templates directly inside `dirPath`, keyed by frontmatter `meta.name`
 * (or filename stem). Escaping symlinks inside the directory are rejected.
 */
export async function loadPromptDir(dirPath: string): Promise<Map<string, PromptTemplate>> {
  const realDir = await realpath(resolve(dirPath));
  const entries = await readdir(realDir, { withFileTypes: true });
  const mdEntries = entries
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && extname(entry.name).toLowerCase() === ".md")
    .sort((a, b) => a.name.localeCompare(b.name));

  const map = new Map<string, PromptTemplate>();
  for (const entry of mdEntries) {
    const loaded = await loadPromptFile(join(realDir, entry.name), { baseDir: realDir });
    const nameMeta = loaded.meta.name;
    const key =
      typeof nameMeta === "string" && nameMeta.trim().length > 0
        ? nameMeta.trim()
        : basename(entry.name, extname(entry.name));
    map.set(key, loaded);
  }
  return map;
}
