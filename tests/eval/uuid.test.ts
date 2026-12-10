import { afterEach, describe, expect, it, vi } from "vitest";
import { createEvalEngine, memoryEvalStore } from "../../src/eval/server/index.js";

afterEach(() => vi.restoreAllMocks());

describe("eval ids", () => {
  it("generates dataset and case ids with globalThis.crypto.randomUUID", async () => {
    const spy = vi.spyOn(globalThis.crypto, "randomUUID");
    const generated = (): unknown[] => spy.mock.results.map((result) => result.value);
    const engine = createEvalEngine({ store: memoryEvalStore() });
    const dataset = await engine.createDataset({ name: "uuid" });
    expect(generated()).toContain(dataset.id);
    const [evalCase] = await engine.upsertCases(dataset.id, [{ input: { prompt: "hi" } }]);
    expect(generated()).toContain(evalCase?.id);
  });
});
