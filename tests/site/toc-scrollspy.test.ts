import { describe, expect, it, vi } from "vitest";
import {
  computeActiveHeadingId,
  DEFAULT_ACTIVATION_OFFSET,
  observeActiveHeading,
  parseHashHeadingId,
} from "../../site/src/docs/toc-scrollspy.js";

describe("computeActiveHeadingId", () => {
  const headings = [
    { id: "overview", top: 180 },
    { id: "installation", top: 620 },
    { id: "configuration", top: 1180 },
    { id: "faq", top: 1850 },
  ];

  it("returns undefined for an empty heading list", () => {
    expect(
      computeActiveHeadingId({
        headings: [],
        scrollY: 0,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBeUndefined();
  });

  it("returns the sole heading id when only one heading exists", () => {
    expect(
      computeActiveHeadingId({
        headings: [{ id: "only", top: 400 }],
        scrollY: 500,
        viewportHeight: 900,
        documentHeight: 2000,
      }),
    ).toBe("only");
  });

  it("highlights the first heading at and near the top of the page", () => {
    expect(
      computeActiveHeadingId({
        headings,
        scrollY: 0,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBe("overview");

    expect(
      computeActiveHeadingId({
        headings: [
          { id: "overview", top: 40 },
          { id: "installation", top: 80 },
          { id: "configuration", top: 600 },
        ],
        scrollY: 10,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBe("overview");
  });

  it("highlights the last heading at or above the activation offset while scrolling through the middle", () => {
    expect(
      computeActiveHeadingId({
        headings: [
          { id: "overview", top: -320 },
          { id: "installation", top: DEFAULT_ACTIVATION_OFFSET },
          { id: "configuration", top: 520 },
          { id: "faq", top: 1120 },
        ],
        scrollY: 520,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBe("installation");

    expect(
      computeActiveHeadingId({
        headings: [
          { id: "overview", top: -320 },
          { id: "installation", top: DEFAULT_ACTIVATION_OFFSET + 1 },
          { id: "configuration", top: 520 },
          { id: "faq", top: 1120 },
        ],
        scrollY: 520,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBe("overview");

    expect(
      computeActiveHeadingId({
        headings: [
          { id: "overview", top: -900 },
          { id: "installation", top: -420 },
          { id: "configuration", top: 45 },
          { id: "faq", top: 640 },
        ],
        scrollY: 1100,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBe("configuration");
  });

  it("falls back to the first heading when scrolled slightly past top but no heading reached the offset yet", () => {
    expect(
      computeActiveHeadingId({
        headings: [
          { id: "overview", top: 320 },
          { id: "installation", top: 840 },
          { id: "configuration", top: 1300 },
        ],
        scrollY: 120,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBe("overview");
  });

  it("highlights the last heading at the bottom of the page even when the last section is short", () => {
    expect(
      computeActiveHeadingId({
        headings: [
          { id: "overview", top: -1500 },
          { id: "installation", top: -900 },
          { id: "configuration", top: -120 },
          { id: "faq", top: 480 },
        ],
        scrollY: 1495,
        viewportHeight: 900,
        documentHeight: 2400,
      }),
    ).toBe("faq");
  });

  it("highlights the first heading on a short non-scrollable page instead of snapping to the last", () => {
    expect(
      computeActiveHeadingId({
        headings: [
          { id: "overview", top: 120 },
          { id: "installation", top: 320 },
          { id: "configuration", top: 480 },
        ],
        scrollY: 0,
        viewportHeight: 900,
        documentHeight: 650,
      }),
    ).toBe("overview");
  });

  it("handles barely scrollable pages cleanly at both top and bottom", () => {
    const shortScrollHeadings = [
      { id: "overview", top: 120 },
      { id: "installation", top: 380 },
      { id: "faq", top: 640 },
    ];
    expect(
      computeActiveHeadingId({
        headings: shortScrollHeadings,
        scrollY: 0,
        viewportHeight: 800,
        documentHeight: 810,
      }),
    ).toBe("overview");
    expect(
      computeActiveHeadingId({
        headings: shortScrollHeadings,
        scrollY: 10,
        viewportHeight: 800,
        documentHeight: 810,
      }),
    ).toBe("faq");
  });
});

describe("parseHashHeadingId", () => {
  const ids = ["a", "overview", "api-reference", "café-notes"];

  it("matches valid hash fragments with and without encoding or leading #", () => {
    expect(parseHashHeadingId("#api-reference", ids)).toBe("api-reference");
    expect(parseHashHeadingId("#caf%C3%A9-notes", ids)).toBe("café-notes");
    expect(parseHashHeadingId("#a", ids)).toBe("a");
    expect(parseHashHeadingId("a", ids)).toBe("a");
  });

  it("returns undefined for empty, unknown, or malformed hashes", () => {
    expect(parseHashHeadingId(undefined, ids)).toBeUndefined();
    expect(parseHashHeadingId("", ids)).toBeUndefined();
    expect(parseHashHeadingId("#", ids)).toBeUndefined();
    expect(parseHashHeadingId("#missing", ids)).toBeUndefined();
    expect(parseHashHeadingId("#%E0%A4%A", ids)).toBeUndefined();
  });
});

describe("observeActiveHeading (SSR safety in Node)", () => {
  it("resolves initial heading without touching window or document and disposes cleanly", () => {
    const onActiveChange = vi.fn();
    const controller = observeActiveHeading({
      headingIds: ["intro", "setup", "usage"],
      initialHash: "#setup",
      onActiveChange,
    });

    expect(onActiveChange).toHaveBeenCalledWith("setup");
    expect(() => controller.update()).not.toThrow();
    expect(() => controller.selectHeading("usage")).not.toThrow();
    expect(onActiveChange).toHaveBeenLastCalledWith("usage");
    expect(() => controller.syncHash("#intro")).not.toThrow();
    expect(onActiveChange).toHaveBeenLastCalledWith("intro");
    expect(() => controller.dispose()).not.toThrow();
  });

  it("falls back to the first heading on SSR when no hash matches", () => {
    const onActiveChange = vi.fn();
    const controller = observeActiveHeading({
      headingIds: ["intro", "setup", "usage"],
      onActiveChange,
    });

    expect(onActiveChange).toHaveBeenCalledWith("intro");
    controller.dispose();
  });
});
