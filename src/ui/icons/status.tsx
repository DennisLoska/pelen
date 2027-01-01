import { createIcon } from "./factory.js";

/** Geometric check mark icon for success and selection. */
export const IconCheck = createIcon("IconCheck", () => (
  <polyline points="4.5 12.5 9.5 17.5 19.5 6.5" />
));

/** Geometric warning triangle icon for alerts and errors. */
export const IconAlert = createIcon("IconAlert", () => (
  <>
    <path d="M10.45 4.4 3.55 17.4A1.75 1.75 0 0 0 5.1 20h13.8a1.75 1.75 0 0 0 1.55-2.6l-6.9-13a1.75 1.75 0 0 0-3.1 0Z" />
    <line x1="12" y1="9.5" x2="12" y2="13.75" />
    <circle cx="12" cy="16.75" r="0.65" />
  </>
));

/** Geometric shield icon for security. */
export const IconShield = createIcon("IconShield", () => (
  <path d="M12 3.5 19.25 6.25v5.5c0 4.5-3.1 7.65-7.25 8.75-4.15-1.1-7.25-4.25-7.25-8.75v-5.5L12 3.5Z" />
));

/** Geometric circled information icon. */
export const IconInfo = createIcon("IconInfo", () => (
  <>
    <circle cx="12" cy="12" r="8.5" />
    <line x1="12" y1="11.25" x2="12" y2="16.25" />
    <circle cx="12" cy="8.25" r="0.65" />
  </>
));

/** Geometric clock icon for time and pending states. */
export const IconClock = createIcon("IconClock", () => (
  <>
    <circle cx="12" cy="12" r="8.5" />
    <polyline points="12 7.25 12 12 15.5 14" />
  </>
));

/** Geometric padlock icon for private and secured content. */
export const IconLock = createIcon("IconLock", () => (
  <>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
    <path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" />
    <circle cx="12" cy="15.25" r="1" />
  </>
));

/** Geometric eye icon for viewing and previews. */
export const IconEye = createIcon("IconEye", () => (
  <>
    <path d="M2.75 12s3.5-6 9.25-6 9.25 6 9.25 6-3.5 6-9.25 6-9.25-6-9.25-6Z" />
    <circle cx="12" cy="12" r="2.75" />
  </>
));

/** Geometric bell icon for notifications. */
export const IconBell = createIcon("IconBell", () => (
  <>
    <path d="M6.5 10.25a5.5 5.5 0 0 1 11 0c0 4 1.75 5.5 2.25 6.25H4.25c0.5-0.75 2.25-2.25 2.25-6.25Z" />
    <path d="M9.75 19.25a2.4 2.4 0 0 0 4.5 0" />
  </>
));

/** Geometric stacked coins icon for cost and budgets. */
export const IconCoins = createIcon("IconCoins", () => (
  <>
    <ellipse cx="9" cy="6" rx="5.5" ry="2.5" />
    <path d="M3.5 6v8c0 1.1 1.5 2 3.75 2.35" />
    <path d="M3.5 10c0 1.1 1.5 2 3.75 2.35" />
    <path d="M14.5 6v3" />
    <ellipse cx="15" cy="12" rx="5.5" ry="2.5" />
    <path d="M9.5 12v6c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-6" />
    <path d="M9.5 15c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5" />
  </>
));
