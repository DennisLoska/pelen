import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink, type FileHandle } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

import type {
  EvalCase,
  EvalCaseDraft,
  EvalCaseResult,
  EvalDataset,
  EvalHumanReview,
  EvalRun,
  EvalScorerSpec,
} from "../index.js";
import { EvalEngineError } from "../server/errors.js";
import { applyCaseFilter, mergeUpsertedCases } from "../server/stores/helpers.js";
import type { EvalCaseListFilter, EvalStore } from "../server/stores/types.js";

/** Options for {@link fileEvalStore}. */
export interface FileEvalStoreOptions {
  /**
   * Root directory holding the JSON files. It is resolved to an absolute path
   * and created on the first write; every record path is contained beneath it.
   */
  dir: string;
  /**
   * Maximum serialized size in bytes of any single JSON file the store writes;
   * larger payloads are rejected with `payload_too_large` (HTTP 413).
   * Non-positive or non-finite limits fall back to the default.
   *
   * @default 20971520
   */
  maxBytesPerFile?: number;
}

const DEFAULT_MAX_BYTES_PER_FILE = 20_971_520;
// Zero where the platform has no such flag. `O_NONBLOCK` keeps a FIFO from blocking `open`.
const NO_FOLLOW_FLAG = constants.O_NOFOLLOW ?? 0;
const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | NO_FOLLOW_FLAG;
/** How often a read without `O_NOFOLLOW` starts over when the record is replaced while it opens. */
const MAX_OPEN_ATTEMPTS = 5;
const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function getFsErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/** No valid ID starts with a dot, but editors leave such files, often dangling symlinks like `.#name.json`. */
function isHiddenFile(name: string): boolean {
  return name.startsWith(".");
}

function notARegularFile(cause?: unknown): EvalEngineError {
  return new EvalEngineError({
    code: "internal",
    status: 500,
    message: "Eval store record must be a regular file.",
    retryable: false,
    cause,
  });
}

function assertValidId(id: string, label = "id"): string {
  if (typeof id !== "string" || !VALID_ID_PATTERN.test(id)) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: `Invalid ${label}: must match /^[a-zA-Z0-9_-]{1,128}$/.`,
      retryable: false,
    });
  }
  return id;
}

/**
 * Creates a file-backed JSON `EvalStore` with strict ID validation, path
 * containment checks, per-path async write queues, atomic temp-file writes, and
 * size limits. Requires Host Capability `fs` (Node, Bun or Deno).
 *
 * @param options - Root directory and per-file size limit.
 * @returns An `EvalStore` persisting datasets, cases, scorers, runs, results,
 *   baselines and human reviews as JSON files under `options.dir`.
 * @throws {@link EvalEngineError} with code `bad_request` when `options.dir` is empty.
 * @remarks Store methods reject invalid IDs with `bad_request` and oversized writes
 * with `payload_too_large`. Reading malformed JSON rejects with a `SyntaxError`.
 * A record that is a symlink or not a regular file rejects with `internal`; the store
 * directory itself may be a symlink.
 * Each write uses a temporary file and an atomic rename.
 *
 * @example
 * ```ts
 * import { createEvalEngine } from "@pelen/kit/eval/server";
 * import { fileEvalStore } from "@pelen/kit/eval/fs";
 *
 * const engine = createEvalEngine({
 *   store: fileEvalStore({ dir: "./.pelen/evals" }),
 * });
 * ```
 */
export function fileEvalStore(options: FileEvalStoreOptions): EvalStore {
  if (typeof options.dir !== "string" || options.dir.trim().length === 0) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "fileEvalStore requires a non-empty dir path.",
      retryable: false,
    });
  }

  const rootDir = resolve(options.dir);
  const rootPrefix = rootDir.endsWith(sep) ? rootDir : `${rootDir}${sep}`;
  const maxBytesPerFile =
    options.maxBytesPerFile !== undefined &&
    Number.isFinite(options.maxBytesPerFile) &&
    options.maxBytesPerFile > 0
      ? Math.floor(options.maxBytesPerFile)
      : DEFAULT_MAX_BYTES_PER_FILE;

  const pathQueues = new Map<string, Promise<unknown>>();

  function resolveSafePath(...segments: string[]): string {
    const target = resolve(rootDir, ...segments);
    if (!target.startsWith(rootPrefix)) {
      throw new EvalEngineError({
        code: "bad_request",
        status: 400,
        message: "Resolved store path escapes root directory.",
        retryable: false,
      });
    }
    return target;
  }

  function withPathQueue<T>(filePath: string, task: () => Promise<T>): Promise<T> {
    const previous = pathQueues.get(filePath) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    pathQueues.set(filePath, tail);
    void tail.finally(() => {
      if (pathQueues.get(filePath) === tail) {
        pathQueues.delete(filePath);
      }
    });
    return next;
  }

  async function readJsonFile<T>(filePath: string): Promise<T | null> {
    let raw: string;
    let handle: FileHandle | undefined;
    try {
      for (let attempt = 1; ; attempt += 1) {
        // Without the flag, `open` follows a symlink: check the entry first, then that the same file was opened.
        const entry = NO_FOLLOW_FLAG === 0 ? await lstat(filePath, { bigint: true }) : undefined;
        if (entry && !entry.isFile()) {
          throw notARegularFile();
        }
        handle = await open(filePath, READ_FLAGS);
        const opened = await handle.stat({ bigint: true });
        if (!opened.isFile()) {
          throw notARegularFile();
        }
        if (!entry || (entry.dev === opened.dev && entry.ino === opened.ino)) {
          break;
        }
        // Usually a concurrent save that renamed a new file into place. A symlink fails the next check.
        if (attempt === MAX_OPEN_ATTEMPTS) {
          throw notARegularFile();
        }
        await handle.close();
        handle = undefined;
      }
      raw = await handle.readFile("utf8");
    } catch (err) {
      const code = getFsErrorCode(err);
      if (code === "ENOENT") {
        return null;
      }
      // `O_NOFOLLOW` reports a symlink as the last path component with this code.
      throw code === "ELOOP" ? notARegularFile(err) : err;
    } finally {
      await handle?.close().catch(() => {});
    }
    return JSON.parse(raw) as T;
  }

  async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
    const payload = `${JSON.stringify(data, null, 2)}\n`;
    if (Buffer.byteLength(payload, "utf8") > maxBytesPerFile) {
      throw new EvalEngineError({
        code: "payload_too_large",
        status: 413,
        message: `File payload exceeds maximum allowed size of ${maxBytesPerFile} bytes.`,
        retryable: false,
      });
    }

    await mkdir(dirname(filePath), { recursive: true });

    const tempPath = `${filePath}.${process.pid}.${globalThis.crypto.randomUUID()}.tmp`;
    let handle: FileHandle | undefined;
    let renamed = false;

    try {
      handle = await open(tempPath, "wx", 0o600);
      await handle.writeFile(payload, "utf8");
      await handle.close();
      handle = undefined;

      await rename(tempPath, filePath);
      renamed = true;
    } finally {
      if (handle) {
        await handle.close().catch(() => {});
      }
      if (!renamed) {
        await unlink(tempPath).catch(() => {});
      }
    }
  }

  async function removeIfExists(filePath: string): Promise<void> {
    try {
      await unlink(filePath);
    } catch (err) {
      if (getFsErrorCode(err) !== "ENOENT") {
        throw err;
      }
    }
  }

  const datasetPath = (datasetId: string): string =>
    resolveSafePath("datasets", `${assertValidId(datasetId, "datasetId")}.json`);

  const datasetCasesPath = (datasetId: string): string =>
    resolveSafePath("datasets", `${assertValidId(datasetId, "datasetId")}.cases.json`);

  const scorersPath = (): string => resolveSafePath("scorers.json");

  const runPath = (runId: string): string =>
    resolveSafePath("runs", `${assertValidId(runId, "runId")}.json`);

  const runResultsPath = (runId: string): string =>
    resolveSafePath("runs", `${assertValidId(runId, "runId")}.results.json`);

  const runReviewsPath = (runId: string): string =>
    resolveSafePath("runs", `${assertValidId(runId, "runId")}.reviews.json`);

  async function deleteRunInternal(runId: string): Promise<void> {
    const mainFile = runPath(runId);
    const resultsFile = runResultsPath(runId);
    const reviewsFile = runReviewsPath(runId);

    await Promise.all([
      withPathQueue(mainFile, () => removeIfExists(mainFile)),
      withPathQueue(resultsFile, () => removeIfExists(resultsFile)),
      withPathQueue(reviewsFile, () => removeIfExists(reviewsFile)),
    ]);
  }

  async function listRunsInternal(datasetId?: string): Promise<EvalRun[]> {
    if (datasetId !== undefined) {
      assertValidId(datasetId, "datasetId");
    }

    const runsDir = resolveSafePath("runs");
    let entries: string[];
    try {
      entries = await readdir(runsDir);
    } catch (err) {
      if (getFsErrorCode(err) === "ENOENT") {
        return [];
      }
      throw err;
    }

    const result: EvalRun[] = [];
    for (const name of entries) {
      if (
        isHiddenFile(name) ||
        !name.endsWith(".json") ||
        name.endsWith(".results.json") ||
        name.endsWith(".reviews.json")
      ) {
        continue;
      }
      const filePath = resolveSafePath("runs", name);
      const run = await readJsonFile<EvalRun>(filePath);
      if (run && (datasetId === undefined || run.datasetId === datasetId)) {
        result.push(run);
      }
    }
    return result;
  }

  return {
    async listDatasets(): Promise<EvalDataset[]> {
      const datasetsDir = resolveSafePath("datasets");
      let entries: string[];
      try {
        entries = await readdir(datasetsDir);
      } catch (err) {
        if (getFsErrorCode(err) === "ENOENT") {
          return [];
        }
        throw err;
      }

      const result: EvalDataset[] = [];
      for (const name of entries) {
        if (isHiddenFile(name) || !name.endsWith(".json") || name.endsWith(".cases.json")) {
          continue;
        }
        const filePath = resolveSafePath("datasets", name);
        const dataset = await readJsonFile<EvalDataset>(filePath);
        if (dataset) {
          result.push(dataset);
        }
      }
      return result;
    },

    async getDataset(datasetId: string): Promise<EvalDataset | null> {
      const filePath = datasetPath(datasetId);
      return readJsonFile<EvalDataset>(filePath);
    },

    async saveDataset(dataset: EvalDataset): Promise<EvalDataset> {
      const filePath = datasetPath(dataset.id);
      const copy = structuredClone(dataset);
      await withPathQueue(filePath, () => writeJsonAtomic(filePath, copy));
      return structuredClone(copy);
    },

    async deleteDataset(datasetId: string): Promise<void> {
      const validDatasetId = assertValidId(datasetId, "datasetId");
      const dsFile = datasetPath(validDatasetId);
      const casesFile = datasetCasesPath(validDatasetId);

      await Promise.all([
        withPathQueue(dsFile, () => removeIfExists(dsFile)),
        withPathQueue(casesFile, () => removeIfExists(casesFile)),
      ]);

      const attachedRuns = await listRunsInternal(validDatasetId);
      for (const run of attachedRuns) {
        await deleteRunInternal(run.id);
      }
    },

    async listCases(datasetId: string, filter?: EvalCaseListFilter): Promise<EvalCase[]> {
      const filePath = datasetCasesPath(datasetId);
      const cases = (await readJsonFile<EvalCase[]>(filePath)) ?? [];
      return applyCaseFilter(cases, filter);
    },

    async getCase(datasetId: string, caseId: string): Promise<EvalCase | null> {
      assertValidId(caseId, "caseId");
      const filePath = datasetCasesPath(datasetId);
      const cases = (await readJsonFile<EvalCase[]>(filePath)) ?? [];
      return cases.find((item) => item.id === caseId) ?? null;
    },

    async upsertCases(datasetId: string, drafts: readonly EvalCaseDraft[]): Promise<EvalCase[]> {
      const validDatasetId = assertValidId(datasetId, "datasetId");
      for (const draft of drafts) {
        if (draft.id !== undefined) {
          assertValidId(draft.id, "caseId");
        }
      }

      const filePath = datasetCasesPath(validDatasetId);
      return withPathQueue(filePath, async () => {
        const existingCases = (await readJsonFile<EvalCase[]>(filePath)) ?? [];
        const byId = new Map<string, EvalCase>();
        for (const item of existingCases) {
          byId.set(item.id, item);
        }

        const upserted = mergeUpsertedCases(byId, validDatasetId, drafts);

        await writeJsonAtomic(filePath, Array.from(byId.values()));
        return upserted;
      });
    },

    async deleteCase(datasetId: string, caseId: string): Promise<void> {
      assertValidId(caseId, "caseId");
      const filePath = datasetCasesPath(datasetId);
      await withPathQueue(filePath, async () => {
        const existingCases = await readJsonFile<EvalCase[]>(filePath);
        if (!existingCases) {
          return;
        }
        const filtered = existingCases.filter((item) => item.id !== caseId);
        if (filtered.length !== existingCases.length) {
          await writeJsonAtomic(filePath, filtered);
        }
      });
    },

    async listScorers(): Promise<EvalScorerSpec[]> {
      const filePath = scorersPath();
      return (await readJsonFile<EvalScorerSpec[]>(filePath)) ?? [];
    },

    async getScorer(scorerId: string): Promise<EvalScorerSpec | null> {
      assertValidId(scorerId, "scorerId");
      const filePath = scorersPath();
      const all = (await readJsonFile<EvalScorerSpec[]>(filePath)) ?? [];
      return all.find((item) => item.id === scorerId) ?? null;
    },

    async saveScorer(scorer: EvalScorerSpec): Promise<EvalScorerSpec> {
      assertValidId(scorer.id, "scorerId");
      const filePath = scorersPath();
      const copy = structuredClone(scorer);
      await withPathQueue(filePath, async () => {
        const all = (await readJsonFile<EvalScorerSpec[]>(filePath)) ?? [];
        const index = all.findIndex((item) => item.id === copy.id);
        if (index >= 0) {
          all[index] = copy;
        } else {
          all.push(copy);
        }
        await writeJsonAtomic(filePath, all);
      });
      return structuredClone(copy);
    },

    async deleteScorer(scorerId: string): Promise<void> {
      assertValidId(scorerId, "scorerId");
      const filePath = scorersPath();
      await withPathQueue(filePath, async () => {
        const all = await readJsonFile<EvalScorerSpec[]>(filePath);
        if (!all) {
          return;
        }
        const filtered = all.filter((item) => item.id !== scorerId);
        if (filtered.length !== all.length) {
          await writeJsonAtomic(filePath, filtered);
        }
      });
    },

    async listRuns(datasetId?: string): Promise<EvalRun[]> {
      return listRunsInternal(datasetId);
    },

    async getRun(runId: string): Promise<EvalRun | null> {
      const filePath = runPath(runId);
      return readJsonFile<EvalRun>(filePath);
    },

    async saveRun(run: EvalRun): Promise<EvalRun> {
      assertValidId(run.datasetId, "datasetId");
      const filePath = runPath(run.id);
      const copy = structuredClone(run);
      await withPathQueue(filePath, () => writeJsonAtomic(filePath, copy));
      return structuredClone(copy);
    },

    async deleteRun(runId: string): Promise<void> {
      await deleteRunInternal(runId);
    },

    async listCaseResults(runId: string): Promise<EvalCaseResult[]> {
      const filePath = runResultsPath(runId);
      return (await readJsonFile<EvalCaseResult[]>(filePath)) ?? [];
    },

    async saveCaseResult(result: EvalCaseResult): Promise<EvalCaseResult> {
      assertValidId(result.caseId, "caseId");
      const filePath = runResultsPath(result.runId);
      const copy = structuredClone(result);
      await withPathQueue(filePath, async () => {
        const all = (await readJsonFile<EvalCaseResult[]>(filePath)) ?? [];
        const index = all.findIndex((item) => item.caseId === copy.caseId);
        if (index >= 0) {
          all[index] = copy;
        } else {
          all.push(copy);
        }
        await writeJsonAtomic(filePath, all);
      });
      return structuredClone(copy);
    },

    async listHumanReviews(runId: string): Promise<EvalHumanReview[]> {
      const filePath = runReviewsPath(runId);
      return (await readJsonFile<EvalHumanReview[]>(filePath)) ?? [];
    },

    async saveHumanReview(review: EvalHumanReview): Promise<EvalHumanReview> {
      assertValidId(review.caseId, "caseId");
      const filePath = runReviewsPath(review.runId);
      const copy = structuredClone(review);
      await withPathQueue(filePath, async () => {
        const all = (await readJsonFile<EvalHumanReview[]>(filePath)) ?? [];
        const index = all.findIndex(
          (item) => item.caseId === copy.caseId && item.reviewerId === copy.reviewerId,
        );
        if (index >= 0) {
          all[index] = copy;
        } else {
          all.push(copy);
        }
        await writeJsonAtomic(filePath, all);
      });
      return structuredClone(copy);
    },
  };
}
