import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { BarChart } from "../../src/ui/data/bar-chart.js";

describe("BarChart vertical on a phone", () => {
  it("gives short-labelled single bars narrow columns", () => {
    const data = Array.from({ length: 14 }, (_, i) => ({ id: `d${i}`, label: String(i + 10), value: i % 2 }));
    render(() => <BarChart ariaLabel="Days" orientation="vertical" data={data} />);
    // jsdom measures nothing, so the chart is as wide as its columns need, or the 440px fallback.
    const chart = screen.getByRole("img", { name: "Days" });
    expect(Number(chart.getAttribute("width"))).toBeLessThanOrEqual(440);
    const columns = Array.from({ length: 31 }, (_, i) => ({ id: `d${i}`, label: String(i), value: 1 }));
    render(() => <BarChart ariaLabel="Month" orientation="vertical" data={columns} />);
    expect(Number(screen.getByRole("img", { name: "Month" }).getAttribute("width"))).toBe(16 + 31 * 18);
  });
});
