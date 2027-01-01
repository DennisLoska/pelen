import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type {
  UsageClient,
  UsageSnapshot,
  UsageSnapshotCap,
  UsageSnapshotQuery,
  UsageSnapshotRow,
  UsageSnapshotTotals,
} from "../../src/chat/index.js";
import { createUsageCost } from "../../src/ui/ai/create-usage-cost.js";
import {
  UsageAlert,
  UsageBreakdown,
  UsageBudget,
  UsageRangeSelect,
  UsageSummary,
  type UsageCostController,
} from "../../src/ui/index.js";

/** A usage page that puts all blocks together, as an app does. */
function UsagePage(props: { client?: UsageClient; controller?: UsageCostController }) {
  const usage = props.controller ?? createUsageCost({ client: props.client });
  return (
    <>
      <UsageRangeSelect usage={usage} />
      <button onClick={() => void usage.refresh()}>Refresh</button>
      <UsageAlert usage={usage} />
      <UsageSummary usage={usage} />
      <UsageBudget usage={usage} />
      <UsageBreakdown usage={usage} />
    </>
  );
}

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

function totals(overrides: Partial<UsageSnapshotTotals> = {}): UsageSnapshotTotals {
  return {
    requests: 12,
    inputTokens: 1_500,
    outputTokens: 2_500,
    totalTokens: 4_000,
    cachedInputTokens: 800,
    estimatedCostUsd: 12.48,
    ...overrides,
  };
}

function row(key: string | null, overrides: Partial<UsageSnapshotRow> = {}): UsageSnapshotRow {
  return {
    key,
    requests: 1,
    inputTokens: 10,
    outputTokens: 20,
    totalTokens: 30,
    estimatedCostUsd: 0.1,
    ...overrides,
  };
}

const completeSnapshot: UsageSnapshot = {
  generatedAt: NOW,
  query: {},
  totals: totals(),
  byProvider: [row("anthropic", { estimatedCostUsd: 1.98 }), row("openai", { estimatedCostUsd: 10.5 })],
  byModel: [row("claude-sonnet-5-5", { estimatedCostUsd: 1.98 }), row("gpt-luna", { estimatedCostUsd: 10.5 })],
  byScope: [row(null, { estimatedCostUsd: 0.5 }), row("chat", { estimatedCostUsd: 11.98 })],
};

function clientReturning(snapshot: UsageSnapshot): { client: UsageClient; get: ReturnType<typeof vi.fn> } {
  const get = vi.fn(async () => snapshot);
  return { client: { get }, get };
}

function budgetSnapshot(options: {
  mode: "warn" | "enforce";
  total?: UsageSnapshotCap;
  providers?: Array<UsageSnapshotCap & { provider: string }>;
}): UsageSnapshot {
  return {
    generatedAt: NOW,
    query: {},
    totals: totals({ estimatedCostUsd: 0.11, cachedInputTokens: undefined }),
    budget: { mode: options.mode, total: options.total, providers: options.providers ?? [] },
  };
}

async function renderComplete() {
  const fake = clientReturning(completeSnapshot);
  const view = render(() => <UsagePage client={fake.client} />);
  await screen.findByText("$12.48");
  return { ...view, ...fake };
}

describe("usage blocks states", () => {
  it("renders a loading state with a live status region", async () => {
    const client: UsageClient = { get: vi.fn(() => new Promise<UsageSnapshot>(() => {})) };
    const { container } = render(() => <UsagePage client={client} />);

    await waitFor(() => {
      const busy = container.querySelector('[aria-busy="true"]');
      expect(busy !== null || /loading/i.test(container.textContent ?? "")).toBe(true);
    });
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });

  it("renders an empty state for a report with zero requests", async () => {
    const empty: UsageSnapshot = {
      generatedAt: NOW,
      query: {},
      totals: {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      },
    };
    const { client } = clientReturning(empty);
    const { container } = render(() => <UsagePage client={client} />);

    await waitFor(() => expect(container.textContent).toMatch(/no (usage|requests|activity)/i));
    expect(container.textContent).not.toContain("Across retained usage");
  });

  it("discloses retention truncation on an empty snapshot with zero requests", async () => {
    const emptyTruncated: UsageSnapshot = {
      generatedAt: NOW,
      query: {},
      truncated: true,
      totals: {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      },
    };
    const { client } = clientReturning(emptyTruncated);
    const { container } = render(() => <UsagePage client={client} />);

    await waitFor(() => expect(container.textContent).toMatch(/no (usage|requests|activity)/i));
    expect(container.textContent).toContain("History truncated");
    expect(container.textContent).toContain("Estimated using configured rates");
    expect(container.textContent).toMatch(/updated/i);
  });

  it("renders KPIs, breakdowns and footer metadata for a complete report", async () => {
    const { container } = await renderComplete();

    expect(screen.getAllByText("Estimated spend").length).toBeGreaterThan(0);
    expect(screen.getByText("$12.48")).toBeInTheDocument();
    expect(screen.getAllByText("Requests").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Total tokens").length).toBeGreaterThan(0);
    expect(container.textContent).toContain("4k");
    expect(container.textContent).toMatch(/1\.5k/i);
    expect(container.textContent).toMatch(/2\.5k/i);
    expect(container.textContent).toMatch(/\bin\b/i);
    expect(container.textContent).toMatch(/\bout\b/i);
    expect(screen.getAllByText("Cached input").length).toBeGreaterThan(0);
    expect(container.textContent).toContain("800");
    expect(container.textContent).toContain("Estimated using configured rates");
    expect(container.textContent).toMatch(/updated/i);
  });

  it("lists only the breakdowns the report supports", async () => {
    const report: UsageSnapshot = {
      generatedAt: NOW,
      query: {},
      totals: totals(),
      byProvider: [row("openai", { estimatedCostUsd: 10.5 })],
    };
    const { client } = clientReturning(report);
    render(() => <UsagePage client={client} />);
    await screen.findByText("$12.48");

    expect(screen.getByRole("tab", { name: "Providers" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Models" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Scopes" })).toBeNull();
    expect(screen.getByRole("tabpanel").textContent).toContain("openai");
  });

  it("discloses unavailable breakdowns for a legacy aggregate-only report", async () => {
    const legacy: UsageSnapshot = { generatedAt: NOW, query: {}, totals: totals() };
    const { client } = clientReturning(legacy);
    const { container } = render(() => <UsagePage client={client} />);
    await screen.findByText("$12.48");

    expect(screen.queryByRole("tablist")).toBeNull();
    expect(container.textContent).toMatch(/breakdown/i);
    expect(container.textContent).toMatch(/unavailable|not available|omitted|legacy|aggregate-only/i);
  });

  it("discloses unpriced requests, missing token reports and truncation", async () => {
    const incomplete: UsageSnapshot = {
      ...completeSnapshot,
      truncated: true,
      totals: totals({ unpricedRequests: 3, unreportedRequests: 2 }),
    };
    const { client } = clientReturning(incomplete);
    const { container } = render(() => <UsagePage client={client} />);
    await screen.findByText("$12.48");

    expect(container.textContent).toMatch(/unpriced/i);
    expect(container.textContent).toMatch(/unreported/i);
    expect(container.textContent).toMatch(/truncat/i);
    expect(container.textContent).toMatch(/incomplete|partial/i);
  });

  it("shows a retryable error state", async () => {
    const client: UsageClient = {
      get: vi.fn(async () => {
        throw new Error("offline");
      }),
    };
    render(() => <UsagePage client={client} />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/offline/);
    expect(screen.getAllByRole("button", { name: /refresh|retry/i }).length).toBeGreaterThan(0);
  });

  it("keeps the previous snapshot when a refresh fails", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const get = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) return completeSnapshot;
      throw new Error("offline");
    });
    const { container } = render(() => <UsagePage client={{ get }} />);

    await screen.findByText("$12.48");
    await user.click(screen.getByRole("button", { name: /refresh/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/offline/);
    expect(container.textContent).toContain("$12.48");
  });
});

describe("usage blocks interactions", () => {
  it("switches ranges, sends preset since bounds and omits until", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const get = vi.fn(async (query?: UsageSnapshotQuery) => {
      attempt += 1;
      const cost = attempt === 1 ? 12.48 : attempt === 2 ? 1.25 : 2.75;
      return { ...completeSnapshot, query: query ?? {}, totals: totals({ estimatedCostUsd: cost }) };
    });
    render(() => <UsagePage client={{ get }} />);

    await screen.findByText("$12.48");
    const range = screen.getByRole("combobox", { name: /range/i });
    expect(range).toHaveTextContent("Last 7 days");

    await user.click(range);
    await user.click(await screen.findByRole("option", { name: "Last 24 hours" }));
    await screen.findByText("$1.25");

    expect(get.mock.calls[1]![0]).toMatchObject({ since: expect.any(Number) });
    expect(get.mock.calls[1]![0]).not.toHaveProperty("until");

    await user.click(screen.getByRole("combobox", { name: /range/i }));
    await user.click(await screen.findByRole("option", { name: "All time" }));
    await screen.findByText("$2.75");
    expect(get.mock.calls[2]![0]).toEqual({});
  });

  it("refreshes on demand and announces status in a live region", async () => {
    const user = userEvent.setup();
    const { client, get } = clientReturning(completeSnapshot);
    render(() => <UsagePage client={client} />);
    await screen.findByText("$12.48");
    expect(get).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));

    const status = screen.getByRole("status");
    expect(status.textContent?.trim().length).toBeGreaterThan(0);
  });

  it("switches breakdown tabs, sorts by descending cost and labels null scopes", async () => {
    const user = userEvent.setup();
    await renderComplete();

    expect(screen.getByRole("tab", { name: "Providers" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Models" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Scopes" })).toBeInTheDocument();

    const panelText = () => screen.getByRole("tabpanel").textContent ?? "";
    expect(panelText().indexOf("openai")).toBeLessThan(panelText().indexOf("anthropic"));

    await user.click(screen.getByRole("tab", { name: "Models" }));
    expect(panelText()).toContain("gpt-luna");
    expect(panelText().indexOf("gpt-luna")).toBeLessThan(panelText().indexOf("claude-sonnet-5-5"));

    await user.click(screen.getByRole("tab", { name: "Scopes" }));
    expect(panelText()).toContain("Unscoped");
    expect(panelText().indexOf("chat")).toBeLessThan(panelText().indexOf("Unscoped"));
  });

  it("reuses an explicit controller without a duplicate request", async () => {
    const client = clientReturning(completeSnapshot);
    let dispose!: () => void;
    const controller = createRoot((d) => {
      dispose = d;
      return createUsageCost({ client: client.client });
    });
    await controller.refresh();
    expect(client.get).toHaveBeenCalledTimes(1);

    render(() => <UsagePage controller={controller} />);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(client.get).toHaveBeenCalledTimes(1);
    expect(screen.getByText("$12.48")).toBeInTheDocument();
    dispose();
  });

  it("shows the placeholder for unavailable measurements instead of a fake zero", async () => {
    const missing: UsageSnapshot = {
      ...completeSnapshot,
      totals: totals({ cachedInputTokens: undefined }),
    };
    const { client } = clientReturning(missing);
    const { container } = render(() => <UsagePage client={client} />);
    await screen.findByText("$12.48");

    expect(container.textContent).toContain("\u2014");
  });
});

describe("usage blocks budgets", () => {
  it("shows warn-mode caps with the retained-usage label and clamped percentages", async () => {
    const report = budgetSnapshot({
      mode: "warn",
      total: { spentUsd: 12.48, capUsd: 20, utilization: 0.624, exceeded: false, blocked: false },
      providers: [
        { provider: "openai", spentUsd: 10, capUsd: 20, utilization: 0.5, exceeded: false, blocked: false },
      ],
    });
    const { client } = clientReturning(report);
    const { container } = render(() => <UsagePage client={client} />);

    await screen.findByText("Across retained usage");
    expect(screen.getAllByText("Warn only").length).toBeGreaterThan(0);
    expect(container.textContent).toMatch(/62(\.4)?%/);
    expect(container.textContent).toContain("openai");
    expect(container.textContent).not.toMatch(/Blocked/);
  });

  it("shows enforce mode as enforcing", async () => {
    const report = budgetSnapshot({
      mode: "enforce",
      total: { spentUsd: 5, capUsd: 20, utilization: 0.25, exceeded: false, blocked: false },
    });
    const { client } = clientReturning(report);
    render(() => <UsagePage client={client} />);

    await screen.findByText("Across retained usage");
    expect(screen.getAllByText("Enforcing").length).toBeGreaterThan(0);
    expect(screen.queryByText("Warn only")).toBeNull();
  });

  it("shows exceeded caps with the actual percentage while clamping the bar", async () => {
    const report = budgetSnapshot({
      mode: "warn",
      total: { spentUsd: 15, capUsd: 10, utilization: 1.5, exceeded: true, blocked: false },
    });
    const { client } = clientReturning(report);
    const { container } = render(() => <UsagePage client={client} />);

    await screen.findByText("Across retained usage");
    expect(screen.getAllByText("Exceeded").length).toBeGreaterThan(0);
    expect(container.textContent).toMatch(/150(\.0)?%/);

    const bars = screen.getAllByRole("progressbar");
    expect(bars.length).toBeGreaterThan(0);
    expect(bars.some((bar) => bar.getAttribute("aria-valuenow") === "100")).toBe(true);
  });

  it("shows blocked caps in enforce mode", async () => {
    const report = budgetSnapshot({
      mode: "enforce",
      total: { spentUsd: 15, capUsd: 10, utilization: 1.5, exceeded: true, blocked: true },
    });
    const { client } = clientReturning(report);
    render(() => <UsagePage client={client} />);

    await screen.findByText("Across retained usage");
    expect(screen.getAllByText("Blocked").length).toBeGreaterThan(0);
  });

  it("handles a zero cap without NaN or division by zero", async () => {
    const report = budgetSnapshot({
      mode: "enforce",
      total: { spentUsd: 0, capUsd: 0, exceeded: false, blocked: false },
    });
    const { client } = clientReturning(report);
    const { container } = render(() => <UsagePage client={client} />);

    await screen.findByText("Across retained usage");
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
    expect(container.textContent).toMatch(/0%/);
  });
});

describe("single usage blocks", () => {
  it("loads once for all blocks, and a block alone loads too", async () => {
    const page = clientReturning(completeSnapshot);
    const { unmount } = render(() => <UsagePage client={page.client} />);
    await screen.findByText("$12.48");
    expect(page.get).toHaveBeenCalledTimes(1);
    unmount();

    const alone = clientReturning(completeSnapshot);
    render(() => <UsageBreakdown usage={createUsageCost({ client: alone.client })} />);
    expect(await screen.findByRole("tab", { name: "Providers" })).toBeInTheDocument();
    expect(alone.get).toHaveBeenCalledTimes(1);
  });

  it("does not retry by itself after a failed load, and says so in every block", async () => {
    const get = vi.fn(async () => { throw new Error("offline"); });
    render(() => <UsagePage client={{ get }} />);
    await screen.findByRole("alert");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(get).toHaveBeenCalledTimes(1);
    for (const name of ["Usage & cost", "Budget", "Breakdown"]) {
      expect(screen.getByRole("group", { name })).toHaveTextContent("Could not load usage");
    }
  });

  it("says that no budget is set", async () => {
    render(() => <UsageBudget usage={createUsageCost({ client: clientReturning(completeSnapshot).client })} />);
    expect(await screen.findByText("No budget is set.")).toBeInTheDocument();
  });

  it("keeps the chosen breakdown tab in another time range", async () => {
    const user = userEvent.setup();
    render(() => <UsagePage client={clientReturning(completeSnapshot).client} />);
    await user.click(await screen.findByRole("tab", { name: "Models" }));
    await user.click(screen.getByRole("combobox", { name: /range/i }));
    await user.click(await screen.findByRole("option", { name: "All time" }));
    expect(await screen.findByRole("tab", { name: "Models" })).toHaveAttribute("aria-selected", "true");
  });

  it("has no accessibility violations", async () => {
    const { container } = render(() => <UsagePage client={clientReturning(completeSnapshot).client} />);
    await screen.findByText("$12.48");
    expect(await axe(container)).toHaveNoViolations();
  });
});
