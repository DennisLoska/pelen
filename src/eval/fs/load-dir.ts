import { createHash } from "node:crypto";
import { readdir, realpath } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { EvalScorerSource } from "../index.js";
import { defineEvalDataset, type EvalDatasetDefinition, type EvalDatasetSeed } from "../server/datasets.js";
import { EvalEngineError } from "../server/errors.js";
import type { EvalScorerFn } from "../server/scorers/types.js";
import { containsSecretToken } from "../server/secrets.js";
import { badRequest } from "../server/validation.js";
import { getFsErrorCode, openRegularFile } from "./regular-file.js";

/** Largest text the syntax highlighter colors. */
const MAX_SOURCE_BYTES = 131_072;
const LANGUAGES: Readonly<Record<string, EvalScorerSource["language"]>> = {
  ".ts": "ts",
  ".mts": "ts",
  ".js": "js",
  ".mjs": "js",
};
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Options for {@link loadScorerDir}. */
export interface LoadScorerDirOptions {
  /** Directory with one scorer module per file, as a path or `file:` URL. */
  dir: string | URL;
  /**
   * Whether everyone who can open the Eval Lab may read the source code of these scorers.
   *
   * With `false`, `sources` is empty and runs record no version for these scorers.
   */
  exposeSource: boolean;
}

/** Scorers and sources returned by {@link loadScorerDir}. */
export interface LoadedScorerDir {
  /** Scorer functions by file name without extension, for `customScorers` of `createDefaultScorerRegistry`. */
  scorers: Record<string, EvalScorerFn>;
  /** Source of every scorer, for `sources` of `createDefaultScorerRegistry`; empty unless `exposeSource` is `true`. */
  sources: EvalScorerSource[];
}

/** Options for {@link loadDatasetDir}. */
export interface LoadDatasetDirOptions {
  /** Directory with one dataset module per file, as a path or `file:` URL. */
  dir: string | URL;
}

interface ModuleFile {
  key: string;
  filename: string;
  path: string;
  language: EvalScorerSource["language"];
}

function irregular(filename: string): (cause?: unknown) => EvalEngineError {
  return (cause) =>
    new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: `"${filename}" must be a regular file, not a symlink.`,
      cause,
    });
}

/** Lists the modules directly inside `dir`, sorted by name. Entries that start with `_` or `.` are private helpers. */
async function listModules(dir: string | URL): Promise<ModuleFile[]> {
  const root = await realpath(dir instanceof URL ? fileURLToPath(dir) : dir);
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  const modules = new Map<string, ModuleFile>();

  for (const entry of await readdir(root, { withFileTypes: true })) {
    const filename = entry.name;
    if (filename.startsWith("_") || filename.startsWith(".")) {
      continue;
    }
    if (entry.isSymbolicLink()) {
      throw irregular(filename)();
    }
    const extension = extname(filename);
    const language = Object.hasOwn(LANGUAGES, extension) ? LANGUAGES[extension] : undefined;
    if (entry.isDirectory() || language === undefined || /\.d\.m?ts$/.test(filename)) {
      continue;
    }
    const key = filename.slice(0, -extension.length);
    if (!KEY_PATTERN.test(key)) {
      throw badRequest(`"${filename}" needs a name of letters, digits, "-" and "_".`);
    }
    const existing = modules.get(key);
    if (existing !== undefined) {
      throw badRequest(`"${existing.filename}" and "${filename}" share the key "${key}".`);
    }
    const path = join(root, filename);
    if (!entry.isFile() || !(await realpath(path)).startsWith(prefix)) {
      throw irregular(filename)();
    }
    modules.set(key, { key, filename, path, language });
  }

  return [...modules.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

async function readSource({ path, filename }: ModuleFile): Promise<Buffer> {
  const handle = await openRegularFile(path, irregular(filename));
  try {
    // One byte more than allowed, so a file that grows while it is read is rejected too.
    const buffer = Buffer.alloc(MAX_SOURCE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) {
        break;
      }
      length += bytesRead;
    }
    if (length > MAX_SOURCE_BYTES) {
      throw new EvalEngineError({
        code: "payload_too_large",
        status: 413,
        message: `"${filename}" is larger than ${MAX_SOURCE_BYTES} bytes.`,
      });
    }
    return buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
}

function decodeSource(bytes: Buffer, filename: string): string {
  let code: string;
  try {
    // `ignoreBOM` keeps a byte order mark, so the text stays identical to the file.
    code = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw badRequest(`"${filename}" is not valid UTF-8.`);
  }
  if (containsSecretToken(code)) {
    throw badRequest(`"${filename}" contains text shaped like an API key, token or private key.`);
  }
  return code;
}

async function importDefault({ path, filename }: ModuleFile, version = ""): Promise<unknown> {
  const url = `${pathToFileURL(path).href}${version}`;
  let module: { default?: unknown };
  try {
    module = (await import(/* @vite-ignore */ /* webpackIgnore: true */ url)) as typeof module;
  } catch (cause) {
    const hint =
      getFsErrorCode(cause) === "ERR_UNKNOWN_FILE_EXTENSION"
        ? " Start Node with --experimental-strip-types to import TypeScript files."
        : "";
    throw new EvalEngineError({
      code: "internal",
      status: 500,
      message: `Could not import "${filename}".${hint}`,
      cause,
    });
  }
  return module.default;
}

/**
 * Loads every Custom Scorer module in a directory together with its real source code.
 *
 * @param options - Directory and the decision whether its source code may be shown.
 * @returns Scorer functions by key and their sources, both for `createDefaultScorerRegistry`.
 * @throws {@link EvalEngineError} Rejects with code `bad_request` for a symlink, an unusable or duplicate file name,
 *   invalid UTF-8, a token-shaped secret or a default export that is not a function, `payload_too_large` for a file
 *   over 128 KiB, and `internal` when a module fails to import. A missing directory rejects with the filesystem error.
 * @remarks Each `.ts`, `.mts`, `.js` or `.mjs` file directly inside `dir` default-exports one scorer, and its name
 * without the extension is the registration key. Names that start with `_` or `.`, other directories and other file
 * types are skipped, so shared helpers belong in `_shared/`. The code is read once, when the scorers load, and stays
 * the code that runs until the process loads the directory again. Importing TypeScript needs Bun, Deno or Node with
 * type stripping (`--experimental-strip-types` before Node 22.18). A bundled server must keep these files on disk, or
 * pass `sources` generated at build time. The secret check is a tripwire, not a guarantee.
 * @example
 * ```ts
 * import { loadScorerDir } from "@pelen/kit/eval/fs";
 * import { createDefaultScorerRegistry, createEvalEngine } from "@pelen/kit/eval/server";
 *
 * const { scorers, sources } = await loadScorerDir({
 *   dir: new URL("./scorers/", import.meta.url),
 *   exposeSource: true,
 * });
 * const scorerRegistry = createDefaultScorerRegistry({ customScorers: scorers, sources });
 * const engine = createEvalEngine({ scorerRegistry });
 * ```
 */
export async function loadScorerDir(options: LoadScorerDirOptions): Promise<LoadedScorerDir> {
  const scorers: [string, EvalScorerFn][] = [];
  const sources: EvalScorerSource[] = [];

  for (const file of await listModules(options.dir)) {
    const { key, filename, language } = file;
    const bytes = await readSource(file);
    const code = decodeSource(bytes, filename);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    // The query makes a changed file a new module, so the shown code is always the code that runs.
    const scorer = await importDefault(file, `?sha256=${sha256}`);
    if (typeof scorer !== "function") {
      throw badRequest(`"${filename}" must default-export a scorer, such as defineCustomScorer(...).`);
    }
    scorers.push([key, scorer as EvalScorerFn]);
    if (options.exposeSource) {
      sources.push({ key, filename, language, code, sha256, origin: "app" });
    }
  }

  return { scorers: Object.fromEntries(scorers), sources };
}

/**
 * Loads every Eval Dataset module in a directory.
 *
 * @param options - Directory with the dataset modules.
 * @returns One seed per file, sorted by key.
 * @throws {@link EvalEngineError} Rejects with code `bad_request` for a symlink, an unusable or duplicate file name or
 *   an invalid dataset, and `internal` when a module fails to import.
 * @remarks Each file default-exports `defineEvalDataset({ ... })`. The rules for file names, skipped entries and
 * TypeScript are those of {@link loadScorerDir}. It writes nothing to an Eval Store.
 * @example
 * ```ts
 * import { loadDatasetDir } from "@pelen/kit/eval/fs";
 * import { createEvalEngine } from "@pelen/kit/eval/server";
 *
 * const engine = createEvalEngine();
 * for (const { key, targetId, cases, ...input } of await loadDatasetDir({ dir: "./eval/datasets" })) {
 *   const dataset = await engine.createDataset({ ...input, metadata: { ...input.metadata, key, targetId } });
 *   await engine.upsertCases(dataset.id, cases);
 * }
 * ```
 */
export async function loadDatasetDir(options: LoadDatasetDirOptions): Promise<EvalDatasetSeed[]> {
  const seeds: EvalDatasetSeed[] = [];
  for (const file of await listModules(options.dir)) {
    const definition = (await importDefault(file)) as EvalDatasetDefinition;
    try {
      seeds.push({ key: file.key, ...defineEvalDataset(definition) });
    } catch (err) {
      throw err instanceof EvalEngineError ? badRequest(`"${file.filename}": ${err.message}`) : err;
    }
  }
  return seeds;
}
