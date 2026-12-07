import { splitProps, type Component, type JSX } from "solid-js";
import { cn } from "./cn.js";

/** Props shared by every inline SVG icon. */
export interface IconProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  /** Rendered width and height in pixels. @default 16 */
  size?: number;
  /** Additional classes merged onto the `<svg>` element. */
  class?: string;
}

/**
 * Creates a decorative, `currentColor`-stroked 24x24 icon component.
 * Icons are always `aria-hidden`; label the surrounding control instead.
 */
export function createIcon(displayName: string, paths: () => JSX.Element): Component<IconProps> {
  const Icon: Component<IconProps> = (props) => {
    const [local, rest] = splitProps(props, ["size", "class"]);
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={local.size ?? 16}
        height={local.size ?? 16}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        class={cn("shrink-0", local.class)}
        {...rest}
        aria-hidden="true"
      >
        {paths()}
      </svg>
    );
  };
  Object.defineProperty(Icon, "name", { value: displayName });
  return Icon;
}

export const IconPaperclip = createIcon("IconPaperclip", () => (
  <path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />
));

export const IconMic = createIcon("IconMic", () => (
  <>
    <path d="M12 19v3" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <rect x="9" y="2" width="6" height="13" rx="3" />
  </>
));

export const IconArrowUp = createIcon("IconArrowUp", () => (
  <>
    <path d="m5 12 7-7 7 7" />
    <path d="M12 19V5" />
  </>
));

export const IconSquare = createIcon("IconSquare", () => (
  <rect width="18" height="18" x="3" y="3" rx="2" />
));

export const IconX = createIcon("IconX", () => (
  <>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </>
));

export const IconMenu = createIcon("IconMenu", () => (
  <>
    <path d="M4 12h16" />
    <path d="M4 18h16" />
    <path d="M4 6h16" />
  </>
));

export const IconSun = createIcon("IconSun", () => (
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2" />
    <path d="M12 20v2" />
    <path d="m4.93 4.93 1.41 1.41" />
    <path d="m17.66 17.66 1.41 1.41" />
    <path d="M2 12h2" />
    <path d="M20 12h2" />
    <path d="m6.34 17.66-1.41 1.41" />
    <path d="m19.07 4.93-1.41 1.41" />
  </>
));

export const IconMoon = createIcon("IconMoon", () => (
  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
));

export const IconMonitor = createIcon("IconMonitor", () => (
  <>
    <rect width="20" height="14" x="2" y="3" rx="2" />
    <line x1="8" x2="16" y1="21" y2="21" />
    <line x1="12" x2="12" y1="17" y2="21" />
  </>
));

export const IconCheck = createIcon("IconCheck", () => <path d="M20 6 9 17l-5-5" />);

export const IconChevronDown = createIcon("IconChevronDown", () => <path d="m6 9 6 6 6-6" />);

export const IconChevronRight = createIcon("IconChevronRight", () => <path d="m9 18 6-6-6-6" />);

export const IconCopy = createIcon("IconCopy", () => (
  <>
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </>
));

export const IconRefresh = createIcon("IconRefresh", () => (
  <>
    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
    <path d="M8 16H3v5" />
  </>
));

export const IconMessage = createIcon("IconMessage", () => (
  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
));

export const IconMaximize = createIcon("IconMaximize", () => (
  <>
    <polyline points="15 3 21 3 21 9" />
    <polyline points="9 21 3 21 3 15" />
    <line x1="21" x2="14" y1="3" y2="10" />
    <line x1="3" x2="10" y1="21" y2="14" />
  </>
));

export const IconPlus = createIcon("IconPlus", () => (
  <>
    <path d="M5 12h14" />
    <path d="M12 5v14" />
  </>
));

export const IconSearch = createIcon("IconSearch", () => (
  <>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </>
));

export const IconAlert = createIcon("IconAlert", () => (
  <>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </>
));

export const IconWrench = createIcon("IconWrench", () => (
  <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
));

export const IconGrip = createIcon("IconGrip", () => (
  <>
    <circle cx="9" cy="12" r="1" />
    <circle cx="9" cy="5" r="1" />
    <circle cx="9" cy="19" r="1" />
    <circle cx="15" cy="12" r="1" />
    <circle cx="15" cy="5" r="1" />
    <circle cx="15" cy="19" r="1" />
  </>
));
