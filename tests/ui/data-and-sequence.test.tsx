import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DataTable,
  SequenceCard,
  type DataTableColumn,
  type SequenceSnapshot,
  type SequenceStep,
  type SequenceTone,
} from "../../src/ui/index.js";

interface ModelRow {
  id: string;
  name: string;
  provider: string;
  latencyMs: number;
  notes: string;
}

const SAMPLE_ROWS: ModelRow[] = [
  { id: "1", name: "Beta", provider: "Anthropic", latencyMs: 120, notes: "Balanced tier" },
  { id: "2", name: "Alpha", provider: "OpenAI", latencyMs: 45, notes: "Fastest edge" },
  { id: "3", name: "Gamma", provider: "Google", latencyMs: 240, notes: "Deep reasoning" },
];

const BASE_COLUMNS: DataTableColumn<ModelRow>[] = [
  { key: "name", header: "Model", sortable: true, accessor: (r) => r.name },
  {
    key: "provider",
    header: "Provider",
    cell: (r) => <span data-testid={`provider-${r.id}`}>{r.provider.toUpperCase()}</span>,
    accessor: (r) => r.provider,
  },
  {
    key: "latencyMs",
    header: "Latency",
    sortable: true,
    align: "right",
    width: "120px",
    accessor: (r) => r.latencyMs,
    cell: (r) => <span class="tabular-nums">{r.latencyMs} ms</span>,
  },
  {
    key: "notes",
    header: "Notes",
    hideOnMobileCard: true,
    accessor: (r) => r.notes,
  },
];

function getBodyRowTexts(table: HTMLElement): string[][] {
  const tbody = table.querySelector("tbody");
  if (!tbody) return [];
  return Array.from(tbody.querySelectorAll("tr")).map((tr) =>
    Array.from(tr.querySelectorAll("td")).map((td) => td.textContent?.trim() ?? ""),
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("DataTable", () => {
  it("renders table primitives, custom cells, toolbar slot, and supports the data prop alias", () => {
    const { unmount } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        toolbar={<button type="button">Export CSV</button>}
      />
    ));

    const table = screen.getByRole("table");
    expect(within(table).getByText("Model")).toBeInTheDocument();
    expect(within(table).getByText("Latency")).toBeInTheDocument();
    expect(within(table).getByTestId("provider-2")).toHaveTextContent("OPENAI");
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    expect(getBodyRowTexts(table).map((cells) => cells[0])).toEqual(["Beta", "Alpha", "Gamma"]);
    unmount();

    render(() => (
      <DataTable
        data={SAMPLE_ROWS.slice(0, 2)}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
      />
    ));
    const aliasTable = screen.getByRole("table");
    expect(getBodyRowTexts(aliasTable).map((cells) => cells[0])).toEqual(["Beta", "Alpha"]);
  });

  it("cycles column sorting asc -> desc -> none with aria-sort and numeric ordering", async () => {
    render(() => (
      <DataTable
        rows={SAMPLE_ROWS}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
      />
    ));

    const table = screen.getByRole("table");
    const modelHeader = within(table).getByRole("columnheader", { name: /model/i });
    const modelSortBtn = within(modelHeader).getByRole("button");

    expect(modelHeader.getAttribute("aria-sort")).not.toBe("ascending");
    expect(modelHeader.getAttribute("aria-sort")).not.toBe("descending");

    // 1st click: ascending
    await fireEvent.click(modelSortBtn);
    expect(modelHeader).toHaveAttribute("aria-sort", "ascending");
    expect(getBodyRowTexts(table).map((cells) => cells[0])).toEqual(["Alpha", "Beta", "Gamma"]);

    // 2nd click: descending
    await fireEvent.click(modelSortBtn);
    expect(modelHeader).toHaveAttribute("aria-sort", "descending");
    expect(getBodyRowTexts(table).map((cells) => cells[0])).toEqual(["Gamma", "Beta", "Alpha"]);

    // 3rd click: none (restores original order)
    await fireEvent.click(modelSortBtn);
    expect([null, "none"]).toContain(modelHeader.getAttribute("aria-sort"));
    expect(getBodyRowTexts(table).map((cells) => cells[0])).toEqual(["Beta", "Alpha", "Gamma"]);

    // Numeric sorting on Latency (45 < 120 < 240, not lexicographic "120" < "240" < "45")
    const latencyHeader = within(table).getByRole("columnheader", { name: /latency/i });
    const latencySortBtn = within(latencyHeader).getByRole("button");
    await fireEvent.click(latencySortBtn);
    expect(latencyHeader).toHaveAttribute("aria-sort", "ascending");
    expect(getBodyRowTexts(table).map((cells) => cells[0])).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("filters rows via searchable role=searchbox with custom placeholder and restores on clear", async () => {
    render(() => (
      <DataTable
        rows={SAMPLE_ROWS}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        searchable
        searchPlaceholder="Filter models..."
        emptyState={<div>No matching models</div>}
      />
    ));

    const search = screen.getByRole("searchbox");
    expect(search).toHaveAttribute("placeholder", "Filter models...");

    await fireEvent.input(search, { target: { value: "beta" } });
    await waitFor(() => {
      const table = screen.getByRole("table");
      expect(getBodyRowTexts(table).map((cells) => cells[0])).toEqual(["Beta"]);
    });

    await fireEvent.input(search, { target: { value: "nonexistent-xyz" } });
    await waitFor(() => {
      expect(screen.getByText("No matching models")).toBeInTheDocument();
    });

    await fireEvent.input(search, { target: { value: "" } });
    await waitFor(() => {
      const table = screen.getByRole("table");
      expect(getBodyRowTexts(table)).toHaveLength(3);
    });
  });

  it("supports density toggle, stickyHeader, and onRowClick callback", async () => {
    const onRowClick = vi.fn();
    const { container } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        density="default"
        densityToggle
        stickyHeader
        onRowClick={onRowClick}
      />
    ));

    const thead = container.querySelector("thead");
    const firstTh = container.querySelector("th");
    const hasSticky =
      (thead?.className ?? "").includes("sticky") || (firstTh?.className ?? "").includes("sticky");
    expect(hasSticky).toBe(true);

    const densityBtn = screen.getByRole("button", { name: /compact|density|comfortable|default/i });
    const hadCompactBefore = container.querySelector('[data-density="compact"]') !== null;
    expect(hadCompactBefore).toBe(false);

    await fireEvent.click(densityBtn);
    const hasCompactAfter =
      container.querySelector('[data-density="compact"]') !== null ||
      densityBtn.getAttribute("aria-pressed") === "true";
    expect(hasCompactAfter).toBe(true);

    const table = screen.getByRole("table");
    const alphaCell = within(table).getByText("Alpha");
    await fireEvent.click(alphaCell.closest("tr")!);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(SAMPLE_ROWS[1]);
  });

  it("renders loading skeletons and custom/default emptyState", () => {
    const { container, unmount } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        loading
      />
    ));

    // When loading, real row text should not be rendered and skeletons/busy indicators should appear
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    const hasSkeletonOrBusy =
      container.querySelector('[aria-busy="true"]') !== null ||
      container.querySelector(".animate-pulse") !== null ||
      container.querySelector('[data-loading="true"]') !== null;
    expect(hasSkeletonOrBusy).toBe(true);
    unmount();

    const { unmount: unmountEmpty } = render(() => (
      <DataTable
        rows={[]}
        getRowId={(r: ModelRow) => r.id}
        columns={BASE_COLUMNS}
        emptyState={<div>No models configured yet</div>}
      />
    ));
    expect(screen.getByText("No models configured yet")).toBeInTheDocument();
    unmountEmpty();

    render(() => (
      <DataTable
        rows={[]}
        getRowId={(r: ModelRow) => r.id}
        columns={BASE_COLUMNS}
      />
    ));
    expect(screen.getByText(/no (results|data|rows|items)/i)).toBeInTheDocument();
  });

  it("renders stacked mobile label/value cards in responsive='stack' mode and respects hideOnMobileCard", () => {
    const { container, unmount } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS.slice(0, 2)}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        responsive="stack"
      />
    ));

    const table = screen.getByRole("table");
    expect(within(table).getByText("Balanced tier")).toBeInTheDocument();

    // Mobile stacked card view should be present alongside the sm: table
    const mobileStack =
      container.querySelector('[data-responsive-view="stack"]') ??
      container.querySelector(".sm\\:hidden");
    expect(mobileStack).not.toBeNull();
    expect(within(mobileStack as HTMLElement).getByText("Beta")).toBeInTheDocument();
    expect(within(mobileStack as HTMLElement).getByText("Alpha")).toBeInTheDocument();
    // hideOnMobileCard: true hides the Notes column from stacked mobile cards
    expect(within(mobileStack as HTMLElement).queryByText("Balanced tier")).not.toBeInTheDocument();
    unmount();

    const { container: scrollContainer } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS.slice(0, 2)}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        responsive="scroll"
      />
    ));
    expect(scrollContainer.querySelector('[data-responsive-view="stack"]')).toBeNull();
    expect(scrollContainer.querySelector(".sm\\:hidden")).toBeNull();
  });

  it("passes vitest-axe with zero accessibility violations", async () => {
    const { container } = render(() => (
      <main>
        <DataTable
          rows={SAMPLE_ROWS}
          getRowId={(r) => r.id}
          columns={BASE_COLUMNS}
          searchable
          densityToggle
          responsive="stack"
        />
      </main>
    ));

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("SequenceCard", () => {
  const ALL_TONES: SequenceTone[] = [
    "pending",
    "running",
    "ok",
    "resumed",
    "skipped",
    "warning",
    "failed",
    "interrupted",
  ];

  it("renders flat steps with all 8 tones, custom icons, metric chips, progress bar, and vertical/horizontal orientations", () => {
    const steps: SequenceStep[] = ALL_TONES.map((tone, i) => ({
      id: `step-${tone}`,
      label: `Step ${tone}`,
      tone,
      ...(i === 0 ? { icon: <span data-testid="custom-step-icon">*</span> } : {}),
      ...(tone === "ok"
        ? {
            durationMs: 1200,
            metrics: [
              { label: "bundle", value: "18 KB" },
              { label: "files", value: "4" },
            ],
          }
        : {}),
    }));

    const snapshot: SequenceSnapshot = {
      title: "Deploy Pipeline",
      status: "warning",
      steps,
    };

    const { container, unmount } = render(() => <SequenceCard snapshot={snapshot} />);

    expect(screen.getByText("Deploy Pipeline")).toBeInTheDocument();
    expect(container.querySelector('[data-orientation="vertical"]')).not.toBeNull();
    expect(screen.getByTestId("custom-step-icon")).toBeInTheDocument();
    expect(screen.getByText("18 KB")).toBeInTheDocument();

    for (const tone of ALL_TONES) {
      expect(screen.getByText(`Step ${tone}`)).toBeInTheDocument();
      expect(container.querySelector(`[data-tone="${tone}"]`)).not.toBeNull();
    }

    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    unmount();

    const { container: horizontalContainer } = render(() => (
      <SequenceCard snapshot={snapshot} orientation="horizontal" />
    ));
    expect(horizontalContainer.querySelector('[data-orientation="horizontal"]')).not.toBeNull();
    expect(screen.getByText("Deploy Pipeline")).toBeInTheDocument();
    expect(screen.getByText("18 KB")).toBeInTheDocument();
  });

  it("supports collapsible stage groups", async () => {
    const snapshot: SequenceSnapshot = {
      title: "Release Pipeline",
      status: "ok",
      groups: [
        {
          id: "g1",
          label: "Verification",
          collapsible: true,
          steps: [
            { id: "s1", label: "Build Bundle", tone: "ok", durationMs: 1200 },
            { id: "s2", label: "Run Unit Tests", tone: "ok", durationMs: 3400 },
          ],
        },
        {
          id: "g2",
          label: "Publish",
          collapsible: true,
          defaultCollapsed: true,
          steps: [{ id: "s3", label: "Upload Tarball", tone: "pending" }],
        },
      ],
    };

    render(() => <SequenceCard snapshot={snapshot} />);

    const verifyToggle = screen.getByRole("button", { name: /verification/i });
    expect(verifyToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Build Bundle")).toBeInTheDocument();

    // Collapse Verification group
    await fireEvent.click(verifyToggle);
    expect(verifyToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Build Bundle")).not.toBeInTheDocument();

    // Re-expand Verification group
    await fireEvent.click(verifyToggle);
    expect(verifyToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Build Bundle")).toBeInTheDocument();

    // Publish group starts collapsed
    const publishToggle = screen.getByRole("button", { name: /publish/i });
    expect(publishToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Upload Tarball")).not.toBeInTheDocument();

    await fireEvent.click(publishToggle);
    expect(publishToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Upload Tarball")).toBeInTheDocument();
  });

  it("runs a single shared 1s tabular-nums live elapsed clock only while running and cleans it up on unmount", () => {
    vi.useFakeTimers();
    const baseNow = new Date("2026-12-07T12:00:10.000Z").getTime();
    vi.setSystemTime(baseNow);

    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");

    // Idle snapshot: should NOT start any 1s interval
    const idleSnapshot: SequenceSnapshot = {
      title: "Completed Job",
      status: "ok",
      steps: [{ id: "done", label: "Done", tone: "ok", durationMs: 2500 }],
    };
    const { unmount: unmountIdle } = render(() => <SequenceCard snapshot={idleSnapshot} />);
    expect(setIntervalSpy).not.toHaveBeenCalled();
    unmountIdle();

    // Running snapshot with multiple running steps: should start ONLY ONE shared 1s interval
    const runningSnapshot: SequenceSnapshot = {
      title: "Live Build",
      status: "running",
      startedAt: baseNow - 5000,
      steps: [
        { id: "a", label: "Compile Client", tone: "running", startedAt: baseNow - 5000 },
        { id: "b", label: "Compile Server", tone: "running", startedAt: baseNow - 2000 },
      ],
    };

    const { container, unmount } = render(() => <SequenceCard snapshot={runningSnapshot} />);

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy.mock.calls[0]?.[1]).toBe(1000);
    expect(container.querySelector(".tabular-nums")).not.toBeNull();

    const textBefore = container.textContent ?? "";
    expect(textBefore).toMatch(/(5s|0:05|5\.0s)/);

    vi.advanceTimersByTime(3000);
    const textAfter = container.textContent ?? "";
    expect(textAfter).not.toBe(textBefore);
    expect(textAfter).toMatch(/(8s|0:08|8\.0s)/);

    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();
  });

  it("passes vitest-axe with zero accessibility violations in vertical and horizontal modes", async () => {
    const snapshot: SequenceSnapshot = {
      title: "Verification Pipeline",
      status: "ok",
      groups: [
        {
          id: "g1",
          label: "Checks",
          collapsible: true,
          steps: [
            {
              id: "s1",
              label: "Typecheck",
              tone: "ok",
              durationMs: 900,
              metrics: [{ label: "errors", value: "0" }],
            },
            { id: "s2", label: "Lint", tone: "warning", durationMs: 400 },
          ],
        },
      ],
    };

    const { container: vContainer, unmount } = render(() => (
      <main>
        <SequenceCard snapshot={snapshot} orientation="vertical" />
      </main>
    ));
    expect(await axe(vContainer)).toHaveNoViolations();
    unmount();

    const { container: hContainer } = render(() => (
      <main>
        <SequenceCard snapshot={snapshot} orientation="horizontal" />
      </main>
    ));
    expect(await axe(hContainer)).toHaveNoViolations();
  });
});
