import type { EvalEngine } from "../../src/eval/server/engine.js";

/** A fake Evaluation Engine with call counters; override any method for a specific test. */
export function fakeEvalEngine(overrides: Record<string, unknown> = {}): {
  engine: EvalEngine;
  calls: { listDatasets: number; createDataset: number; cancelRun: number; importJsonl: number };
} {
  const calls = { listDatasets: 0, createDataset: 0, cancelRun: 0, importJsonl: 0 };
  const engine = {
    async listDatasets() {
      calls.listDatasets += 1;
      return [];
    },
    async createDataset() {
      calls.createDataset += 1;
      return {};
    },
    async updateDataset() {
      return {};
    },
    async deleteDataset() {
      return undefined;
    },
    async importJsonl() {
      calls.importJsonl += 1;
      return { dataset: {}, imported: 0 };
    },
    async cancelRun() {
      calls.cancelRun += 1;
      return {};
    },
    async getRun(runId: string) {
      return {
        run: {
          id: runId,
          datasetId: "d1",
          datasetRevision: 1,
          targetId: "t1",
          scorerIds: [],
          status: "running",
          config: {},
          createdAt: new Date(0).toISOString(),
        },
        results: [],
      };
    },
    subscribeRun() {
      return () => {};
    },
    ...overrides,
  };
  return { engine: engine as unknown as EvalEngine, calls };
}

/** Reads response chunks until `until` sees enough text, the stream ends, or the timeout elapses. */
export async function readChunks(
  res: Response,
  until: (text: string) => boolean,
  timeoutMs = 2_000,
): Promise<{ text: string; ended: boolean; cancel: () => Promise<void> }> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let ended = false;
  const deadline = Date.now() + timeoutMs;
  while (!until(text) && Date.now() < deadline) {
    const remaining = Math.max(0, deadline - Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<{ done: true; value: undefined }>((resolve) => {
      timer = setTimeout(() => resolve({ done: true, value: undefined }), remaining);
    });
    const result = await Promise.race([reader.read(), timeout]);
    if (timer !== undefined) clearTimeout(timer);
    if (result.done) {
      if (Date.now() < deadline) ended = true;
      break;
    }
    text += decoder.decode(result.value, { stream: true });
  }
  return { text, ended, cancel: () => reader.cancel().catch(() => {}) };
}

/** Counts `event: snapshot` frames in a streamed body. */
export function countSnapshots(text: string): number {
  return (text.match(/^event: snapshot$/gm) ?? []).length;
}
