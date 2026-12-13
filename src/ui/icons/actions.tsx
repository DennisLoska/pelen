import { createIcon } from "./factory.js";

/** Geometric plus icon for adding and creating. */
export const IconPlus = createIcon("IconPlus", () => (
  <>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </>
));

/** Geometric minus icon for removing and collapsing. */
export const IconMinus = createIcon("IconMinus", () => (
  <line x1="5" y1="12" x2="19" y2="12" />
));

/** Geometric cross icon for closing and dismissing. */
export const IconX = createIcon("IconX", () => (
  <>
    <line x1="5.5" y1="5.5" x2="18.5" y2="18.5" />
    <line x1="18.5" y1="5.5" x2="5.5" y2="18.5" />
  </>
));

/** Geometric overlapping-sheets icon for copying to the clipboard. */
export const IconCopy = createIcon("IconCopy", () => (
  <>
    <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
    <path d="M5.5 15.5H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h9a1.5 1.5 0 0 1 1.5 1.5v0.5" />
  </>
));

/** Geometric trash can icon for deleting. */
export const IconTrash = createIcon("IconTrash", () => (
  <>
    <line x1="4" y1="6.5" x2="20" y2="6.5" />
    <path d="M9 6.5V4.75A1.25 1.25 0 0 1 10.25 3.5h3.5A1.25 1.25 0 0 1 15 4.75V6.5" />
    <path d="M6.25 6.5 7.25 19a1.75 1.75 0 0 0 1.75 1.5h6a1.75 1.75 0 0 0 1.75-1.5l1-12.5" />
    <line x1="10" y1="10.5" x2="10" y2="16.5" />
    <line x1="14" y1="10.5" x2="14" y2="16.5" />
  </>
));

/** Geometric download tray icon. */
export const IconDownload = createIcon("IconDownload", () => (
  <>
    <line x1="12" y1="4" x2="12" y2="15" />
    <polyline points="7.5 10.5 12 15 16.5 10.5" />
    <path d="M4.5 16.5v2a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
  </>
));

/** Geometric upload tray icon. */
export const IconUpload = createIcon("IconUpload", () => (
  <>
    <line x1="12" y1="15" x2="12" y2="4" />
    <polyline points="7.5 8.5 12 4 16.5 8.5" />
    <path d="M4.5 16.5v2a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
  </>
));

/** Geometric circular arrows icon for refreshing and retrying. */
export const IconRefresh = createIcon("IconRefresh", () => (
  <>
    <path d="M19.5 8.5A8 8 0 0 0 5.5 6.75" />
    <polyline points="19.5 4 19.5 8.5 15 8.5" />
    <path d="M4.5 15.5a8 8 0 0 0 14 1.75" />
    <polyline points="4.5 20 4.5 15.5 9 15.5" />
  </>
));

/** Geometric magnifier icon for search. */
export const IconSearch = createIcon("IconSearch", () => (
  <>
    <circle cx="10.75" cy="10.75" r="6.75" />
    <line x1="15.75" y1="15.75" x2="20.5" y2="20.5" />
  </>
));

/** Geometric funnel icon for filtering. */
export const IconFilter = createIcon("IconFilter", () => (
  <polygon points="3.5 5 20.5 5 14 12.5 14 19.5 10 17.5 10 12.5" />
));

/** Geometric sliders icon for settings and tuning. */
export const IconSliders = createIcon("IconSliders", () => (
  <>
    <line x1="4" y1="6.5" x2="8.5" y2="6.5" />
    <line x1="12.5" y1="6.5" x2="20" y2="6.5" />
    <circle cx="10.5" cy="6.5" r="2" />
    <line x1="4" y1="12" x2="13.5" y2="12" />
    <line x1="17.5" y1="12" x2="20" y2="12" />
    <circle cx="15.5" cy="12" r="2" />
    <line x1="4" y1="17.5" x2="7" y2="17.5" />
    <line x1="11" y1="17.5" x2="20" y2="17.5" />
    <circle cx="9" cy="17.5" r="2" />
  </>
));

/** Geometric vertical ellipsis icon for overflow menus. */
export const IconMoreVertical = createIcon("IconMoreVertical", () => (
  <>
    <circle cx="12" cy="5.5" r="1.25" />
    <circle cx="12" cy="12" r="1.25" />
    <circle cx="12" cy="18.5" r="1.25" />
  </>
));

/** Geometric dotted grip icon for drag handles. */
export const IconGrip = createIcon("IconGrip", () => (
  <>
    <circle cx="9" cy="6" r="1.15" />
    <circle cx="9" cy="12" r="1.15" />
    <circle cx="9" cy="18" r="1.15" />
    <circle cx="15" cy="6" r="1.15" />
    <circle cx="15" cy="12" r="1.15" />
    <circle cx="15" cy="18" r="1.15" />
  </>
));
