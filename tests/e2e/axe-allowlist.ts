import type { SurfaceId } from "../../scripts/lib/verification-matrix.mjs";

export type ColorScheme = "light" | "dark";

export interface AcceptedViolation {
  readonly surface: SurfaceId;
  /** axe rule id, e.g. `color-contrast`. */
  readonly rule: string;
  /** Selector substring, so the same rule on another element still fails. */
  readonly target: string;
  /** Limits the exception to one color scheme when set. */
  readonly scheme?: ColorScheme;
  /** CSS selector the violating node or an ancestor must match (`node.closest(within)`). */
  readonly within: string;
  /** GitHub issue that tracks the fix. */
  readonly issue: string;
}

const ALL_SURFACES: readonly SurfaceId[] = ["tasks", "chat", "insights", "eval", "settings", "system"];
const issue = (id: number) => `https://github.com/DennisLoska/pelen/issues/${id}`;
const forSurfaces = (
  surfaces: readonly SurfaceId[],
  entry: Omit<AcceptedViolation, "surface">,
): AcceptedViolation[] => surfaces.map((surface) => ({ surface, ...entry }));

/**
 * Known serious or critical violations. Every entry needs an open issue and a DOM scope (`within`).
 * The contrast violations appear only in light mode inside the telemetry status strip when the
 * host's CPU, GPU or RAM is above the tone thresholds, so an unused entry does not mean it is fixed.
 */
export const AXE_ALLOWLIST: readonly AcceptedViolation[] = [
  ...forSurfaces(ALL_SURFACES, {
    rule: "color-contrast",
    target: ".text-destructive",
    scheme: "light",
    within: "[data-metric]",
    issue: issue(224),
  }),
  ...forSurfaces(ALL_SURFACES, {
    rule: "color-contrast",
    target: ".text-warning",
    scheme: "light",
    within: "[data-metric]",
    issue: issue(224),
  }),
  ...forSurfaces(["tasks", "eval", "settings"], {
    rule: "aria-hidden-focus",
    target: 'div[aria-hidden="true"]',
    within: 'div[aria-hidden="true"]:has(select)',
    issue: issue(222),
  }),
  ...forSurfaces(["chat"], {
    rule: "label-content-name-mismatch",
    target: ".py-2\\.5",
    within: 'nav[aria-label="Conversations"] button[data-slot="session-select"]',
    issue: issue(223),
  }),
  ...forSurfaces(["settings"], {
    rule: "scrollable-region-focusable",
    target: "pre",
    within: "pre.overflow-auto:has(> code[data-lang])",
    issue: issue(226),
  }),
  // Any surface can show a toast while axe runs.
  ...forSurfaces(ALL_SURFACES, {
    rule: "list",
    target: "ol",
    within: 'div[role="region"] > ol:has(> li[role="status"][data-toast-id])',
    issue: issue(227),
  }),
];
