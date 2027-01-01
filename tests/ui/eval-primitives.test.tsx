import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BarChart,
  CompareBar,
  computeLineDiff,
  DiffView,
  MetricCard,
  ProgressBar,
  VideoPlayer,
} from "../../src/ui/index.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MetricCard", () => {
  it("renders label, value, positive delta badge, subtitle, and inline sparkline SVG when trend is provided", () => {
    const { container } = render(() => (
      <MetricCard
        label="Pass Rate"
        value="84.2%"
        delta="+4.2%"
        deltaTone="positive"
        subtitle="95% CI: 72%–93%"
        trend={[72, 76, 80, 84.2]}
      />
    ));

    expect(screen.getByText("Pass Rate")).toBeInTheDocument();
    expect(screen.getByText("84.2%")).toBeInTheDocument();
    expect(screen.getByText("+4.2%")).toBeInTheDocument();
    expect(screen.getByText("95% CI: 72%–93%")).toBeInTheDocument();

    const sparklineSvg = container.querySelector("svg");
    expect(sparklineSvg).not.toBeNull();
    expect(sparklineSvg?.querySelector("polyline")).not.toBeNull();
  });

  it("omits sparkline when trend is omitted and applies semantic tones to positive, negative, and neutral deltas", () => {
    const { container } = render(() => (
      <div>
        <MetricCard label="Accuracy" value="91%" delta="+5.0%" deltaTone="positive" />
        <MetricCard label="Latency" value="420ms" delta="+85ms" deltaTone="negative" />
        <MetricCard label="Cost" value="$0.12" delta="0.0%" deltaTone="neutral" />
      </div>
    ));

    expect(container.querySelector("svg")).toBeNull();

    const positiveBadge = screen.getByText("+5.0%");
    const negativeBadge = screen.getByText("+85ms");
    const neutralBadge = screen.getByText("0.0%");

    expect(positiveBadge.className).toMatch(/success/i);
    expect(negativeBadge.className).toMatch(/destructive/i);
    expect(neutralBadge.className).not.toMatch(/success|destructive/i);
  });
});

describe("ProgressBar", () => {
  it("renders @kobalte/core/progress with role=progressbar, aria-valuenow, label, and value in single-value mode", () => {
    render(() => (
      <ProgressBar value={68} max={100} label="Evaluation progress" showValue />
    ));

    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "68");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(screen.getByText("Evaluation progress")).toBeInTheDocument();
    expect(screen.getByText(/68/)).toBeInTheDocument();
  });

  it("renders proportional stacked segments and accessible summary labels in multi-segment mode", () => {
    const { container } = render(() => (
      <ProgressBar
        label="Case outcomes"
        segments={[
          { label: "Passed", value: 60, tone: "success" },
          { label: "Failed", value: 25, tone: "destructive" },
          { label: "Warning", value: 10, tone: "warning" },
          { label: "Skipped", value: 5, tone: "muted" },
        ]}
      />
    ));

    expect(screen.getByText("Case outcomes")).toBeInTheDocument();
    expect(screen.getByText(/Passed/i)).toBeInTheDocument();
    expect(screen.getByText(/Failed/i)).toBeInTheDocument();
    expect(screen.getByText(/Warning/i)).toBeInTheDocument();
    expect(screen.getByText(/Skipped/i)).toBeInTheDocument();

    const styledSegments = Array.from(container.querySelectorAll<HTMLElement>("[style*='width']"));
    const widths = styledSegments.map((el) => el.style.width);
    expect(widths.some((w) => /^60(?:\.0+)?%$/.test(w))).toBe(true);
    expect(widths.some((w) => /^25(?:\.0+)?%$/.test(w))).toBe(true);
    expect(widths.some((w) => /^10(?:\.0+)?%$/.test(w))).toBe(true);
    expect(widths.some((w) => /^5(?:\.0+)?%$/.test(w))).toBe(true);

    const segmentClasses = styledSegments.map((el) => el.className).join(" ");
    expect(segmentClasses).toMatch(/bg-success/);
    expect(segmentClasses).toMatch(/bg-destructive/);
    expect(segmentClasses).toMatch(/bg-warning/);
    expect(segmentClasses).toMatch(/bg-muted/);
  });

  it("handles zero-total multi-segment bars without NaN widths", () => {
    const { container } = render(() => (
      <ProgressBar
        label="Empty run"
        segments={[
          { label: "Passed", value: 0, tone: "success" },
          { label: "Failed", value: 0, tone: "destructive" },
        ]}
      />
    ));

    expect(container.innerHTML).not.toContain("NaN");
  });

  it("renders centered percentage and fraction values inside the track with and without labels", async () => {
    const { container } = render(() => (
      <main class="grid gap-3">
        <ProgressBar label="Download" value={0} max={100} valuePosition="center" />
        <ProgressBar label="Upload" value={50} max={100} valuePosition="center" tone="success" />
        <ProgressBar value={100} max={100} ariaLabel="Complete bar" valuePosition="center" tone="warning" />
        <ProgressBar label="Checklist" value={0} max={10} valueFormat="fraction" valuePosition="center" />
        <ProgressBar value={5} max={10} ariaLabel="Half steps" valueFormat="fraction" valuePosition="center" size="sm" />
        <ProgressBar
          label="Custom batch"
          value={4}
          max={100}
          valueFormat="fraction"
          valuePosition="center"
          size="lg"
          formatValue={(v, m) => `${v} of ${m} items`}
        />
        <ProgressBar label="Header fraction" value={1} max={10} showValue valueFormat="fraction" />
        <ProgressBar label="Hidden center" value={5} max={10} valuePosition="center" showValue={false} />
        <ProgressBar indeterminate ariaLabel="Loading center" valuePosition="center" />
        <ProgressBar label="Muted centered" value={60} max={100} valuePosition="center" tone="muted" />
        <ProgressBar label="Empty fraction" value={0} max={0} valueFormat="fraction" valuePosition="center" />
        <ProgressBar
          ariaLabel="Segmented center"
          valuePosition="center"
          segments={[
            { label: "Done", value: 7, tone: "success" },
            { label: "Left", value: 3, tone: "muted" },
          ]}
        />
      </main>
    ));

    const bars = screen.getAllByRole("progressbar");
    expect(bars).toHaveLength(11);

    // 0% centered with label: header has label only, value lives inside the track
    expect(bars[0]).toHaveAttribute("aria-valuetext", "0%");
    expect(bars[0]).toHaveAttribute("data-value-position", "center");
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(bars[0]?.querySelectorAll("[data-progress-value]")).toHaveLength(1);
    const zeroTrack = bars[0]?.querySelector("[data-progress-track]");
    expect(zeroTrack?.className).toContain("h-6");
    expect(zeroTrack?.contains(screen.getByText("0%"))).toBe(true);

    // 50% centered with success tone: single DOM text node, split-contrast via CSS var + forced-colors fallback
    expect(bars[1]).toHaveAttribute("aria-valuetext", "50%");
    const fiftyLabel = screen.getByText("50%");
    expect(fiftyLabel.style.backgroundPosition).toContain("50%");
    expect(fiftyLabel.style.getPropertyValue("--pb-label-bg")).toContain("var(--success-foreground)");
    expect(fiftyLabel.style.backgroundImage).toBe("");
    expect(fiftyLabel.className).toContain("bg-[image:var(--pb-label-bg)]");
    expect(fiftyLabel.className).toContain("forced-colors:bg-none");

    // 100% centered WITHOUT label: no header element, aria-label preserved, background-position at 0%
    expect(bars[2]).toHaveAttribute("aria-label", "Complete bar");
    expect(bars[2]).toHaveAttribute("aria-valuetext", "100%");
    const hundredLabel = screen.getByText("100%");
    expect(hundredLabel.style.backgroundPosition).toContain("0%");
    expect(hundredLabel.style.getPropertyValue("--pb-label-bg")).toContain("var(--warning-foreground)");
    expect(bars[2]?.children).toHaveLength(1);

    // Fraction 0/10 with label
    expect(bars[3]).toHaveAttribute("aria-valuetext", "0/10");
    expect(screen.getByText("0/10")).toBeInTheDocument();

    // Fraction 5/10 WITHOUT label and size="sm" uses readable centered h-5 height
    expect(bars[4]).toHaveAttribute("aria-label", "Half steps");
    expect(bars[4]).toHaveAttribute("aria-valuetext", "5/10");
    expect(bars[4]?.children).toHaveLength(1);
    expect(bars[4]?.querySelector("[data-progress-track]")?.className).toContain("h-5");
    expect(screen.getByText("5/10")).toBeInTheDocument();

    // Custom formatValue overrides valueFormat and size="lg" uses h-7
    expect(bars[5]).toHaveAttribute("aria-valuetext", "4 of 100 items");
    expect(bars[5]?.querySelector("[data-progress-track]")?.className).toContain("h-7");
    expect(screen.getByText("4 of 100 items")).toBeInTheDocument();

    // Header fraction mode keeps compact track height
    expect(bars[6]).toHaveAttribute("aria-valuetext", "1/10");
    expect(bars[6]?.querySelector("[data-progress-track]")?.className).toContain("h-2.5");
    expect(screen.getByText("1/10")).toBeInTheDocument();

    // Explicit showValue={false} suppresses centered value and keeps compact height
    expect(bars[7]?.querySelector("[data-progress-value]")).toBeNull();
    expect(bars[7]?.querySelector("[data-progress-track]")?.className).toContain("h-2.5");

    // Indeterminate with valuePosition="center" keeps compact track height and rounded-full fill
    expect(bars[8]).toHaveAttribute("data-indeterminate");
    expect(bars[8]?.querySelector("[data-progress-value]")).toBeNull();
    expect(bars[8]?.querySelector("[data-progress-track]")?.className).toContain("h-2.5");
    expect(bars[8]?.querySelector("[data-progress-track] > div")?.className).toContain("rounded-full");

    // Muted centered tone uses solid bg-muted-foreground paired with var(--background) for WCAG AA contrast
    const mutedLabel = screen.getByText("60%");
    expect(mutedLabel.style.getPropertyValue("--pb-label-bg")).toContain("var(--background)");
    expect(bars[9]?.querySelector("[data-progress-track] > div")?.className).toMatch(/\bbg-muted-foreground\b/);

    // Fraction mode with max={0} renders "0/0" rather than "0/100"
    expect(bars[10]).toHaveAttribute("aria-valuetext", "0/0");
    expect(screen.getByText("0/0")).toBeInTheDocument();

    // Multi-segment centered renders total inside track without header when label omitted
    const segGroup = screen.getByRole("group", { name: "Segmented center" });
    expect(segGroup.querySelector("[data-progress-track]")?.textContent).toContain("10");

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("BarChart", () => {
  it("draws in measured pixels so bars and text keep their size at any width", () => {
    const observers: ((width: number) => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(): void {
          observers.push((width) =>
            this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver),
          );
        }
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    try {
      const data = ["low", "medium", "high", "urgent"].map((label, i) => ({ id: label, label, value: i + 1 }));
      const { container } = render(() => (
        <>
          <BarChart title="Across" orientation="horizontal" data={data} />
          <BarChart title="Up" orientation="vertical" data={data} />
        </>
      ));
      const svgs = () => Array.from(container.querySelectorAll('svg[role="img"]'));

      for (const width of [960, 326]) {
        for (const resize of observers) resize(width);
        const [across, up] = svgs();
        for (const svg of [across!, up!]) {
          expect(svg.getAttribute("width")).toBe(String(width));
          expect(svg.getAttribute("viewBox")!.split(" ")[2]).toBe(String(width));
          expect(svg.getAttribute("height")).toBe(svg.getAttribute("viewBox")!.split(" ")[3]);
        }
        expect(Array.from(across!.querySelectorAll("rect")).every((r) => r.getAttribute("height") === "8")).toBe(true);
        expect(Array.from(up!.querySelectorAll("rect")).every((r) => r.getAttribute("width") === "8")).toBe(true);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the value labels of neighbouring vertical bars apart at phone width", () => {
    const observers: ((width: number) => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(): void {
          observers.push((width) =>
            this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver),
          );
        }
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    try {
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const { container } = render(() => (
        <>
          <BarChart
            title="Single"
            orientation="vertical"
            formatValue={(v) => `$${v}`}
            data={months.map((label) => ({ id: label, label, value: 12500 }))}
          />
          <BarChart
            title="Grouped"
            orientation="vertical"
            formatValue={(v) => `${v.toFixed(1)}%`}
            series={[
              { key: "a", label: "A" },
              { key: "b", label: "B" },
            ]}
            data={["ab", "cd", "ef", "gh", "ij"].map((label) => ({ id: label, label, values: { a: 100, b: 100 } }))}
          />
        </>
      ));
      for (const resize of observers) resize(326);

      for (const svg of Array.from(container.querySelectorAll('svg[role="img"]'))) {
        const values = Array.from(svg.querySelectorAll("text.font-mono"));
        const xs = values.map((el) => Number(el.getAttribute("x")));
        // 10 px monospace advances about 6 px a character.
        const labelWidth = values[0]!.textContent!.length * 6;
        for (let i = 1; i < xs.length; i += 1) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(labelWidth);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders horizontal accessible SVG with formatted values, dashed threshold line, and click/Enter selection", async () => {
    const onBarSelect = vi.fn();

    const { container } = render(() => (
      <BarChart
        title="Scorer Pass Rates"
        orientation="horizontal"
        maxValue={100}
        thresholdLine={{ value: 85, label: "85%" }}
        formatValue={(v) => `${v}%`}
        onBarSelect={onBarSelect}
        data={[
          { id: "accuracy", label: "Accuracy", value: 92 },
          { id: "safety", label: "Safety", value: 74 },
        ]}
      />
    ));

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-label")).toMatch(/Scorer Pass Rates/i);

    expect(screen.getByText("Accuracy")).toBeInTheDocument();
    expect(screen.getByText("Safety")).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
    expect(screen.getByText("74%")).toBeInTheDocument();

    const thresholdLine = svg?.querySelector("line[stroke-dasharray]");
    expect(thresholdLine).not.toBeNull();
    expect(screen.getByText("85%")).toBeInTheDocument();

    const interactiveBars = Array.from(
      svg?.querySelectorAll<Element>('[role="button"], [tabindex="0"]') ?? [],
    );
    expect(interactiveBars.length).toBeGreaterThanOrEqual(2);

    await fireEvent.click(interactiveBars[0]!);
    expect(onBarSelect).toHaveBeenCalledTimes(1);
    expect(onBarSelect.mock.calls[0]?.[0]).toMatchObject({
      id: "accuracy",
      label: "Accuracy",
      value: 92,
    });

    await fireEvent.keyDown(interactiveBars[1]!, { key: "Enter" });
    expect(onBarSelect).toHaveBeenCalledTimes(2);
    expect(onBarSelect.mock.calls[1]?.[0]).toMatchObject({
      id: "safety",
      label: "Safety",
      value: 74,
    });
  });

  it("renders vertical grouped series colored via --chart-0..7 and reports series key on bar select", async () => {
    const onBarSelect = vi.fn();

    const { container } = render(() => (
      <BarChart
        title="Baseline vs Candidate"
        orientation="vertical"
        maxValue={100}
        formatValue={(v) => `${v}%`}
        onBarSelect={onBarSelect}
        series={[
          { key: "baseline", label: "Baseline" },
          { key: "candidate", label: "Candidate" },
        ]}
        data={[
          { id: "json", label: "JSON Valid", values: { baseline: 78, candidate: 94 } },
          { id: "tone", label: "Tone", values: { baseline: 82, candidate: 89 } },
        ]}
      />
    ));

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-label")).toMatch(/Baseline vs Candidate/i);

    expect(screen.getByText("Baseline")).toBeInTheDocument();
    expect(screen.getByText("Candidate")).toBeInTheDocument();

    const fills = Array.from(svg?.querySelectorAll("rect") ?? [])
      .map((rect) => rect.getAttribute("fill") ?? rect.style.fill)
      .filter(Boolean);
    expect(fills.some((f) => f.includes("--chart-0"))).toBe(true);
    expect(fills.some((f) => f.includes("--chart-1"))).toBe(true);

    const interactiveBars = Array.from(
      svg?.querySelectorAll<Element>('[role="button"], [tabindex="0"]') ?? [],
    );
    expect(interactiveBars.length).toBeGreaterThanOrEqual(4);

    await fireEvent.click(interactiveBars[1]!);
    expect(onBarSelect).toHaveBeenCalledTimes(1);
    expect(onBarSelect.mock.calls[0]?.[0]).toMatchObject({ id: "json", label: "JSON Valid" });
    expect(onBarSelect.mock.calls[0]?.[1]).toBe("candidate");
  });

  it("prevents horizontal label clipping, truncates ultra-long labels with SVG title tooltip, clamps threshold callouts, and enforces paint order", () => {
    const moderateLabel = "Music Assistant Envelope JSON Schema";
    const exact52Label = "A".repeat(52);
    const over53Label = "B".repeat(53);
    const emoji53Label = "🎵".repeat(53);

    const { container: highContainer, unmount: unmountHigh } = render(() => (
      <BarChart
        title="High Threshold"
        orientation="horizontal"
        maxValue={100}
        thresholdLine={{ value: 90, label: "Threshold 90%" }}
        formatValue={(v) => `${v.toLocaleString("en-US")} ms`}
        data={[
          { id: "mod", label: moderateLabel, value: 92 },
          { id: "exact52", label: exact52Label, value: 80 },
          { id: "over53", label: over53Label, value: 74 },
          { id: "emoji53", label: emoji53Label, value: 60 },
        ]}
      />
    ));

    const svg = highContainer.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    expect(svg).toHaveClass("overflow-hidden");
    expect(svg).not.toHaveClass("overflow-visible");

    const modText = screen.getByText(moderateLabel);
    expect(modText).toHaveAttribute("text-anchor", "start");
    expect(Number(modText.getAttribute("x"))).toBeGreaterThanOrEqual(0);
    expect(modText.querySelector("title")).toBeNull();

    // 52-char boundary is NOT truncated and has no <title>
    const exact52Text = screen.getByText(exact52Label);
    expect(exact52Text.querySelector("title")).toBeNull();

    // 53-char boundary IS truncated with SVG-namespaced <title>
    const truncatedText = Array.from(svg?.querySelectorAll("text") ?? []).find(
      (el) => el.textContent?.includes("…") && el.querySelector("title")?.textContent === over53Label,
    );
    expect(truncatedText).toBeDefined();
    expect(truncatedText?.querySelector("title")?.namespaceURI).toBe("http://www.w3.org/2000/svg");

    // 53-emoji label truncates cleanly by code point without splitting surrogate pairs
    const emojiText = Array.from(svg?.querySelectorAll("text") ?? []).find(
      (el) => el.querySelector("title")?.textContent === emoji53Label,
    );
    expect(emojiText).toBeDefined();
    expect(emojiText?.querySelector("title")?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    const emojiDisplay = emojiText?.firstChild?.textContent ?? "";
    expect(Array.from(emojiDisplay)).toHaveLength(52);
    expect(emojiDisplay.endsWith("…")).toBe(true);
    expect(emojiDisplay).not.toContain("\uFFFD");

    // Dynamic valueWidth accommodates wide formatted strings like "1,234 ms" without clipping
    const firstTrackRect = svg?.querySelector("rect");
    expect(firstTrackRect).not.toBeNull();
    const plotWidth = Number(firstTrackRect?.getAttribute("width"));
    // "92 ms" -> 5 chars; default valueWidth=48 gives plotWidth=382, verify value text starts inside viewBox
    const valueText = screen.getByText("92 ms");
    expect(Number(valueText.getAttribute("x"))).toBe(2 + plotWidth + 8);

    // Paint order: bars before threshold before row category labels
    const thresholdLine = svg?.querySelector("line[stroke-dasharray]");
    expect(firstTrackRect).not.toBeNull();
    expect(thresholdLine).not.toBeNull();
    expect(
      firstTrackRect!.compareDocumentPosition(thresholdLine!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      thresholdLine!.compareDocumentPosition(modText) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const highThresholdText = screen.getByText("Threshold 90%");
    expect(highThresholdText).toHaveAttribute("text-anchor", "end");
    unmountHigh();

    // Middle threshold anchor (50%) and wide formatted values ("1,234 ms")
    const { container: midContainer, unmount: unmountMid } = render(() => (
      <BarChart
        title="Mid Threshold"
        orientation="horizontal"
        maxValue={2000}
        thresholdLine={{ value: 1000, label: "Threshold 50%" }}
        formatValue={(v) => `${v.toLocaleString("en-US")} ms`}
        data={[{ id: "lat", label: moderateLabel, value: 1234 }]}
      />
    ));

    const midThresholdText = screen.getByText("Threshold 50%");
    expect(midThresholdText).toHaveAttribute("text-anchor", "middle");
    const midTrackRect = midContainer.querySelector('svg[role="img"] rect');
    // "1,234 ms" is 8 chars -> valueWidth = 8 * 7 + 12 = 68 -> plotWidth = 440 - 2 - 68 - 8 = 362 (< 382)
    expect(Number(midTrackRect?.getAttribute("width"))).toBeLessThan(382);
    unmountMid();

    render(() => (
      <BarChart
        title="Low Threshold"
        orientation="horizontal"
        maxValue={100}
        thresholdLine={{ value: 10, label: "Threshold 10%" }}
        data={[{ id: "mod", label: moderateLabel, value: 50 }]}
      />
    ));

    const lowThresholdText = screen.getByText("Threshold 10%");
    expect(lowThresholdText).toHaveAttribute("text-anchor", "start");
  });

  it("supports custom barWidth in vertical and horizontal orientations with clamping and layout adaptation", async () => {
    const { container: vNarrow, unmount: unmountVNarrow } = render(() => (
      <BarChart
        title="Vertical Narrow"
        orientation="vertical"
        barWidth={10}
        data={[
          { id: "a", label: "A", value: 40 },
          { id: "b", label: "B", value: 80 },
        ]}
      />
    ));
    const vNarrowRects = Array.from(vNarrow.querySelectorAll('svg[role="img"] rect'));
    expect(vNarrowRects).toHaveLength(2);
    for (const rect of vNarrowRects) {
      expect(Number(rect.getAttribute("width"))).toBe(10);
    }
    unmountVNarrow();

    const { container: vWide, unmount: unmountVWide } = render(() => (
      <BarChart
        title="Vertical Wide Grouped"
        orientation="vertical"
        barWidth={56}
        series={[
          { key: "s1", label: "Series 1" },
          { key: "s2", label: "Series 2" },
        ]}
        data={[
          { id: "a", label: "Alpha", values: { s1: 30, s2: 60 } },
          { id: "b", label: "Beta", values: { s1: 50, s2: 90 } },
          { id: "c", label: "Gamma", values: { s1: 70, s2: 40 } },
        ]}
      />
    ));
    const vWideSvg = vWide.querySelector('svg[role="img"]')!;
    const vWideRects = Array.from(vWideSvg.querySelectorAll("rect"));
    expect(vWideRects).toHaveLength(6);
    for (const rect of vWideRects) {
      expect(Number(rect.getAttribute("width"))).toBe(56);
    }
    // Adjacent bars and groups must never overlap: each rect x + width < next rect x
    const xs = vWideRects.map((r) => Number(r.getAttribute("x")));
    for (let i = 1; i < xs.length; i += 1) {
      expect(xs[i]!).toBeGreaterThanOrEqual(xs[i - 1]! + 56);
    }
    const vWideViewBox = vWideSvg.getAttribute("viewBox")!.split(" ").map(Number);
    expect(vWideViewBox[2]!).toBeGreaterThan(xs[xs.length - 1]! + 56);
    unmountVWide();

    const { container: hCustom, unmount: unmountHCustom } = render(() => (
      <main>
        <BarChart
          title="Horizontal Thick"
          orientation="horizontal"
          barWidth={30}
          data={[
            { id: "a", label: "Alpha", value: 45 },
            { id: "b", label: "Beta", value: 90 },
          ]}
        />
        <BarChart
          title="Horizontal Grouped Narrow"
          orientation="horizontal"
          barWidth={6}
          series={[
            { key: "b", label: "Base" },
            { key: "c", label: "Cand" },
          ]}
          data={[{ id: "a", label: "Alpha", values: { b: 40, c: 75 } }]}
        />
      </main>
    ));
    const hSvgs = Array.from(hCustom.querySelectorAll('svg[role="img"]'));
    expect(hSvgs).toHaveLength(2);
    const thickRects = Array.from(hSvgs[0]!.querySelectorAll("rect"));
    expect(thickRects.every((r) => Number(r.getAttribute("height")) === 30)).toBe(true);
    const narrowRects = Array.from(hSvgs[1]!.querySelectorAll("rect"));
    expect(narrowRects.every((r) => Number(r.getAttribute("height")) === 6)).toBe(true);
    expect(narrowRects.every((r) => Number(r.getAttribute("rx")) === 3)).toBe(true);
    // Grouped narrow horizontal value labels stay vertically separated (>= 14 units)
    const groupedValTexts = Array.from(hSvgs[1]!.querySelectorAll("text")).filter(
      (el) => el.textContent === "40" || el.textContent === "75",
    );
    expect(groupedValTexts).toHaveLength(2);
    expect(
      Math.abs(Number(groupedValTexts[1]!.getAttribute("y")) - Number(groupedValTexts[0]!.getAttribute("y"))),
    ).toBeGreaterThanOrEqual(14);
    expect(await axe(hCustom)).toHaveNoViolations();
    unmountHCustom();

    // Clamping (min 4, max 80), rx clamping below 3, and fallback for non-positive / non-finite
    const { container: clampContainer, unmount: unmountClamp } = render(() => (
      <div>
        <BarChart orientation="vertical" barWidth={1} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="vertical" barWidth={240} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="horizontal" barWidth={4} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="horizontal" barWidth={0} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="horizontal" barWidth={-8} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="horizontal" barWidth={Number.NaN} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="horizontal" barWidth={Number.POSITIVE_INFINITY} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart
          orientation="horizontal"
          barWidth={-4}
          series={[
            { key: "b", label: "Base" },
            { key: "c", label: "Cand" },
          ]}
          data={[{ id: "a", label: "A", values: { b: 10, c: 20 } }]}
        />
        <BarChart orientation="vertical" barWidth={0} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="vertical" barWidth={-8} data={[{ id: "a", label: "A", value: 10 }]} />
        <BarChart orientation="vertical" barWidth={Number.POSITIVE_INFINITY} data={[{ id: "a", label: "A", value: 10 }]} />
      </div>
    ));
    const clampSvgs = Array.from(clampContainer.querySelectorAll('svg[role="img"]'));
    expect(Number(clampSvgs[0]!.querySelector("rect")!.getAttribute("width"))).toBe(4);
    expect(Number(clampSvgs[0]!.querySelector("rect")!.getAttribute("rx"))).toBe(2);
    expect(Number(clampSvgs[1]!.querySelector("rect")!.getAttribute("width"))).toBe(80);
    expect(Number(clampSvgs[1]!.querySelector("rect")!.getAttribute("rx"))).toBe(3);
    expect(Number(clampSvgs[2]!.querySelector("rect")!.getAttribute("height"))).toBe(4);
    expect(Number(clampSvgs[2]!.querySelector("rect")!.getAttribute("rx"))).toBe(2);
    expect(Number(clampSvgs[3]!.querySelector("rect")!.getAttribute("height"))).toBe(8);
    expect(Number(clampSvgs[4]!.querySelector("rect")!.getAttribute("height"))).toBe(8);
    expect(Number(clampSvgs[5]!.querySelector("rect")!.getAttribute("height"))).toBe(8);
    expect(Number(clampSvgs[6]!.querySelector("rect")!.getAttribute("height"))).toBe(8);
    expect(Number(clampSvgs[7]!.querySelector("rect")!.getAttribute("height"))).toBe(8);
    expect(Number(clampSvgs[8]!.querySelector("rect")!.getAttribute("width"))).toBe(8);
    expect(Number(clampSvgs[9]!.querySelector("rect")!.getAttribute("width"))).toBe(8);
    expect(Number(clampSvgs[10]!.querySelector("rect")!.getAttribute("width"))).toBe(8);
    unmountClamp();

    // Narrow grouped vertical bars with 4-char labels ("100%") keep non-overlapping value label pitch
    const { container: vNarrowGrouped } = render(() => (
      <BarChart
        title="Vertical Narrow Grouped"
        orientation="vertical"
        barWidth={4}
        maxValue={100}
        formatValue={(v) => `${v}%`}
        series={[
          { key: "s1", label: "S1" },
          { key: "s2", label: "S2" },
        ]}
        data={[{ id: "a", label: "Alpha", values: { s1: 100, s2: 95 } }]}
      />
    ));
    const ngSvg = vNarrowGrouped.querySelector('svg[role="img"]')!;
    const ngLabels = Array.from(ngSvg.querySelectorAll("text")).filter(
      (el) => el.textContent === "100%" || el.textContent === "95%",
    );
    expect(ngLabels).toHaveLength(2);
    expect(
      Math.abs(Number(ngLabels[1]!.getAttribute("x")) - Number(ngLabels[0]!.getAttribute("x"))),
    ).toBeGreaterThanOrEqual(28);
  });

  it("uses refined default bar thickness, radius, and proportional spacing across horizontal and vertical layouts", async () => {
    const { container } = render(() => (
      <main>
        <BarChart
          title="Default Horizontal Single"
          orientation="horizontal"
          maxValue={100}
          formatValue={(v) => `${v}%`}
          data={[
            { id: "schema", label: "JSON Schema", value: 98 },
            { id: "judge", label: "Judge Panel", value: 86 },
          ]}
        />
        <BarChart
          title="Default Horizontal Grouped"
          orientation="horizontal"
          maxValue={100}
          formatValue={(v) => `${v}%`}
          series={[
            { key: "baseline", label: "Baseline" },
            { key: "candidate", label: "Candidate" },
          ]}
          data={[
            { id: "schema", label: "JSON Schema", values: { baseline: 82, candidate: 96 } },
            { id: "judge", label: "Judge Panel", values: { baseline: 75, candidate: 89 } },
          ]}
        />
        <BarChart
          title="Default Vertical Single"
          orientation="vertical"
          maxValue={100}
          formatValue={(v) => `${v}%`}
          data={[
            { id: "a", label: "Alpha", value: 92 },
            { id: "b", label: "Beta", value: 78 },
            { id: "c", label: "Gamma", value: 85 },
            { id: "d", label: "Delta", value: 64 },
          ]}
        />
        <BarChart
          title="Default Vertical Grouped"
          orientation="vertical"
          maxValue={100}
          formatValue={(v) => `${v}%`}
          series={[
            { key: "baseline", label: "Baseline" },
            { key: "candidate", label: "Candidate" },
          ]}
          data={[
            { id: "a", label: "Alpha", values: { baseline: 80, candidate: 94 } },
            { id: "b", label: "Beta", values: { baseline: 72, candidate: 88 } },
          ]}
        />
      </main>
    ));

    const svgs = Array.from(container.querySelectorAll('svg[role="img"]'));
    expect(svgs).toHaveLength(4);

    // 1. Horizontal single-series default: height=8, rx=3, exact refined label/row spacing
    const hSingleRects = Array.from(svgs[0]!.querySelectorAll("rect"));
    expect(hSingleRects.length).toBe(6); // 2 rows * (track + fill + hit)
    expect(hSingleRects.every((r) => Number(r.getAttribute("height")) === 8)).toBe(true);
    expect(hSingleRects.every((r) => Number(r.getAttribute("rx")) === 3)).toBe(true);
    const hSingleRow0Y = Number(hSingleRects[0]!.getAttribute("y"));
    const hSingleRow1Y = Number(hSingleRects[3]!.getAttribute("y"));
    const hSingleLabel0 = Array.from(svgs[0]!.querySelectorAll("text")).find(
      (t) => t.textContent === "JSON Schema",
    )!;
    // labelY = rowY + 12, barStartY = rowY + labelLineHeight(15) + labelBarGap(4) = rowY + 19 -> delta = 7
    expect(hSingleRow0Y - Number(hSingleLabel0.getAttribute("y"))).toBe(7);
    // Next bar starts after barHeight(8) + rowGap(12) + labelLineHeight(15) + labelBarGap(4) -> 31 units below row0 bar bottom
    expect(hSingleRow1Y - (hSingleRow0Y + 8)).toBe(31);
    const hSingleVal98 = Array.from(svgs[0]!.querySelectorAll("text")).find((t) => t.textContent === "98%")!;
    expect(Number(hSingleVal98.getAttribute("y"))).toBe(hSingleRow0Y + 8 / 2 + 4);

    // 2. Horizontal grouped default: height=8, rx=3, >= 14px pitch between paired bars/labels
    const hGroupedRects = Array.from(svgs[1]!.querySelectorAll("rect"));
    expect(hGroupedRects.length).toBe(12); // 2 rows * 2 series * (track + fill + hit)
    expect(hGroupedRects.every((r) => Number(r.getAttribute("height")) === 8)).toBe(true);
    expect(hGroupedRects.every((r) => Number(r.getAttribute("rx")) === 3)).toBe(true);
    const hGroupedVals = Array.from(svgs[1]!.querySelectorAll("text")).filter(
      (t) => t.textContent === "82%" || t.textContent === "96%",
    );
    expect(hGroupedVals).toHaveLength(2);
    expect(
      Math.abs(Number(hGroupedVals[1]!.getAttribute("y")) - Number(hGroupedVals[0]!.getAttribute("y"))),
    ).toBe(14);

    // 3. Vertical single-series default: width=8, rx=3
    const vSingleRects = Array.from(svgs[2]!.querySelectorAll("rect"));
    expect(vSingleRects).toHaveLength(4);
    expect(vSingleRects.every((r) => Number(r.getAttribute("width")) === 8)).toBe(true);
    expect(vSingleRects.every((r) => Number(r.getAttribute("rx")) === 3)).toBe(true);

    // 4. Vertical grouped default: width=8, rx=3, non-overlapping bars
    const vGroupedRects = Array.from(svgs[3]!.querySelectorAll("rect"));
    expect(vGroupedRects).toHaveLength(4);
    for (const rect of vGroupedRects) {
      expect(Number(rect.getAttribute("width"))).toBe(8);
      expect(Number(rect.getAttribute("rx"))).toBe(3);
    }
    const vGroupedXs = vGroupedRects.map((r) => Number(r.getAttribute("x")));
    for (let i = 1; i < vGroupedXs.length; i += 1) {
      expect(vGroupedXs[i]!).toBeGreaterThanOrEqual(vGroupedXs[i - 1]! + 8 + 4);
    }

    expect(await axe(container)).toHaveNoViolations();
  });

  it("expands default vertical grouped barGap for wide value labels and matches explicit barWidth={8}", () => {
    const series = [
      { key: "baseline", label: "Baseline" },
      { key: "candidate", label: "Candidate" },
      { key: "target", label: "Target" },
    ];
    const data = [
      { id: "a", label: "Alpha", values: { baseline: 98.5, candidate: 100.0, target: 95.0 } },
      { id: "b", label: "Beta", values: { baseline: 84.2, candidate: 91.4, target: 90.0 } },
    ];
    const formatValue = (v: number) => `${v.toFixed(1)}%`;

    const { container } = render(() => (
      <div>
        <BarChart
          title="Default Grouped Wide Labels"
          orientation="vertical"
          maxValue={100}
          formatValue={formatValue}
          series={series}
          data={data}
        />
        <BarChart
          title="Explicit 8 Grouped Wide Labels"
          orientation="vertical"
          barWidth={8}
          maxValue={100}
          formatValue={formatValue}
          series={series}
          data={data}
        />
      </div>
    ));

    const [defaultSvg, explicitSvg] = Array.from(container.querySelectorAll('svg[role="img"]'));
    expect(defaultSvg).toBeDefined();
    expect(explicitSvg).toBeDefined();

    // Omitting barWidth produces identical layout to passing barWidth={8}
    expect(defaultSvg!.getAttribute("viewBox")).toBe(explicitSvg!.getAttribute("viewBox"));
    const defaultRects = Array.from(defaultSvg!.querySelectorAll("rect"));
    const explicitRects = Array.from(explicitSvg!.querySelectorAll("rect"));
    expect(defaultRects).toHaveLength(6);
    expect(defaultRects.map((r) => r.getAttribute("x"))).toEqual(
      explicitRects.map((r) => r.getAttribute("x")),
    );
    expect(defaultRects.every((r) => Number(r.getAttribute("width")) === 8)).toBe(true);

    // "100.0%" is 6 chars -> minGroupedPitch = ceil(6 * 6.5) + 6 = 45 -> pitch within group >= 45
    const xs = defaultRects.map((r) => Number(r.getAttribute("x")));
    expect(xs[1]! - xs[0]!).toBeGreaterThanOrEqual(45);
    expect(xs[2]! - xs[1]!).toBeGreaterThanOrEqual(45);
    // Inter-group gap >= 28 units between group 0's last bar right edge and group 1's first bar left edge
    expect(xs[3]! - (xs[2]! + 28)).toBeGreaterThanOrEqual(28);
  });
});

describe("VideoPlayer", () => {
  it("rejects javascript: and SVG data URI src values and renders a safe fallback without a video element", () => {
    const { container: jsContainer } = render(() => (
      <VideoPlayer src="javascript:alert(1)" title="Unsafe JS" />
    ));
    expect(jsContainer.querySelector("video")).toBeNull();
    expect(jsContainer.textContent).toMatch(/invalid|unsafe|unavailable|blocked/i);

    const { container: svgContainer } = render(() => (
      <VideoPlayer
        src="data:image/svg+xml;base64,PHN2Zy8+"
        title="Unsafe SVG"
      />
    ));
    expect(svgContainer.querySelector("video")).toBeNull();
    expect(svgContainer.textContent).toMatch(/invalid|unsafe|unavailable|blocked/i);
  });

  it("strips unsafe poster URLs while preserving valid src and poster attributes", () => {
    const { container: unsafePoster } = render(() => (
      <VideoPlayer
        src="/clips/sample.mp4"
        poster="javascript:alert(1)"
        title="Bad Poster"
      />
    ));
    const videoWithBadPoster = unsafePoster.querySelector("video");
    expect(videoWithBadPoster).not.toBeNull();
    expect(videoWithBadPoster?.getAttribute("src")).toBe("/clips/sample.mp4");
    expect(videoWithBadPoster?.getAttribute("poster")).toBeNull();

    const { container: unsafeSvgPoster } = render(() => (
      <VideoPlayer
        src="/clips/sample.mp4"
        poster="data:image/svg+xml;base64,PHN2Zy8+"
        title="Bad SVG Poster"
      />
    ));
    expect(unsafeSvgPoster.querySelector("video")?.getAttribute("poster")).toBeNull();

    const { container: safeDataVideo } = render(() => (
      <VideoPlayer
        src="data:video/webm;base64,GkXf"
        poster="/clips/poster.png"
        title="Inline Clip"
      />
    ));
    const videoEl = safeDataVideo.querySelector("video");
    expect(videoEl?.getAttribute("src")).toBe("data:video/webm;base64,GkXf");
    expect(videoEl?.getAttribute("poster")).toBe("/clips/poster.png");
  });

  it("supports play/pause, timeline scrubbing, mute toggle, and settings menu for playback rate (0.5x–2x), skipping, loop, and download", async () => {
    const { container } = render(() => (
      <main>
        <VideoPlayer
          src="/clips/sample.mp4"
          title="Eval Clip"
          downloadName="eval-clip.mp4"
        />
      </main>
    ));

    expect(screen.getByText("Eval Clip")).toBeInTheDocument();

    const video = container.querySelector("video") as HTMLVideoElement | null;
    expect(video).not.toBeNull();
    if (!video) return;

    Object.defineProperty(video, "duration", { value: 10, configurable: true });
    await fireEvent(video, new Event("loadedmetadata"));

    const playSpy = vi.spyOn(video, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(video, "pause").mockImplementation(() => {});

    const playBtn = screen.getByRole("button", { name: "Play video" });
    await fireEvent.click(playBtn);
    expect(playSpy).toHaveBeenCalledTimes(1);

    const pauseBtn = screen.getByRole("button", { name: "Pause video" });
    await fireEvent.click(pauseBtn);
    expect(pauseSpy).toHaveBeenCalledTimes(1);

    const scrubber = container.querySelector('input[type="range"][aria-label^="Seek"]') as HTMLInputElement | null;
    expect(scrubber).not.toBeNull();
    if (scrubber) {
      await fireEvent.input(scrubber, { target: { value: "4" } });
      await fireEvent.change(scrubber, { target: { value: "4" } });
      expect(video.currentTime).toBeCloseTo(4, 3);
    }

    const muteBtn = screen.getByRole("button", { name: /mute/i });
    const initiallyMuted = video.muted;
    await fireEvent.click(muteBtn);
    expect(video.muted).toBe(!initiallyMuted);
    const toggleMuteAgain = screen.getByRole("button", { name: /mute|unmute/i });
    await fireEvent.click(toggleMuteAgain);
    expect(video.muted).toBe(initiallyMuted);

    // Back and forward live in the bar; playback rate stays behind the settings popover.
    const beforeSkip = video.currentTime;
    await fireEvent.click(screen.getByRole("button", { name: "Skip back 10 seconds" }));
    expect(video.currentTime).toBe(0);
    await fireEvent.click(screen.getByRole("button", { name: "Skip forward 10 seconds" }));
    expect(video.currentTime).toBe(10);
    video.currentTime = beforeSkip;
    expect(screen.queryByRole("button", { name: "1.5x" })).toBeNull();

    const settingsBtn = screen.getByRole("button", { name: /video settings/i });
    await fireEvent.click(settingsBtn);

    const rate15 = screen.getByRole("button", { name: "1.5x" });
    await fireEvent.click(rate15);
    expect(video.playbackRate).toBe(1.5);
    expect(rate15).toHaveAttribute("aria-pressed", "true");

    expect(screen.queryByRole("button", { name: /frame/i })).toBeNull();

    const loopToggle = screen.getByRole("button", { name: /loop video/i });
    expect(loopToggle).toHaveAttribute("aria-pressed", "false");
    await fireEvent.click(loopToggle);
    expect(video.loop).toBe(true);
    expect(loopToggle).toHaveAttribute("aria-pressed", "true");

    const downloadLink = screen.getByRole("link", { name: /download clip/i });
    expect(downloadLink).toHaveAttribute("href", "/clips/sample.mp4");
    expect(downloadLink).toHaveAttribute("download", "eval-clip.mp4");

    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("skips by skipSeconds from the buttons and arrow keys, clamped to the clip", async () => {
    const { container } = render(() => <VideoPlayer src="/clips/skip.mp4" skipSeconds={3} />);
    const video = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "duration", { value: 5, configurable: true });
    await fireEvent(video, new Event("loadedmetadata"));
    const player = screen.getByRole("group", { name: "Video player" });

    await fireEvent.click(screen.getByRole("button", { name: "Skip back 3 seconds" }));
    expect(video.currentTime).toBe(0);
    await fireEvent.click(screen.getByRole("button", { name: "Skip forward 3 seconds" }));
    expect(video.currentTime).toBe(3);
    await fireEvent.keyDown(player, { key: "ArrowRight" });
    expect(video.currentTime).toBe(5);
    await fireEvent.keyDown(player, { key: "ArrowLeft" });
    expect(video.currentTime).toBe(2);
    await fireEvent.keyDown(player, { key: "." });
    expect(video.currentTime).toBe(2);
  });

  it("dismisses open settings popover on mouse and touch video taps without toggling playback, resets on drag-off/right-click, and keeps the overlays on one visibility states-visible", async () => {
    const flushMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    const { container } = render(() => (
      <main>
        <VideoPlayer src="/clips/dismiss.mp4" title="Dismiss Test" durationSec={10} />
      </main>
    ));

    const video = container.querySelector("video") as HTMLVideoElement;
    const settingsBtn = screen.getByRole("button", { name: /video settings/i });
    const playSpy = vi.spyOn(video, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(video, "pause").mockImplementation(() => {});

    // 1. Mouse dismiss: open popover, wait for Kobalte interact-outside listener, then click video.
    await fireEvent.click(settingsBtn);
    expect(screen.getByRole("dialog", { name: "Video settings menu" })).toBeInTheDocument();
    await flushMacrotask();

    await fireEvent.pointerDown(video, { button: 0, pointerType: "mouse" });
    await fireEvent.pointerUp(window);
    await fireEvent.click(video);
    expect(playSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Video settings menu" })).not.toBeInTheDocument();

    // 2. Touch dismiss: click arrives in a later macrotask after pointerUp; playback must still NOT toggle.
    await fireEvent.click(settingsBtn);
    expect(screen.getByRole("dialog", { name: "Video settings menu" })).toBeInTheDocument();
    await flushMacrotask();

    await fireEvent.pointerDown(video, { button: 0, pointerType: "touch" });
    await fireEvent.pointerUp(video, { button: 0, pointerType: "touch" });
    await flushMacrotask();
    await fireEvent.click(video);
    expect(playSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Video settings menu" })).not.toBeInTheDocument();

    // 3. Drag-off: pointerDown on video with menu open, release off video (no click), then normal click plays.
    await fireEvent.click(settingsBtn);
    expect(screen.getByRole("dialog", { name: "Video settings menu" })).toBeInTheDocument();
    await flushMacrotask();

    await fireEvent.pointerDown(video, { button: 0, pointerType: "mouse" });
    await fireEvent.pointerUp(document.body, { button: 0, pointerType: "mouse" });
    await fireEvent.pointerDown(video, { button: 0, pointerType: "mouse" });
    await fireEvent.pointerUp(video, { button: 0, pointerType: "mouse" });
    await fireEvent.click(video);
    expect(playSpy).toHaveBeenCalledTimes(1);

    // 4. Right-click: pointerDown with button 2 (+ contextmenu) does not latch skipNextVideoClick.
    await fireEvent.click(settingsBtn);
    expect(screen.getByRole("dialog", { name: "Video settings menu" })).toBeInTheDocument();
    await flushMacrotask();

    await fireEvent.pointerDown(video, { button: 2, pointerType: "mouse" });
    await fireEvent.contextMenu(video);
    if (screen.queryByRole("dialog", { name: "Video settings menu" })) {
      await fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    }
    expect(screen.queryByRole("dialog", { name: "Video settings menu" })).not.toBeInTheDocument();

    await fireEvent.pointerDown(video, { button: 0, pointerType: "mouse" });
    await fireEvent.pointerUp(video, { button: 0, pointerType: "mouse" });
    await fireEvent.click(video);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
  });
});

describe("DiffView", () => {
  it("computes line diff in unified mode with data-diff-kind markers and labels", () => {
    const { container } = render(() => (
      <DiffView
        mode="unified"
        beforeLabel="Baseline"
        afterLabel="Candidate"
        before={"alpha\nold line\nomega"}
        after={"alpha\nnew line\nomega"}
      />
    ));

    expect(screen.getByText("Baseline")).toBeInTheDocument();
    expect(screen.getByText("Candidate")).toBeInTheDocument();

    const contextLines = Array.from(container.querySelectorAll('[data-diff-kind="context"]'));
    const delLines = Array.from(container.querySelectorAll('[data-diff-kind="del"]'));
    const addLines = Array.from(container.querySelectorAll('[data-diff-kind="add"]'));

    expect(contextLines.map((el) => el.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("alpha"), expect.stringContaining("omega")]),
    );
    expect(delLines).toHaveLength(1);
    expect(delLines[0]?.textContent).toContain("old line");
    expect(addLines).toHaveLength(1);
    expect(addLines[0]?.textContent).toContain("new line");
  });

  it("renders side-by-side split mode with data-diff-kind markers", () => {
    const { container } = render(() => (
      <DiffView
        mode="split"
        beforeLabel="Before"
        afterLabel="After"
        before={"same\nremoved"}
        after={"same\nadded"}
      />
    ));

    expect(screen.getByText("Before")).toBeInTheDocument();
    expect(screen.getByText("After")).toBeInTheDocument();

    const delLine = container.querySelector('[data-diff-kind="del"]');
    const addLine = container.querySelector('[data-diff-kind="add"]');
    const contextLines = container.querySelectorAll('[data-diff-kind="context"]');

    expect(delLine?.textContent).toContain("removed");
    expect(addLine?.textContent).toContain("added");
    expect(contextLines.length).toBeGreaterThanOrEqual(1);
  });

  it("formats JSON cleanly when format='json'", () => {
    const { container } = render(() => (
      <DiffView
        format="json"
        before='{"model":"a","score":0.75}'
        after='{"model":"a","score":0.95}'
      />
    ));

    const contextText = Array.from(container.querySelectorAll('[data-diff-kind="context"]'))
      .map((el) => el.textContent ?? "")
      .join("\n");
    const delText = Array.from(container.querySelectorAll('[data-diff-kind="del"]'))
      .map((el) => el.textContent ?? "")
      .join("\n");
    const addText = Array.from(container.querySelectorAll('[data-diff-kind="add"]'))
      .map((el) => el.textContent ?? "")
      .join("\n");

    expect(contextText).toContain('"model": "a"');
    expect(delText).toContain('"score": 0.75');
    expect(addText).toContain('"score": 0.95');
  });

  it("renders 'No differences' when before and after are identical", () => {
    render(() => (
      <div>
        <DiffView before={"hello\nworld"} after={"hello\nworld"} />
        <DiffView
          format="json"
          before='{"ok":true,"count":2}'
          after={'{\n  "ok": true,\n  "count": 2\n}'}
        />
      </div>
    ));

    expect(screen.getAllByText(/No differences/i)).toHaveLength(2);
  });
});

describe("CompareBar", () => {
  it("renders label, signed delta strings (+9.5%, -4.2%, 0.0%), and semantic tones", () => {
    render(() => (
      <div>
        <div data-testid="cmp-positive">
          <CompareBar label="Pass Rate" delta={0.095} />
        </div>
        <div data-testid="cmp-negative">
          <CompareBar label="Safety Score" delta={-0.042} />
        </div>
        <div data-testid="cmp-neutral">
          <CompareBar label="Format Match" delta={0} />
        </div>
      </div>
    ));

    expect(screen.getByText("Pass Rate")).toBeInTheDocument();
    expect(screen.getByText("Safety Score")).toBeInTheDocument();
    expect(screen.getByText("Format Match")).toBeInTheDocument();

    expect(screen.getByText("+9.5%")).toBeInTheDocument();
    expect(screen.getByText("-4.2%")).toBeInTheDocument();
    expect(screen.getByText("0.0%")).toBeInTheDocument();

    const positiveBox = screen.getByTestId("cmp-positive");
    const negativeBox = screen.getByTestId("cmp-negative");
    const neutralBox = screen.getByTestId("cmp-neutral");

    expect(
      positiveBox.querySelector('[data-tone="positive"]') !== null ||
        positiveBox.innerHTML.includes("success"),
    ).toBe(true);
    expect(
      negativeBox.querySelector('[data-tone="negative"]') !== null ||
        negativeBox.innerHTML.includes("destructive"),
    ).toBe(true);
    expect(
      neutralBox.querySelector('[data-tone="neutral"]') !== null ||
        (!neutralBox.innerHTML.includes("success") &&
          !neutralBox.innerHTML.includes("destructive")),
    ).toBe(true);
    expect(positiveBox.querySelectorAll("[style*='width']").length).toBeGreaterThanOrEqual(1);
    expect(negativeBox.querySelectorAll("[style*='width']").length).toBeGreaterThanOrEqual(1);
  });

  it("clamps directional bar width to [-1, 1] when delta exceeds maxAbsDelta", () => {
    const { container: atBound } = render(() => (
      <CompareBar label="At Bound" delta={1} maxAbsDelta={1} />
    ));
    const { container: overBound } = render(() => (
      <CompareBar label="Over Bound" delta={2.75} maxAbsDelta={1} />
    ));

    const boundWidths = Array.from(atBound.querySelectorAll<HTMLElement>("[style*='width']")).map(
      (el) => el.style.width,
    );
    const overWidths = Array.from(overBound.querySelectorAll<HTMLElement>("[style*='width']")).map(
      (el) => el.style.width,
    );

    expect(boundWidths.length).toBeGreaterThan(0);
    expect(overWidths).toEqual(boundWidths);
    for (const w of overWidths) {
      const numeric = Number.parseFloat(w);
      expect(Number.isFinite(numeric)).toBe(true);
      expect(numeric).toBeLessThanOrEqual(100);
    }
  });

  it("respects invertTone so negative delta is positive tone (e.g., latency reduction)", () => {
    render(() => (
      <div>
        <div data-testid="cmp-faster">
          <CompareBar
            label="p50 Latency Faster"
            delta={-120}
            maxAbsDelta={500}
            formatDelta={(d) => `${d > 0 ? "+" : ""}${d}ms`}
            invertTone
          />
        </div>
        <div data-testid="cmp-slower">
          <CompareBar
            label="p50 Latency Slower"
            delta={120}
            maxAbsDelta={500}
            formatDelta={(d) => `${d > 0 ? "+" : ""}${d}ms`}
            invertTone
          />
        </div>
      </div>
    ));

    expect(screen.getByText("-120ms")).toBeInTheDocument();
    expect(screen.getByText("+120ms")).toBeInTheDocument();

    const fasterBox = screen.getByTestId("cmp-faster");
    const slowerBox = screen.getByTestId("cmp-slower");

    expect(
      fasterBox.querySelector('[data-tone="positive"]') !== null ||
        fasterBox.innerHTML.includes("success"),
    ).toBe(true);
    expect(
      slowerBox.querySelector('[data-tone="negative"]') !== null ||
        slowerBox.innerHTML.includes("destructive"),
    ).toBe(true);
  });
});

describe("eval primitives edge cases", () => {
  it("handles MetricCard flat/non-finite trends, custom trendColor, and negative/neutral tones", () => {
    const { container } = render(() => (
      <div>
        <MetricCard label="Flat" value={42} delta="-2%" deltaTone="negative" trend={[50, 50]} />
        <MetricCard
          label="Custom"
          value="100"
          delta="0%"
          deltaTone="neutral"
          trend={[Number.NaN]}
          trendColor="var(--chart-3)"
        />
      </div>
    ));

    const polylines = container.querySelectorAll("polyline");
    expect(polylines).toHaveLength(2);
    expect(polylines[0]?.getAttribute("stroke")).toBe("var(--destructive)");
    expect(polylines[1]?.getAttribute("stroke")).toBe("var(--chart-3)");
  });

  it("handles ProgressBar custom formatValue, tones, small size, and multi-segment showValue", () => {
    const { container } = render(() => (
      <div>
        <ProgressBar
          value={3}
          max={5}
          tone="info"
          size="sm"
          showValue
          formatValue={(v, m) => `${v}/${m}`}
        />
        <ProgressBar
          label="Totals"
          showValue
          segments={[
            { label: "Primary", value: 3 },
            { label: "Info", value: 2, tone: "info" },
            { label: "Invalid", value: -5, tone: "muted" },
          ]}
        />
      </div>
    ));

    expect(screen.getByText("3/5")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(container.innerHTML).toContain("bg-info");
    expect(container.innerHTML).toContain("bg-primary");
  });

  it("handles BarChart auto maxValue, default formatter, vertical single-series threshold, horizontal grouped series, and Space key", async () => {
    const onSelect = vi.fn();

    const { container: vert } = render(() => (
      <BarChart
        orientation="vertical"
        height={240}
        thresholdLine={{ value: 8.5 }}
        onBarSelect={onSelect}
        data={[
          { id: "a", label: "Alpha", value: 10 },
          { id: "b", label: "Beta", value: 6.25 },
        ]}
      />
    ));

    const vertSvg = vert.querySelector('svg[role="img"]');
    expect(vertSvg?.getAttribute("aria-label")).toBe("Bar chart");
    expect(vert.textContent).toContain("10");
    expect(vert.textContent).toContain("6.3");
    expect(vertSvg?.querySelector("line[stroke-dasharray]")).not.toBeNull();

    const vertBars = vertSvg?.querySelectorAll('[role="button"]') ?? [];
    await fireEvent.keyDown(vertBars[0]!, { key: " " });
    await fireEvent.keyDown(vertBars[0]!, { key: "Escape" });
    expect(onSelect).toHaveBeenCalledTimes(1);

    const { container: horizGrouped } = render(() => (
      <BarChart
        ariaLabel="Grouped horizontal"
        orientation="horizontal"
        series={[
          { key: "base", label: "Base" },
          { key: "cand", label: "Cand" },
        ]}
        data={[{ id: "m1", label: "Metric 1", values: { base: 4, cand: 8 } }]}
      />
    ));

    const hgSvg = horizGrouped.querySelector('svg[role="img"]');
    expect(hgSvg?.getAttribute("aria-label")).toBe("Grouped horizontal");
    expect(hgSvg?.querySelectorAll('[role="button"]')).toHaveLength(0);
  });

  it("handles VideoPlayer data URI MIME enforcement, reactive src change, download, durationSec, and play rejection", async () => {
    const { container: wrongDataSrc } = render(() => (
      <VideoPlayer src="data:image/png;base64,iVBORw0KGgo=" />
    ));
    expect(wrongDataSrc.querySelector("video")).toBeNull();

    const { container: wrongDataPoster } = render(() => (
      <VideoPlayer
        src="/clips/v1.mp4"
        poster="data:video/webm;base64,GkXf"
        subtitle="Clip subtitle"
        downloadName="clip.mp4"
        durationSec={12}
      />
    ));
    const v1 = wrongDataPoster.querySelector("video") as HTMLVideoElement;
    expect(v1.getAttribute("poster")).toBeNull();
    expect(screen.getByText("Clip subtitle")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: /video settings/i }));
    expect(document.body.querySelector('a[download="clip.mp4"]')).not.toBeNull();

    vi.spyOn(v1, "play").mockRejectedValue(new Error("blocked"));
    await fireEvent.click(screen.getByRole("button", { name: /play/i }));
    await fireEvent(v1, new Event("play"));
    await fireEvent(v1, new Event("timeupdate"));
    await fireEvent(v1, new Event("durationchange"));
    await fireEvent(v1, new Event("ended"));

    const [src, setSrc] = createSignal("/clips/a.mp4");
    const { container: reactive } = render(() => (
      <VideoPlayer src={src()} poster="data:image/png;base64,iVBORw0KGgo=" />
    ));
    const v2 = reactive.querySelector("video") as HTMLVideoElement;
    expect(v2.getAttribute("poster")).toBe("data:image/png;base64,iVBORw0KGgo=");
    vi.spyOn(v2, "pause").mockImplementation(() => {});
    setSrc("/clips/b.mp4");
    expect(v2.getAttribute("src")).toBe("/clips/b.mp4");
    setSrc("javascript:alert(1)");
    expect(reactive.querySelector("video")).toBeNull();
  });

  it("handles computeLineDiff edge cases, DiffView invalid JSON / uneven split, and CompareBar NaN", () => {
    expect(computeLineDiff("", "a\nb").map((l) => l.kind)).toEqual(["add", "add"]);
    expect(computeLineDiff("a\nb", "").map((l) => l.kind)).toEqual(["del", "del"]);

    const lcs = computeLineDiff("a\nb\nc\nd\ne", "a\nx\nc\ny\nz\ne");
    expect(lcs.filter((l) => l.kind === "context").map((l) => l.text)).toEqual(["a", "c", "e"]);
    expect(lcs.filter((l) => l.kind === "del").map((l) => l.text)).toEqual(["b", "d"]);
    expect(lcs.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["x", "y", "z"]);

    const hugeBefore = Array.from({ length: 500 }, (_, i) => `old-${i}`).join("\n");
    const hugeAfter = Array.from({ length: 500 }, (_, i) => `new-${i}`).join("\n");
    const bounded = computeLineDiff(hugeBefore, hugeAfter);
    expect(bounded.filter((l) => l.kind === "del")).toHaveLength(500);
    expect(bounded.filter((l) => l.kind === "add")).toHaveLength(500);

    const { container } = render(() => (
      <div>
        <DiffView format="json" before="{invalid" after="{changed" />
        <DiffView mode="split" before={"keep\ndel1\ndel2"} after={"keep\nadd1"} />
        <CompareBar label="Invalid" delta={Number.NaN} maxAbsDelta={0} />
      </div>
    ));

    expect(container.textContent).toContain("{invalid");
    expect(container.textContent).toContain("del2");
    expect(container.textContent).toContain("0.0%");
  });

  it("supports MetricCard tone ('warning' and 'critical') with Card and Badge composition", () => {
    const { container } = render(() => (
      <div>
        <MetricCard
          label="Error Rate"
          value="12.5%"
          delta="+3.0%"
          deltaTone="negative"
          tone="warning"
          trend={[8, 10, 12.5]}
        />
        <MetricCard
          label="Failure Rate"
          value="31.0%"
          tone="critical"
          trend={[15, 22, 31]}
        />
      </div>
    ));

    const warningCard = container.querySelector('[data-tone="warning"]');
    const criticalCard = container.querySelector('[data-tone="critical"]');
    expect(warningCard).not.toBeNull();
    expect(criticalCard).not.toBeNull();
    expect(warningCard?.className).toMatch(/border-warning/);
    expect(criticalCard?.className).toMatch(/border-destructive/);

    const polylines = container.querySelectorAll("polyline");
    expect(polylines[0]?.getAttribute("stroke")).toBe("var(--warning)");
    expect(polylines[1]?.getAttribute("stroke")).toBe("var(--destructive)");
  });

  it("supports ProgressBar indeterminate styling and ariaLabel fallback in single-value mode", () => {
    const { container } = render(() => (
      <div>
        <ProgressBar indeterminate ariaLabel="Evaluating cases" />
        <ProgressBar value={50} />
      </div>
    ));

    const bars = screen.getAllByRole("progressbar");
    expect(bars[0]).toHaveAttribute("aria-label", "Evaluating cases");
    expect(bars[0]).toHaveAttribute("data-indeterminate");
    expect(bars[0]).not.toHaveAttribute("aria-valuenow");
    expect(bars[1]).toHaveAttribute("aria-label", "Progress");

    const indeterminateFill = container.querySelector("[data-indeterminate] .animate-pulse, [data-indeterminate][class*='data-[indeterminate]:animate-pulse']");
    expect(indeterminateFill).not.toBeNull();
    expect(indeterminateFill?.className).toContain("data-[indeterminate]:w-1/3");
    expect(indeterminateFill?.className).toContain("data-[indeterminate]:animate-pulse");
  });

  it("keeps BarChart onBarSelect and formatValue reactive, renders visible focus indicator, and handles zero-value bars", async () => {
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();
    const [handler, setHandler] = createSignal<((item: { id: string; label: string; value?: number }) => void) | undefined>(undefined);
    const [suffix, setSuffix] = createSignal("%");

    const { container: horiz } = render(() => (
      <BarChart
        orientation="horizontal"
        maxValue={100}
        onBarSelect={handler()}
        formatValue={(v) => `${v}${suffix()}`}
        data={[
          { id: "zero", label: "Zero", value: 0 },
          { id: "half", label: "Half", value: 50 },
        ]}
      />
    ));

    expect(horiz.querySelectorAll('[role="button"]')).toHaveLength(0);

    setHandler(() => firstHandler);
    setSuffix("pts");

    const buttons = horiz.querySelectorAll<SVGElement>('[role="button"]');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.getAttribute("aria-label")).toBe("Zero: 0pts");
    expect(Number.parseFloat(buttons[0]?.getAttribute("width") ?? "0")).toBeGreaterThan(0);
    expect(buttons[0]?.getAttribute("class")).toContain("focus-visible:stroke-ring");
    expect(buttons[0]?.getAttribute("class")).toContain("focus-visible:stroke-2");

    await fireEvent.click(buttons[0]!);
    expect(firstHandler).toHaveBeenCalledTimes(1);

    setHandler(() => secondHandler);
    await fireEvent.click(buttons[0]!);
    expect(secondHandler).toHaveBeenCalledTimes(1);

    const { container: vert } = render(() => (
      <BarChart
        orientation="vertical"
        maxValue={100}
        onBarSelect={vi.fn()}
        data={[{ id: "zero", label: "Zero", value: 0 }]}
      />
    ));
    const baseline = vert.querySelector("svg line");
    const zeroRect = vert.querySelector('svg rect[role="button"]');
    expect(baseline).not.toBeNull();
    expect(zeroRect).not.toBeNull();
    const baselineY = Number.parseFloat(baseline?.getAttribute("y1") ?? "0");
    const rectY = Number.parseFloat(zeroRect?.getAttribute("y") ?? "0");
    const rectH = Number.parseFloat(zeroRect?.getAttribute("height") ?? "0");
    expect(rectY + rectH).toBeCloseTo(baselineY, 4);
    expect(zeroRect?.getAttribute("class")).toContain("focus-visible:stroke-ring");
  });

  it("syncs VideoPlayer reactive muted prop, uses theater frame border, and guards zero-duration scrubber", async () => {
    const [muted, setMuted] = createSignal(false);
    const { container } = render(() => (
      <VideoPlayer src="/clips/reactive.mp4" title="Reactive Clip" muted={muted()} />
    ));

    expect(container.innerHTML).toContain("border-border");

    const video = container.querySelector("video") as HTMLVideoElement;
    const scrubber = container.querySelector('input[type="range"][aria-label^="Seek"]') as HTMLInputElement;
    expect(scrubber.disabled).toBe(true);
    expect(scrubber.getAttribute("step")).toBe("0.1");
    expect(scrubber.getAttribute("aria-valuetext")).toBe("0:00 of 0:00");

    expect(video.muted).toBe(false);
    setMuted(true);
    expect(video.muted).toBe(true);
    setMuted(false);
    expect(video.muted).toBe(false);

    Object.defineProperty(video, "duration", { value: 10, configurable: true });
    await fireEvent(video, new Event("loadedmetadata"));
    expect(scrubber.disabled).toBe(false);
    expect(scrubber.getAttribute("aria-valuetext")).toBe("0:00 of 0:10");
  });

  it("renders screen-reader Added/Removed labels in DiffView unified and split modes", () => {
    const { container: unified } = render(() => (
      <DiffView mode="unified" before={"same\nold"} after={"same\nnew"} />
    ));

    const unifiedDel = unified.querySelector('[data-diff-kind="del"] .sr-only');
    const unifiedAdd = unified.querySelector('[data-diff-kind="add"] .sr-only');
    expect(unifiedDel?.textContent).toBe("Removed: ");
    expect(unifiedAdd?.textContent).toBe("Added: ");
    expect(unified.querySelector('[data-diff-kind="context"] .sr-only')).toBeNull();

    const { container: split } = render(() => (
      <DiffView mode="split" before={"same\nold"} after={"same\nnew"} />
    ));

    const splitDel = split.querySelector('[data-diff-kind="del"] .sr-only');
    const splitAdd = split.querySelector('[data-diff-kind="add"] .sr-only');
    expect(splitDel?.textContent).toBe("Removed: ");
    expect(splitAdd?.textContent).toBe("Added: ");
    expect(split.querySelector('[data-diff-kind="context"] .sr-only')).toBeNull();
  });
});
