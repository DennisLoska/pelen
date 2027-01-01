import { render, screen, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { EvalCaseResult, EvalCustomScorerDescriptor, EvalDataset, EvalScorerSource, EvalScorerSpec } from "../../src/eval/index.js";
import { createEvalLab } from "../../src/ui/eval/create-eval-lab.js";
import { EvalCaseInspector } from "../../src/ui/eval/eval-case-inspector.js";
import { EvalRunLaunchDialog } from "../../src/ui/eval/eval-run-launch-dialog.js";
import { EvalRunWorkspace } from "../../src/ui/eval/eval-run-workspace.js";
import { EvalScorerStudio } from "../../src/ui/eval/eval-scorer-studio.js";
import { mockEvalClient } from "./helpers/eval-fixtures.js";

const at = "2027-01-01T00:00:00.000Z";
const code = "export default 1;\n\tconst last = true;\n";
const source = (key: string, patch: Partial<EvalScorerSource> = {}): EvalScorerSource => ({
  key, filename: `${key}.ts`, language: "ts", code, sha256: "a".repeat(64), origin: "app", ...patch,
});
const spec = (id: string, patch: Partial<EvalScorerSpec> = {}): EvalScorerSpec => ({
  id, name: id, kind: "custom", weight: 1, threshold: 0.5, hardFail: false, enabled: true, config: {}, ...patch,
});
const qualityInfo = { key: "quality", filename: "quality.ts", language: "ts", sha256: "a".repeat(64), origin: "app" } as const;
const QUALITY: EvalCustomScorerDescriptor = { id: "quality", name: "Quality", rules: [], parameters: [], source: qualityInfo };
const PLAIN: EvalCustomScorerDescriptor = { id: "plain", name: "Plain", rules: [], parameters: [] };
const SCORERS = [spec("linked", { name: "Linked", config: { customId: "quality" } }), spec("fast", { name: "Fast", kind: "latency_budget" }), spec("plain", { name: "Plain" })];
const dataset = (id: string, patch: Partial<EvalDataset> = {}): EvalDataset => ({ id, name: id, revision: 1, createdAt: at, updatedAt: at, ...patch });
const result: EvalCaseResult = {
  runId: "r", caseId: "c", status: "passed", score: 1, hardFailed: false, latencyMs: 1, completedAt: at,
  scorerResults: SCORERS.map(({ id, name, kind }) => ({ scorerId: id, scorerName: name, kind, score: 1, passed: true, hardFail: false, reason: "ok", latencyMs: 1 })),
};
const run = {
  id: "r", datasetId: "d", datasetRevision: 1, targetId: "t", scorerIds: ["linked", "fast", "plain"], status: "completed" as const,
  config: { concurrency: 1, passThreshold: 0.5, caseTimeoutMs: 1_000 }, createdAt: at,
};

async function setup(getScorerSource = vi.fn(async (key: string) => source(key))) {
  const listCustomScorers = vi.fn(async () => [QUALITY, PLAIN]);
  const client = mockEvalClient(
    { datasets: [dataset("d")], cases: { d: [] }, scorers: SCORERS, runs: [run], comparison: {} as never, resultsOf: () => [result] },
    {
      listCustomScorers,
      getRun: vi.fn(async () => ({ run, results: [result], changedScorerIds: ["linked"] })),
      getScorerSource,
    },
  );
  const lab = createRoot(() => createEvalLab({ client }));
  await lab.refresh();
  return { lab, client: { ...client, listCustomScorers }, getScorerSource, user: userEvent.setup() };
}

describe("scorer source in the studio", () => {
  it("loads on demand and shows read-only code with file name, line numbers and copy", async () => {
    const { lab, getScorerSource, user } = await setup();
    const { container } = render(() => <EvalScorerStudio controller={lab} />);
    expect(getScorerSource).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Source: Quality" }));
    expect(getScorerSource).toHaveBeenCalledExactlyOnceWith("quality", expect.any(AbortSignal));

    const view = (await screen.findByText("quality.ts")).closest<HTMLElement>("[data-scorer-source]")!;
    expect(view).toHaveTextContent("Your code");
    expect(view.querySelectorAll("[data-line-number]")).toHaveLength(code.split("\n").length);
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await user.click(within(view).getByRole("button", { name: /copy/i }));
    expect(writeText).toHaveBeenCalledWith(code);
    expect(view.querySelector("input, textarea, select, [contenteditable]")).toBeNull();
    expect(within(view).getAllByRole("button")).toHaveLength(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("offers built-in code by kind and nothing for a scorer without source", async () => {
    const { lab, getScorerSource, user } = await setup(vi.fn(async (key: string) => source(key, { origin: "builtin" })));
    render(() => <EvalScorerStudio controller={lab} />);
    await user.click(screen.getByRole("button", { name: /^Fast/ }));
    await user.click(screen.getByRole("button", { name: "Source: latency_budget" }));
    expect(getScorerSource).toHaveBeenCalledWith("latency_budget", expect.any(AbortSignal));
    expect(await screen.findByText("Built-in")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Plain/ }));
    expect(screen.queryByRole("button", { name: /^Source/ })).toBeNull();
  });

  it("offers another try after a failure", async () => {
    const getScorerSource = vi.fn(async (key: string) => source(key));
    getScorerSource.mockRejectedValueOnce(new Error("offline"));
    const { lab, user } = await setup(getScorerSource);
    render(() => <EvalScorerStudio controller={lab} />);
    await user.click(screen.getByRole("button", { name: "Source: Quality" }));
    expect(await screen.findByText("The source could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("quality.ts")).toBeInTheDocument();
  });
});

describe("without the list of Custom Scorers", () => {
  it("offers no source, because the server may run an override of the built-in kind", async () => {
    const { lab, client } = await setup();
    client.listCustomScorers.mockRejectedValue(new Error("offline"));
    const unknown = createRoot(() => createEvalLab({ client }));
    await unknown.refresh();
    await unknown.selectRun("r");
    expect(lab.customScorers()).toHaveLength(2);
    expect(unknown.customScorers()).toBeUndefined();
    render(() => <EvalScorerStudio controller={unknown} />);
    await userEvent.setup().click(screen.getByRole("button", { name: /^Fast/ }));
    render(() => <EvalRunWorkspace controller={unknown} />);
    expect(screen.queryByRole("button", { name: /^Source/ })).toBeNull();
  });
});

describe("scorer source in run results", () => {
  it("offers another try when the host's own loader rejects", async () => {
    const load = vi.fn(async () => source("quality"));
    load.mockRejectedValueOnce(new Error("404"));
    const user = userEvent.setup();
    render(() => <EvalCaseInspector result={{ ...result, scorerResults: result.scorerResults.slice(0, 1) }} scorerSource={() => load} />);
    await user.click(screen.getByRole("button", { name: "Source: Linked" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("quality.ts")).toBeInTheDocument();
  });

  it("opens the code of a result and flags a scorer that changed since the run", async () => {
    const { lab, user } = await setup();
    await lab.selectRun("r");
    const { container } = render(() => <EvalRunWorkspace controller={lab} />);
    const row = (id: string) => within(container.querySelector<HTMLElement>(`[data-scorer-id="${id}"]`)!);
    expect(row("linked").getByText("Source changed since this run")).toBeInTheDocument();
    expect(row("fast").queryByText("Source changed since this run")).toBeNull();
    expect(row("plain").queryByRole("button", { name: /^Source/ })).toBeNull();
    await user.click(row("linked").getByRole("button", { name: "Source: Linked" }));
    expect(await row("linked").findByText("quality.ts")).toBeInTheDocument();
    await lab.selectRun(undefined);
    expect(lab.changedScorerIds()).toEqual([]);
  });
});

describe("EvalRunLaunchDialog dataset scorers", () => {
  it("preselects the dataset's enabled scorers and follows a dataset change", async () => {
    const user = userEvent.setup();
    const onLaunch = vi.fn();
    render(() => (
      <EvalRunLaunchDialog
        open
        onOpenChange={() => {}}
        datasets={[dataset("own", { scorerIds: ["fast", "off"] }), dataset("all")]}
        targets={[{ id: "t", name: "T" }]}
        scorers={[...SCORERS, spec("off", { enabled: false })]}
        onLaunch={onLaunch}
      />
    ));
    expect(screen.getByText("1 of 4 selected")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: /Dataset/ }));
    await user.click(await screen.findByRole("option", { name: "all" }));
    expect(screen.getByText("3 of 4 selected")).toBeInTheDocument();
  });
});
