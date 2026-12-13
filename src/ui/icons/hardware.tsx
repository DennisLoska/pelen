import { createIcon } from "./factory.js";

/** Geometric monitor icon for displays and the system theme. */
export const IconMonitor = createIcon("IconMonitor", () => (
  <>
    <rect x="3" y="4" width="18" height="12.5" rx="2" />
    <line x1="12" y1="16.5" x2="12" y2="20" />
    <line x1="8" y1="20" x2="16" y2="20" />
  </>
));

/** Geometric processor chip icon for CPU metrics. */
export const IconCpu = createIcon("IconCpu", () => (
  <>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="0.75" />
    <line x1="9.5" y1="3" x2="9.5" y2="6" />
    <line x1="14.5" y1="3" x2="14.5" y2="6" />
    <line x1="9.5" y1="18" x2="9.5" y2="21" />
    <line x1="14.5" y1="18" x2="14.5" y2="21" />
    <line x1="3" y1="9.5" x2="6" y2="9.5" />
    <line x1="3" y1="14.5" x2="6" y2="14.5" />
    <line x1="18" y1="9.5" x2="21" y2="9.5" />
    <line x1="18" y1="14.5" x2="21" y2="14.5" />
  </>
));

/** Geometric graphics card icon for GPU metrics. */
export const IconGpu = createIcon("IconGpu", () => (
  <>
    <rect x="4.5" y="6" width="16.5" height="10.5" rx="1.75" />
    <line x1="4.5" y1="4.5" x2="4.5" y2="19.5" />
    <line x1="2.75" y1="4.5" x2="4.5" y2="4.5" />
    <circle cx="9.5" cy="11.25" r="2.25" />
    <circle cx="16" cy="11.25" r="2.25" />
    <line x1="8.5" y1="16.5" x2="8.5" y2="19.25" />
    <line x1="12" y1="16.5" x2="12" y2="19.25" />
    <line x1="15.5" y1="16.5" x2="15.5" y2="19.25" />
  </>
));

/** Geometric memory module icon for RAM and VRAM. */
export const IconMemory = createIcon("IconMemory", () => (
  <>
    <rect x="3" y="6.5" width="18" height="9" rx="1.75" />
    <rect x="6" y="9" width="2.75" height="4" rx="0.5" />
    <rect x="10.6" y="9" width="2.75" height="4" rx="0.5" />
    <rect x="15.25" y="9" width="2.75" height="4" rx="0.5" />
    <line x1="6.5" y1="15.5" x2="6.5" y2="18.5" />
    <line x1="10" y1="15.5" x2="10" y2="18.5" />
    <line x1="14" y1="15.5" x2="14" y2="18.5" />
    <line x1="17.5" y1="15.5" x2="17.5" y2="18.5" />
  </>
));

/** Geometric hard drive icon for disk storage. */
export const IconHardDrive = createIcon("IconHardDrive", () => (
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.25" />
    <line x1="3.5" y1="13.5" x2="20.5" y2="13.5" />
    <circle cx="7.5" cy="16.5" r="0.75" />
    <line x1="11.5" y1="16.5" x2="16.5" y2="16.5" />
  </>
));

/** Geometric server rack icon for hosts and nodes. */
export const IconServer = createIcon("IconServer", () => (
  <>
    <rect x="3.5" y="4" width="17" height="6.5" rx="1.75" />
    <rect x="3.5" y="13.5" width="17" height="6.5" rx="1.75" />
    <circle cx="7.25" cy="7.25" r="0.75" />
    <circle cx="7.25" cy="16.75" r="0.75" />
    <line x1="11" y1="7.25" x2="17" y2="7.25" />
    <line x1="11" y1="16.75" x2="17" y2="16.75" />
  </>
));

/** Geometric database cylinder icon. */
export const IconDatabase = createIcon("IconDatabase", () => (
  <>
    <ellipse cx="12" cy="6.25" rx="7.5" ry="2.75" />
    <path d="M4.5 6.25v11.5c0 1.52 3.36 2.75 7.5 2.75s7.5-1.23 7.5-2.75V6.25" />
    <path d="M4.5 12c0 1.52 3.36 2.75 7.5 2.75s7.5-1.23 7.5-2.75" />
  </>
));

/** Geometric sun icon for the light theme. */
export const IconSun = createIcon("IconSun", () => (
  <>
    <circle cx="12" cy="12" r="4" />
    <line x1="12" y1="3" x2="12" y2="5" />
    <line x1="12" y1="19" x2="12" y2="21" />
    <line x1="3" y1="12" x2="5" y2="12" />
    <line x1="19" y1="12" x2="21" y2="12" />
    <line x1="5.64" y1="5.64" x2="7.05" y2="7.05" />
    <line x1="16.95" y1="16.95" x2="18.36" y2="18.36" />
    <line x1="18.36" y1="5.64" x2="16.95" y2="7.05" />
    <line x1="7.05" y1="16.95" x2="5.64" y2="18.36" />
  </>
));

/** Geometric moon icon for the dark theme. */
export const IconMoon = createIcon("IconMoon", () => (
  <path d="M19.25 14.5A7.25 7.25 0 0 1 9.5 4.75a7.5 7.5 0 1 0 9.75 9.75Z" />
));
