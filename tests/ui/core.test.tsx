import { createRoot } from "solid-js";
import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import {
  cn,
  createTheme,
  IconAlert,
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconGrip,
  IconMaximize,
  IconMenu,
  IconMessage,
  IconMic,
  IconMonitor,
  IconMoon,
  IconPaperclip,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSquare,
  IconSun,
  IconWrench,
  IconX,
} from "../../src/ui/index.js";
import { DEFAULT_THEME_STORAGE_KEY, getTheme, setTheme } from "../../src/themes/index.js";

describe("cn", () => {
  it("merges conditional class values and conflicting Tailwind utilities", () => {
    const showX: boolean = false;
    expect(cn("px-2", showX && "x", "px-4", ["bg-card", { "text-primary": true }])).toBe(
      "px-4 bg-card text-primary",
    );
    expect(cn("bg-primary", "bg-card")).toBe("bg-card");
  });
});

describe("icons", () => {
  const icons = [
    IconPaperclip,
    IconMic,
    IconArrowUp,
    IconSquare,
    IconX,
    IconMenu,
    IconSun,
    IconMoon,
    IconMonitor,
    IconCheck,
    IconChevronDown,
    IconChevronRight,
    IconCopy,
    IconRefresh,
    IconMessage,
    IconMaximize,
    IconPlus,
    IconSearch,
    IconAlert,
    IconWrench,
    IconGrip,
  ];

  it.each(icons)("renders %s with the shared SVG contract", (Icon) => {
    const { container } = render(() => <Icon size={20} />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("viewBox", "0 0 24 24");
    expect(svg).toHaveAttribute("stroke", "currentColor");
    expect(svg).toHaveAttribute("width", "20");
    expect(svg).toHaveAttribute("height", "20");
  });
});

describe("createTheme", () => {
  it("tracks preferences, cross-tab changes, and unsubscribes on disposal", () => {
    let preference: (() => string) | undefined;
    let resolved: (() => string) | undefined;
    let dispose: (() => void) | undefined;

    createRoot((disposeRoot) => {
      dispose = disposeRoot;
      const theme = createTheme();
      preference = theme.preference;
      resolved = theme.resolved;

      expect(theme.resolved()).toBe(getTheme().resolved);
      theme.setPreference("rose-pine");
      expect(theme.preference()).toBe("rose-pine");
      expect(document.documentElement.dataset.theme).toBe("rose-pine");
    });

    const beforeStorageEvent = resolved?.();
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: DEFAULT_THEME_STORAGE_KEY,
        newValue: "tokyo-night",
      }),
    );
    expect(resolved?.()).not.toBe(beforeStorageEvent);
    expect(preference?.()).toBe("tokyo-night");

    const beforeDispose = resolved?.();
    dispose?.();
    expect(() => setTheme("light")).not.toThrow();
    expect(resolved?.()).toBe(beforeDispose);
    expect(preference?.()).toBe("tokyo-night");
  });

  it("disposes cleanly and idempotently when created outside a reactive owner", () => {
    setTheme("tokyo-night");
    const theme = createTheme();
    expect(theme.preference()).toBe("tokyo-night");

    setTheme("rose-pine");
    expect(theme.preference()).toBe("rose-pine");
    expect(theme.resolved()).toBe("rose-pine");

    theme.dispose();
    expect(() => theme.dispose()).not.toThrow();

    setTheme("light");
    expect(theme.preference()).toBe("rose-pine");
    expect(theme.resolved()).toBe("rose-pine");
  });
});
