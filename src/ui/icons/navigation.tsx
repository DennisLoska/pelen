import { createIcon } from "./factory.js";

/** Geometric hamburger menu icon for opening navigation. */
export const IconMenu = createIcon("IconMenu", () => (
  <>
    <line x1="3.5" y1="6.5" x2="20.5" y2="6.5" />
    <line x1="3.5" y1="12" x2="20.5" y2="12" />
    <line x1="3.5" y1="17.5" x2="20.5" y2="17.5" />
  </>
));

/** Geometric downward chevron icon for expanding and dropdowns. */
export const IconChevronDown = createIcon("IconChevronDown", () => (
  <polyline points="5.5 9.25 12 15.75 18.5 9.25" />
));

/** Geometric upward chevron icon for collapsing. */
export const IconChevronUp = createIcon("IconChevronUp", () => (
  <polyline points="5.5 14.75 12 8.25 18.5 14.75" />
));

/** Geometric rightward chevron icon for next steps and breadcrumbs. */
export const IconChevronRight = createIcon("IconChevronRight", () => (
  <polyline points="9.25 5.5 15.75 12 9.25 18.5" />
));

/** Geometric leftward chevron icon for going back. */
export const IconChevronLeft = createIcon("IconChevronLeft", () => (
  <polyline points="14.75 5.5 8.25 12 14.75 18.5" />
));

/** Geometric upward arrow icon for sending and scrolling to the top. */
export const IconArrowUp = createIcon("IconArrowUp", () => (
  <>
    <line x1="12" y1="19.5" x2="12" y2="4.5" />
    <polyline points="6.5 10 12 4.5 17.5 10" />
  </>
));

/** Geometric downward arrow icon for scrolling to the bottom. */
export const IconArrowDown = createIcon("IconArrowDown", () => (
  <>
    <line x1="12" y1="4.5" x2="12" y2="19.5" />
    <polyline points="6.5 14 12 19.5 17.5 14" />
  </>
));

/** Geometric leftward arrow icon for returning. */
export const IconArrowLeft = createIcon("IconArrowLeft", () => (
  <>
    <line x1="19.5" y1="12" x2="4.5" y2="12" />
    <polyline points="10 6.5 4.5 12 10 17.5" />
  </>
));

/** Geometric rightward arrow icon for continuing. */
export const IconArrowRight = createIcon("IconArrowRight", () => (
  <>
    <line x1="4.5" y1="12" x2="19.5" y2="12" />
    <polyline points="14 6.5 19.5 12 14 17.5" />
  </>
));

/** Geometric left-panel icon for collapsing a sidebar. */
export const IconPanelLeftClose = createIcon("IconPanelLeftClose", () => (
  <>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <line x1="9" y1="4" x2="9" y2="20" />
    <polyline points="16 9.5 13.5 12 16 14.5" />
  </>
));

/** Geometric left-panel icon for expanding a sidebar. */
export const IconPanelLeftOpen = createIcon("IconPanelLeftOpen", () => (
  <>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <line x1="9" y1="4" x2="9" y2="20" />
    <polyline points="13.5 9.5 16 12 13.5 14.5" />
  </>
));

/** Geometric external link icon for links that open a new tab. */
export const IconExternalLink = createIcon("IconExternalLink", () => (
  <>
    <path d="M14 4.5h5.5V10" />
    <line x1="19.5" y1="4.5" x2="11" y2="13" />
    <path d="M18 13.5v4a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
  </>
));
