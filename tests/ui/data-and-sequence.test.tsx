import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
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
import { formatDurationMs } from "../../src/ui/sequence/sequence-helpers.js";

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

  it("keeps JSX col.header intact in desktop <th> and every stacked mobile card", () => {
    const jsxColumns: DataTableColumn<ModelRow>[] = [
      {
        key: "name",
        header: <span data-header-kind="model">Model Name</span>,
        accessor: (r) => r.name,
      },
      {
        key: "provider",
        header: <strong data-header-kind="provider">Provider</strong>,
        accessor: (r) => r.provider,
      },
    ];

    const { container } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS}
        getRowId={(r) => r.id}
        columns={jsxColumns}
        responsive="stack"
      />
    ));

    const desktopHeaders = Array.from(container.querySelectorAll("thead th"));
    expect(desktopHeaders.map((th) => th.textContent?.trim())).toEqual(["Model Name", "Provider"]);
    expect(desktopHeaders[0]?.querySelector('[data-header-kind="model"]')).not.toBeNull();
    expect(desktopHeaders[1]?.querySelector('[data-header-kind="provider"]')).not.toBeNull();

    const mobileCards = Array.from(
      container.querySelectorAll('[data-responsive-view="stack"] [data-row-id]'),
    );
    expect(mobileCards).toHaveLength(SAMPLE_ROWS.length);
    for (const card of mobileCards) {
      const terms = Array.from(card.querySelectorAll("dt"));
      expect(terms.map((dt) => dt.textContent?.trim())).toEqual(["Model Name", "Provider"]);
    }
  });

  it("supports keyboard Enter and Space row activation on desktop rows and mobile cards, plus reactive onRowClick and emptyState updates", async () => {
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();
    const [handler, setHandler] = createSignal<((row: ModelRow) => void) | undefined>(undefined);
    const [rows, setRows] = createSignal<ModelRow[]>(SAMPLE_ROWS.slice(0, 2));
    const [useAltEmpty, setUseAltEmpty] = createSignal(false);

    const { container } = render(() => (
      <DataTable
        rows={rows()}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        responsive="stack"
        onRowClick={handler()}
        emptyState={
          useAltEmpty() ? (
            <div data-testid="empty-b">Updated empty state</div>
          ) : (
            <div data-testid="empty-a">First empty state</div>
          )
        }
      />
    ));

    const table = screen.getByRole("table");
    const firstDesktopRow = table.querySelector("tbody tr") as HTMLTableRowElement;
    const firstMobileCard = container.querySelector(
      '[data-responsive-view="stack"] [data-row-id="1"]',
    ) as HTMLDivElement;

    // Initially no onRowClick -> not focusable or role=button
    expect(firstDesktopRow.hasAttribute("tabindex")).toBe(false);
    expect(firstMobileCard.getAttribute("role")).toBeNull();

    // Reactively attach onRowClick
    setHandler(() => firstHandler);
    expect(firstDesktopRow.getAttribute("tabindex")).toBe("0");
    expect(firstMobileCard.getAttribute("tabindex")).toBe("0");
    expect(firstMobileCard.getAttribute("role")).toBe("button");

    await fireEvent.keyDown(firstDesktopRow, { key: "Enter" });
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(firstHandler).toHaveBeenLastCalledWith(SAMPLE_ROWS[0]);

    await fireEvent.keyDown(firstMobileCard, { key: " " });
    expect(firstHandler).toHaveBeenCalledTimes(2);
    expect(firstHandler).toHaveBeenLastCalledWith(SAMPLE_ROWS[0]);

    // Reactively swap onRowClick handler and verify unconditional click binding picks up the new handler
    setHandler(() => secondHandler);
    await fireEvent.click(firstDesktopRow);
    expect(secondHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenLastCalledWith(SAMPLE_ROWS[0]);

    // Verify reactive emptyState swaps DOM element when emptyState JSX changes while remaining truthy
    setRows([]);
    expect(screen.getByTestId("empty-a")).toHaveTextContent("First empty state");
    setUseAltEmpty(true);
    expect(screen.getByTestId("empty-b")).toHaveTextContent("Updated empty state");
    expect(screen.queryByTestId("empty-a")).not.toBeInTheDocument();
  });

  it("handles NaN, ±Infinity, extreme numbers, invalid Dates, and non-finite custom sortFn safely", async () => {
    interface EdgeRow {
      id: string;
      score: number | null;
      recordedAt: Date | null;
    }

    const edgeRows: EdgeRow[] = [
      { id: "nan", score: Number.NaN, recordedAt: new Date("invalid") },
      { id: "pos-inf", score: Number.POSITIVE_INFINITY, recordedAt: new Date("2026-06-01T00:00:00Z") },
      { id: "max", score: Number.MAX_VALUE, recordedAt: new Date("2026-03-01T00:00:00Z") },
      { id: "null", score: null, recordedAt: null },
      { id: "neg-inf", score: Number.NEGATIVE_INFINITY, recordedAt: new Date("2026-01-01T00:00:00Z") },
      { id: "neg-max", score: -Number.MAX_VALUE, recordedAt: new Date("2026-02-01T00:00:00Z") },
    ];

    const edgeColumns: DataTableColumn<EdgeRow>[] = [
      { key: "id", header: "ID", accessor: (r) => r.id },
      { key: "score", header: "Score", sortable: true, accessor: (r) => r.score },
      { key: "recordedAt", header: "Recorded", sortable: true, accessor: (r) => r.recordedAt },
      {
        key: "badCustom",
        header: "Custom",
        sortable: true,
        accessor: (r) => r.id,
        sortFn: () => Number.NaN,
      },
    ];

    render(() => (
      <DataTable rows={edgeRows} getRowId={(r) => r.id} columns={edgeColumns} />
    ));

    const table = screen.getByRole("table");
    const scoreBtn = within(within(table).getByRole("columnheader", { name: /score/i })).getByRole("button");

    // Asc: -Infinity < -MAX_VALUE < MAX_VALUE < +Infinity, followed stably by NaN then null
    await fireEvent.click(scoreBtn);
    expect(getBodyRowTexts(table).map((c) => c[0])).toEqual([
      "neg-inf",
      "neg-max",
      "max",
      "pos-inf",
      "nan",
      "null",
    ]);

    // Desc: missing/NaN values flip to front stably, then +Infinity > MAX_VALUE > -MAX_VALUE > -Infinity
    await fireEvent.click(scoreBtn);
    expect(getBodyRowTexts(table).map((c) => c[0])).toEqual([
      "nan",
      "null",
      "pos-inf",
      "max",
      "neg-max",
      "neg-inf",
    ]);

    // Date sorting with invalid Date normalized alongside null
    const dateBtn = within(within(table).getByRole("columnheader", { name: /recorded/i })).getByRole("button");
    await fireEvent.click(dateBtn);
    expect(getBodyRowTexts(table).map((c) => c[0])).toEqual([
      "neg-inf",
      "neg-max",
      "max",
      "pos-inf",
      "nan",
      "null",
    ]);

    // Custom sortFn returning NaN preserves original row index order stably
    const customBtn = within(within(table).getByRole("columnheader", { name: /custom/i })).getByRole("button");
    await fireEvent.click(customBtn);
    expect(getBodyRowTexts(table).map((c) => c[0])).toEqual([
      "nan",
      "pos-inf",
      "max",
      "null",
      "neg-inf",
      "neg-max",
    ]);
  });

  it("ignores onRowClick when clicking nested interactive elements in desktop rows and mobile cards", async () => {
    const onRowClick = vi.fn();
    const onActionClick = vi.fn();

    const interactiveColumns: DataTableColumn<ModelRow>[] = [
      { key: "name", header: "Model", accessor: (r) => r.name },
      {
        key: "actions",
        header: "Actions",
        cell: (r) => (
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid={`btn-${r.id}`}
              onClick={() => onActionClick(r.id)}
            >
              <span>Inspect</span>
            </button>
            <a href={`#model-${r.id}`} data-testid={`link-${r.id}`}>
              Docs
            </a>
            <input type="checkbox" aria-label={`Select ${r.name}`} data-testid={`check-${r.id}`} />
          </div>
        ),
      },
    ];

    const { container } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS.slice(0, 2)}
        getRowId={(r) => r.id}
        columns={interactiveColumns}
        responsive="stack"
        onRowClick={onRowClick}
      />
    ));

    const table = screen.getByRole("table");
    const desktopRow = table.querySelector('tbody tr[data-row-id="1"]') as HTMLElement;
    const mobileCard = container.querySelector(
      '[data-responsive-view="stack"] [data-row-id="1"]',
    ) as HTMLElement;

    // Clicking nested button span, link, or input in desktop row must NOT fire onRowClick
    const desktopBtnSpan = within(desktopRow).getByTestId("btn-1").querySelector("span")!;
    await fireEvent.click(desktopBtnSpan);
    await fireEvent.click(within(desktopRow).getByTestId("link-1"));
    await fireEvent.click(within(desktopRow).getByTestId("check-1"));
    expect(onActionClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();

    // Clicking plain text cell in desktop row DOES fire onRowClick
    await fireEvent.click(within(desktopRow).getByText("Beta"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenLastCalledWith(SAMPLE_ROWS[0]);

    // Clicking nested button or link inside mobile card must NOT fire onRowClick
    await fireEvent.click(within(mobileCard).getByTestId("btn-1"));
    await fireEvent.click(within(mobileCard).getByTestId("link-1"));
    expect(onRowClick).toHaveBeenCalledTimes(1);

    // Clicking non-interactive content inside mobile card DOES fire onRowClick (card itself has role="button")
    await fireEvent.click(within(mobileCard).getByText("Beta"));
    expect(onRowClick).toHaveBeenCalledTimes(2);
    expect(onRowClick).toHaveBeenLastCalledWith(SAMPLE_ROWS[0]);
  });

  it("does not trap stickyHeader inside overflow-hidden or nested overflow-auto wrappers", () => {
    const { container } = render(() => (
      <DataTable
        rows={SAMPLE_ROWS}
        getRowId={(r) => r.id}
        columns={BASE_COLUMNS}
        stickyHeader
      />
    ));

    const table = screen.getByRole("table");
    const root = container.firstElementChild as HTMLElement;
    let node: HTMLElement | null = table.parentElement;
    const wrappers: HTMLElement[] = [];
    while (node && node !== root) {
      wrappers.push(node);
      node = node.parentElement;
    }

    // Single wrapper div using overflow-clip (no overflow-hidden or overflow-auto scroll trap)
    expect(wrappers).toHaveLength(1);
    expect(wrappers[0]?.className).toContain("overflow-clip");
    expect(wrappers[0]?.className).not.toContain("overflow-hidden");
    expect(wrappers[0]?.className).not.toContain("overflow-auto");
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

  it("applies data-tone and semantic styling to SequenceMetricChip and SequenceGroup tones", () => {
    const snapshot: SequenceSnapshot = {
      title: "Tone Propagation",
      status: "warning",
      groups: [
        {
          id: "g-warn",
          label: "Audit Stage",
          tone: "warning",
          collapsible: true,
          steps: [
            {
              id: "s-1",
              label: "Bundle Size Check",
              tone: "ok",
              metrics: [
                { label: "delta", value: "+12 KB", tone: "warning" },
                { label: "errors", value: "1", tone: "failed" },
                { label: "neutral", value: "3" },
              ],
            },
          ],
        },
        {
          id: "g-fail",
          label: "Static Checks",
          tone: "failed",
          steps: [{ id: "s-2", label: "Typecheck", tone: "failed" }],
        },
      ],
    };

    const { container } = render(() => <SequenceCard snapshot={snapshot} />);

    const warnGroup = screen.getByRole("button", { name: /audit stage/i }).closest("[data-tone]");
    expect(warnGroup).toHaveAttribute("data-tone", "warning");
    expect(warnGroup?.className).toMatch(/warning/);

    const failGroup = screen.getByText("Static Checks").closest("[data-tone]");
    expect(failGroup).toHaveAttribute("data-tone", "failed");
    expect(failGroup?.className).toMatch(/destructive/);

    const warnChip = screen.getByText("+12 KB").closest("[data-tone]");
    expect(warnChip).toHaveAttribute("data-tone", "warning");
    expect(warnChip?.className).toMatch(/warning/);

    const failChip = screen.getByText("errors").closest("[data-tone]");
    expect(failChip).toHaveAttribute("data-tone", "failed");
    expect(failChip?.className).toMatch(/destructive/);

    // Neutral chip without tone does not get a data-tone attribute of its own
    const neutralChip = screen.getByText("neutral").parentElement;
    expect(neutralChip?.hasAttribute("data-tone")).toBe(false);
    expect(container.querySelectorAll('[data-tone="warning"]').length).toBeGreaterThanOrEqual(3);
  });

  it("formats durations across ms/s/m/h boundaries without rounding artifacts", () => {
    expect(formatDurationMs(0, false)).toBe("0ms");
    expect(formatDurationMs(999.4, false)).toBe("999ms");
    expect(formatDurationMs(999.6, false)).toBe("1.0s");
    expect(formatDurationMs(1000, false)).toBe("1s");
    expect(formatDurationMs(1250, false)).toBe("1.3s");
    expect(formatDurationMs(59949, false)).toBe("59.9s");
    expect(formatDurationMs(59990, false)).toBe("1m 00s");
    expect(formatDurationMs(60000, false)).toBe("1m 00s");
    expect(formatDurationMs(3599000, false)).toBe("59m 59s");
    expect(formatDurationMs(3600000, false)).toBe("1h 00m 00s");
    expect(formatDurationMs(7265000, false)).toBe("2h 01m 05s");
    expect(formatDurationMs(7265000, true)).toBe("2h 01m 05s");
  });

  it("updates reactive step.icon while truthy in both vertical and horizontal orientations", () => {
    const [useSecond, setUseSecond] = createSignal(false);
    const reactiveStep: SequenceStep = {
      id: "step-reactive-icon",
      label: "Reactive Step",
      tone: "ok",
      get icon() {
        return useSecond() ? (
          <span data-testid="icon-b">B</span>
        ) : (
          <span data-testid="icon-a">A</span>
        );
      },
    };
    const snapshot: SequenceSnapshot = {
      title: "Icon Update",
      status: "ok",
      steps: [reactiveStep],
    };

    const { unmount } = render(() => <SequenceCard snapshot={snapshot} orientation="vertical" />);
    expect(screen.getByTestId("icon-a")).toBeInTheDocument();
    setUseSecond(true);
    expect(screen.getByTestId("icon-b")).toBeInTheDocument();
    expect(screen.queryByTestId("icon-a")).not.toBeInTheDocument();
    unmount();

    setUseSecond(false);
    render(() => <SequenceCard snapshot={snapshot} orientation="horizontal" />);
    expect(screen.getByTestId("icon-a")).toBeInTheDocument();
    setUseSecond(true);
    expect(screen.getByTestId("icon-b")).toBeInTheDocument();
    expect(screen.queryByTestId("icon-a")).not.toBeInTheDocument();
  });

  it("handles Object.prototype property names as SequenceCard group IDs without collapsing them", async () => {
    const snapshot: SequenceSnapshot = {
      title: "Prototype IDs",
      status: "ok",
      groups: [
        {
          id: "constructor",
          label: "Constructor Stage",
          collapsible: true,
          defaultCollapsed: false,
          steps: [{ id: "s1", label: "Build step", tone: "ok" }],
        },
        {
          id: "toString",
          label: "ToString Stage",
          collapsible: true,
          defaultCollapsed: false,
          steps: [{ id: "s2", label: "Verify step", tone: "ok" }],
        },
      ],
    };

    render(() => <SequenceCard snapshot={snapshot} />);

    const ctorBtn = screen.getByRole("button", { name: /constructor stage/i });
    const toStrBtn = screen.getByRole("button", { name: /tostring stage/i });
    expect(ctorBtn).toHaveAttribute("aria-expanded", "true");
    expect(toStrBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Build step")).toBeInTheDocument();
    expect(screen.getByText("Verify step")).toBeInTheDocument();

    await fireEvent.click(ctorBtn);
    expect(ctorBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Build step")).not.toBeInTheDocument();
    await fireEvent.click(ctorBtn);
    expect(ctorBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Build step")).toBeInTheDocument();
  });

  it("does not leak Object.prototype properties into DataTable cells, search, or sort", async () => {
    interface SimpleRow {
      id: string;
      name: string;
    }
    const rows: SimpleRow[] = [
      { id: "1", name: "Alpha" },
      { id: "2", name: "Beta" },
    ];
    const columns: DataTableColumn<SimpleRow>[] = [
      { key: "name", header: "Name", sortable: true },
      { key: "toString", header: "ToString", sortable: true },
      { key: "constructor", header: "Constructor", sortable: true },
    ];

    render(() => (
      <DataTable
        rows={rows}
        getRowId={(r) => r.id}
        columns={columns}
        searchable
      />
    ));

    const table = screen.getByRole("table");
    const cellRows = getBodyRowTexts(table);
    expect(cellRows).toEqual([
      ["Alpha", "", ""],
      ["Beta", "", ""],
    ]);

    const search = screen.getByRole("searchbox");
    await fireEvent.input(search, { target: { value: "function" } });
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.queryByText("Beta")).not.toBeInTheDocument();
  });

  it("connects vertical SequenceCard step circles directly with flush full-height rails across flat and grouped steps", () => {
    const snapshot: SequenceSnapshot = {
      title: "Vertical Connector Pipeline",
      status: "running",
      groups: [
        {
          id: "g1",
          label: "Build & Test",
          steps: [
            {
              id: "s1",
              label: "Compile",
              detail: "Type-check and bundle artifacts",
              tone: "ok",
              durationMs: 1200,
              metrics: [{ label: "bundle", value: "18 KB" }],
            },
            {
              id: "s2",
              label: "Verify",
              detail: "Run integration suite",
              tone: "running",
            },
            {
              id: "s3",
              label: "Publish",
              tone: "pending",
            },
          ],
        },
      ],
    };

    const { container } = render(() => <SequenceCard snapshot={snapshot} orientation="vertical" />);
    const items = Array.from(container.querySelectorAll("ol > li"));
    expect(items).toHaveLength(3);

    for (let i = 0; i < items.length; i += 1) {
      const li = items[i]!;
      const isLast = i === items.length - 1;
      // <li> itself must not apply bottom padding that interrupts the stretched rail column
      expect(li.className).not.toMatch(/\bpb-\d+/);
      expect(li.className).toContain("items-stretch");

      const node = li.querySelector("[data-sequence-node]");
      const rail = li.querySelector("[data-sequence-rail]");
      expect(node).not.toBeNull();

      const contentCol = li.children[1] as HTMLElement;
      expect(contentCol).toBeDefined();

      if (isLast) {
        expect(rail).toBeNull();
        expect(contentCol.className).not.toMatch(/\bpb-3\b/);
      } else {
        expect(rail).not.toBeNull();
        // Rail must touch the circle directly with zero top margin gap
        expect(rail!.className).not.toMatch(/\bmt-\d+/);
        expect(rail!.className).toContain("flex-1");
        // Inter-step spacing lives on the content column so the rail stretches to meet the next circle
        expect(contentCol.className).toMatch(/\bpb-3\b/);
      }
    }
  });
});
