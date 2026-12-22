import type { SurfaceId } from "../../scripts/lib/verification-matrix.mjs";

export interface AcceptedViolation {
  readonly surface: SurfaceId;
  /** axe rule id, e.g. `color-contrast`. */
  readonly rule: string;
  /** Selector substring, so the same rule on another element still fails. */
  readonly target: string;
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
 * Known serious or critical violations. Every entry needs an open issue.
 * The contrast violations appear only when the host's CPU, GPU or RAM is above
 * the tone thresholds, so an unused entry does not mean it is fixed.
 */
export const AXE_ALLOWLIST: readonly AcceptedViolation[] = [
  ...forSurfaces(ALL_SURFACES, { rule: "color-contrast", target: ".text-destructive", issue: issue(224) }),
  ...forSurfaces(["system"], { rule: "color-contrast", target: ".text-warning", issue: issue(224) }),
  ...forSurfaces(["tasks", "eval", "settings"], {
    rule: "aria-hidden-focus",
    target: 'div[aria-hidden="true"]',
    issue: issue(222),
  }),
  ...forSurfaces(["chat"], { rule: "label-content-name-mismatch", target: ".border-l-2", issue: issue(223) }),
];
