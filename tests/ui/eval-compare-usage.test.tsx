import { render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import type { EvalClient, EvalRun } from "../../src/eval/index.js";
import { EvalCompareView } from "../../src/ui/eval/eval-compare-view.js";
import { loadLab, runComparison } from "./helpers/eval-fixtures.js";

function run(id: string, label: string): EvalRun {
  return {
    id,
    datasetId: "ds-1",
    datasetRevision: 1,
    targetId: "target-1",
    scorerIds: [],
    status: "completed",
    config: { concurrency: 4, passThreshold: 0.85, caseTimeoutMs: 15_000 },
    label,
    createdAt: "2026-12-14T09:00:00.000Z",
    startedAt: "2026-12-14T09:00:01.000Z",
    completedAt: "2026-12-14T09:00:10.000Z",
  };
}

function createCompareClient(costUsdDelta: number) {
  const base = run("run-base", "Baseline");
  const candidate = run("run-cand", "Candidate");
  const client = {
    listDatasets: vi.fn(async () => []),
    listScorers: vi.fn(async () => []),
    listTargets: vi.fn(async () => []),
    listRuns: vi.fn(async () => [base, candidate]),
    listCases: vi.fn(async () => []),
    getRun: vi.fn(async (runId: string) => ({
      run: runId === "run-cand" ? candidate : base,
      results: [],
    })),
    compareRuns: vi.fn(async () => runComparison({ costUsdDelta, improvements: [] })),
  } as unknown as EvalClient;
  return client;
}

async function renderCostDelta(costUsdDelta: number): Promise<string> {
  const client = createCompareClient(costUsdDelta);
  const lab = await loadLab({ client });
  await lab.compareSelectedRuns("run-base", "run-cand");

  const { container } = render(() => <EvalCompareView controller={lab} />);
  await waitFor(() => {
    expect(container.querySelector("[data-eval-compare-grid]")).not.toBeNull();
  });

  const bar = screen.getByText("Total Cost").closest<HTMLElement>("[data-tone]");
  if (bar === null) {
    throw new Error("expected a Total Cost CompareBar");
  }
  return bar.textContent ?? "";
}

const POSITIVE_CASES: ReadonlyArray<readonly [number, string]> = [
  [0.05, "+$0.050"],
  [1.25, "+$1.25"],
  [0.042, "+$0.042"],
];

const TINY_CASES: ReadonlyArray<readonly [number, string]> = [
  [0.00002, "+<$0.0001"],
  [-0.00002, "-<$0.0001"],
];

describe("EvalCompareView cost deltas", () => {
  it.each(POSITIVE_CASES)("renders a positive signed cost delta for %s", async (delta, expected) => {
    const text = await renderCostDelta(delta);

    expect(text).toContain(expected);
    expect(text).not.toContain("$-");
  });

  it("renders a negative signed cost delta", async () => {
    const text = await renderCostDelta(-0.025);

    expect(text).toContain("-$0.025");
    expect(text).not.toContain("$-");
  });

  it.each(TINY_CASES)("renders a tiny signed cost delta for %s", async (delta, expected) => {
    const text = await renderCostDelta(delta);

    expect(text).toContain(expected);
  });

  it("renders an unsigned cost for a zero delta", async () => {
    const text = await renderCostDelta(0);

    expect(text).toContain("$0.00");
    expect(text).not.toContain("+$");
    expect(text).not.toContain("-$");
  });
});
