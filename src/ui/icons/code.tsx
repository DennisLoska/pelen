import { createIcon } from "./factory.js";

/** Geometric angle brackets icon for code. */
export const IconCode = createIcon("IconCode", () => (
  <>
    <polyline points="8 7.5 3.5 12 8 16.5" />
    <polyline points="16 7.5 20.5 12 16 16.5" />
    <line x1="13.75" y1="5.5" x2="10.25" y2="18.5" />
  </>
));

/** Geometric terminal prompt icon for shells and CLIs. */
export const IconTerminal = createIcon("IconTerminal", () => (
  <>
    <rect x="3" y="4.5" width="18" height="15" rx="2.25" />
    <polyline points="7.25 9.5 10.25 12 7.25 14.5" />
    <line x1="12.5" y1="14.5" x2="16.75" y2="14.5" />
  </>
));

/** Geometric wrench icon for tools and configuration. */
export const IconWrench = createIcon("IconWrench", () => (
  <path d="M15.25 4.25 13 6.5l4.5 4.5 2.25-2.25a5 5 0 0 1-6.5 4.9L7.4 19.5a2.05 2.05 0 1 1-2.9-2.9l5.85-5.85a5 5 0 0 1 4.9-6.5Z" />
));

/** Geometric document icon for files and artifacts. */
export const IconFile = createIcon("IconFile", () => (
  <>
    <path d="M6 3.5h7.5L18.5 8.5V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z" />
    <polyline points="13.5 3.5 13.5 8.5 18.5 8.5" />
  </>
));

/** Geometric folder icon for directories and workspaces. */
export const IconFolder = createIcon("IconFolder", () => (
  <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.25l2 2.5H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18V6.5Z" />
));

/** Geometric branch icon for Git and version control. */
export const IconGitBranch = createIcon("IconGitBranch", () => (
  <>
    <circle cx="6.5" cy="6" r="2.25" />
    <circle cx="6.5" cy="18" r="2.25" />
    <circle cx="17.5" cy="8.5" r="2.25" />
    <line x1="6.5" y1="8.25" x2="6.5" y2="15.75" />
    <path d="M17.5 10.75a5 5 0 0 1-5 5H6.5" />
  </>
));

/** Geometric chain link icon for URLs and references. */
export const IconLink = createIcon("IconLink", () => (
  <>
    <path d="M10.25 13.75a4 4 0 0 0 5.65 0l3.25-3.25a4 4 0 0 0-5.65-5.65l-1.5 1.5" />
    <path d="M13.75 10.25a4 4 0 0 0-5.65 0l-3.25 3.25a4 4 0 0 0 5.65 5.65l1.5-1.5" />
  </>
));
