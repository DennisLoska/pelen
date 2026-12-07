import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, unlink, type FileHandle } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

import type {
  EvalCase,
  EvalCaseDraft,
  EvalCaseResult,
  EvalDataset,
  EvalHumanReview,
  EvalModality,
  EvalRun,
  EvalScorerSpec,
} from "../../index.js";
import { EvalEngineError } from "../errors.js";
import type { EvalCaseListFilter, EvalStore } from "./types.js";

export interface FileEvalStoreOptions {
  dir: string;
  maxBytesPerFile?: number;
}

const DEFAULT_MAX_BYTES_PER_FILE = 20_971_520;
const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function getFsErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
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

function caseMatchesModality(evalCase: EvalCase, modality: EvalModality): boolean {
  const inputArtifacts = evalCase.input.artifacts ?? [];
  const expectedArtifacts = evalCase.expected?.artifacts ?? [];
  const totalArtifacts = inputArtifacts.length + expectedArtifacts.length;
  if (totalArtifacts === 0) {
    return modality === "text";
  }
  return (
    inputArtifacts.some((artifact) => artifact.kind === modality) ||
    expectedArtifacts.some((artifact) => artifact.kind === modality)
  );
}

function caseMatchesSearch(evalCase: EvalCase, needle: string): boolean {
  const haystacks: Array<string | undefined> = [
    evalCase.id,
    evalCase.externalId,
    evalCase.input.prompt,
    evalCase.input.systemPrompt,
    evalCase.expected?.text,
    evalCase.expected?.label,
    evalCase.expected?.rubric,
  ];
  if (evalCase.input.messages) {
    for (const msg of evalCase.input.messages) {
      haystacks.push(msg.content);
    }
  }
  if (evalCase.tags) {
    for (const tag of evalCase.tags) {
      haystacks.push(tag);
    }
  }
  return haystacks.some((value) => value !== undefined && value.toLowerCase().includes(needle));
}

function applyCaseFilter(cases: readonly EvalCase[], filter?: EvalCaseListFilter): EvalCase[] {
  let filtered = [...cases];
  if (!filter) {
    return filtered;
  }

  if (filter.caseIds && filter.caseIds.length > 0) {
    const allowed = new Set(filter.caseIds);
    filtered = filtered.filter((item) => allowed.has(item.id));
  }

  if (filter.tags && filter.tags.length > 0) {
    const requiredTags = filter.tags;
    filtered = filtered.filter((item) => {
      const itemTags = item.tags ?? [];
      return requiredTags.every((tag) => itemTags.includes(tag));
    });
  }

  if (filter.modality !== undefined) {
    const targetModality = filter.modality;
    filtered = filtered.filter((item) => caseMatchesModality(item, targetModality));
  }

  if (filter.search !== undefined) {
    const needle = filter.search.trim().toLowerCase();
    if (needle.length > 0) {
      filtered = filtered.filter((item) => caseMatchesSearch(item, needle));
    }
  }

  if (filter.limit !== undefined && Number.isFinite(filter.limit)) {
    filtered = filtered.slice(0, Math.max(0, Math.floor(filter.limit)));
  }

  return filtered;
}

/**
 * File-backed JSON `EvalStore` with strict ID validation, path containment checks,
 * per-path async write queues, atomic temp-file writes, and size limits.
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
    try {
      raw = await readFile(filePath, "utf8");
    } catch (err) {
      if (getFsErrorCode(err) === "ENOENT") {
        return null;
      }
      throw err;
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

    const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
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
        if (!name.endsWith(".json") || name.endsWith(".cases.json")) {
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

        const now = new Date().toISOString();
        const upserted: EvalCase[] = [];

        for (const draft of drafts) {
          let existing: EvalCase | undefined;
          if (draft.externalId !== undefined) {
            for (const candidate of byId.values()) {
              if (candidate.externalId === draft.externalId) {
                existing = candidate;
                break;
              }
            }
          }
          if (!existing && draft.id !== undefined) {
            existing = byId.get(draft.id);
          }

          const id = existing?.id ?? draft.id ?? randomUUID();
          const externalId = draft.externalId ?? existing?.externalId;
          const nextCase: EvalCase = {
            id,
            datasetId: validDatasetId,
            ...(externalId !== undefined ? { externalId } : {}),
            input: structuredClone(draft.input),
            ...(draft.expected !== undefined ? { expected: structuredClone(draft.expected) } : {}),
            ...(draft.tags !== undefined ? { tags: [...draft.tags] } : {}),
            ...(draft.metadata !== undefined ? { metadata: structuredClone(draft.metadata) } : {}),
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };

          byId.set(id, nextCase);
          upserted.push(structuredClone(nextCase));
        }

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
