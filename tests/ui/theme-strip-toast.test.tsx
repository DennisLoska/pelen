/// <reference types="vite/client" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { onCleanup } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THEMES } from "../../src/themes/index.js";
import { Button, Toaster, toast } from "../../src/ui/index.js";
import {
  ThemeStrip,
  scopeNextToastTheme,
  usePreviewTheme,
} from "../../site/src/docs/theme-strip.js";
import { previews } from "../../site/src/registry/previews/index.js";

const toastIds: number[] = [];

function trackToast(opts: Parameters<typeof toast>[0]): number {
  const id = toast(opts);
  toastIds.push(id);
  return id;
}

interface TrackedObserver {
  instance: MutationObserver;
  disconnect: ReturnType<typeof vi.fn>;
}

function spyMutationObservers(): {
  observers: TrackedObserver[];
  restore: () => void;
} {
  const OriginalMutationObserver = globalThis.MutationObserver;
  const observers: TrackedObserver[] = [];

  class TrackingMutationObserver extends OriginalMutationObserver {
    constructor(callback: MutationCallback) {
      super(callback);
      const originalDisconnect = this.disconnect.bind(this);
      const disconnect = vi.fn(() => {
        originalDisconnect();
      });
      this.disconnect = disconnect;
      observers.push({ instance: this, disconnect });
    }
  }

  vi.stubGlobal("MutationObserver", TrackingMutationObserver);

  return {
    observers,
    restore: () => {
      vi.stubGlobal("MutationObserver", OriginalMutationObserver);
    },
  };
}

function useTrackedPreviewToast(): (opts: Parameters<typeof toast>[0]) => number {
  const theme = usePreviewTheme();
  const pendingCleanups = new Map<number, () => void>();
  onCleanup(() => {
    for (const cancel of Array.from(pendingCleanups.values())) cancel();
    pendingCleanups.clear();
  });
  return (opts) => {
    const id = trackToast(opts);
    if (theme) {
      let settled = false;
      const cancel = scopeNextToastTheme(id, theme, () => {
        settled = true;
        pendingCleanups.delete(id);
      });
      if (!settled) pendingCleanups.set(id, cancel);
    }
    return id;
  };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  while (toastIds.length > 0) {
    const id = toastIds.pop();
    if (id !== undefined) toast.dismiss(id);
  }
  await waitFor(() => {
    expect(document.querySelectorAll('[role="region"] li[role="status"]')).toHaveLength(0);
  });
});

describe("ThemeStrip toast theme scoping", () => {
  it("scopes concurrent toasts from Matte Black, Rosé Pine, and Light tiles without theming the outer region or unrelated toasts", async () => {
    function SavePreview() {
      const theme = usePreviewTheme();
      const showToast = useTrackedPreviewToast();
      const label = theme ? `Save ${theme}` : "Save global";
      return (
        <Button
          onClick={() => {
            showToast({ title: `Saved (${theme ?? "global"})`, variant: "success" });
          }}
        >
          {label}
        </Button>
      );
    }

    render(() => (
      <>
        <SavePreview />
        <ThemeStrip preview={SavePreview} />
        <Toaster />
      </>
    ));

    // Featured tiles render in Matte Black, Rosé Pine, Light order.
    expect(
      screen.getAllByRole("button", { name: /^Save / })
        .map((button) => button.textContent)
        .filter((label) => label !== "Save global"),
    ).toEqual(["Save matte-black", "Save rose-pine", "Save light"]);

    fireEvent.click(screen.getByRole("button", { name: "Save matte-black" }));
    fireEvent.click(screen.getByRole("button", { name: "Save rose-pine" }));
    fireEvent.click(screen.getByRole("button", { name: "Save light" }));
    fireEvent.click(screen.getByRole("button", { name: "Save global" }));

    const region = await screen.findByRole("region");
    await waitFor(() => {
      expect(region.querySelectorAll('li[role="status"]')).toHaveLength(4);
    });

    // Outer region and list must stay un-themed so concurrent toasts keep distinct themes.
    expect(region).not.toHaveAttribute("data-theme");
    expect(region.querySelector("ol")).not.toHaveAttribute("data-theme");

    const findToastItem = (text: string): HTMLElement => {
      const item = screen.getByText(text).closest('li[role="status"]');
      expect(item).toBeInstanceOf(HTMLElement);
      return item as HTMLElement;
    };

    const matteBlack = findToastItem("Saved (matte-black)");
    const rose = findToastItem("Saved (rose-pine)");
    const light = findToastItem("Saved (light)");
    const globalItem = findToastItem("Saved (global)");

    expect(matteBlack).toHaveAttribute("data-theme", "matte-black");
    expect(matteBlack).toHaveClass("dark");
    expect(matteBlack.style.colorScheme).toBe("dark");

    expect(rose).toHaveAttribute("data-theme", "rose-pine");
    expect(rose).toHaveClass("dark");
    expect(rose.style.colorScheme).toBe("dark");

    expect(light).toHaveAttribute("data-theme", "light");
    expect(light).not.toHaveClass("dark");
    expect(light.style.colorScheme).toBe("light");

    expect(globalItem).not.toHaveAttribute("data-theme");
  });

  it("preserves the originating tile theme for toasts queued behind Toaster's limit={5} until earlier toasts are dismissed", async () => {
    function SavePreview() {
      const theme = usePreviewTheme();
      const showToast = useTrackedPreviewToast();
      return (
        <Button
          onClick={() => {
            showToast({ title: `Queued (${theme ?? "global"})`, variant: "info" });
          }}
        >
          Queue {theme ?? "global"}
        </Button>
      );
    }

    render(() => (
      <>
        <ThemeStrip preview={SavePreview} />
        <Toaster />
      </>
    ));

    // Saturate Toaster's default limit={5} with visible global toasts.
    const visibleIds: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      visibleIds.push(trackToast({ title: `Visible ${i}` }));
    }

    const region = await screen.findByRole("region");
    await waitFor(() => {
      expect(region.querySelectorAll('li[role="status"]')).toHaveLength(5);
    });

    // Trigger 6th and 7th toasts from Light and Rosé Pine tiles while queue is full.
    fireEvent.click(screen.getByRole("button", { name: "Queue light" }));
    fireEvent.click(screen.getByRole("button", { name: "Queue rose-pine" }));

    // Let microtasks and a macrotask drain so any short-lived expiry would have triggered.
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText("Queued (light)")).not.toBeInTheDocument();
    expect(screen.queryByText("Queued (rose-pine)")).not.toBeInTheDocument();

    // Dismiss the first visible toast so the 6th (Light) toast renders.
    toast.dismiss(visibleIds[0]!);
    const lightItem = (await screen.findByText("Queued (light)")).closest(
      'li[role="status"]',
    ) as HTMLElement;
    await waitFor(() => {
      expect(lightItem).toHaveAttribute("data-theme", "light");
    });
    expect(lightItem).not.toHaveClass("dark");
    expect(lightItem.style.colorScheme).toBe("light");
    expect(lightItem).toHaveAttribute("data-toast-id");

    // Dismiss the second visible toast so the 7th (Rosé Pine) toast renders.
    toast.dismiss(visibleIds[1]!);
    const roseItem = (await screen.findByText("Queued (rose-pine)")).closest(
      'li[role="status"]',
    ) as HTMLElement;
    await waitFor(() => {
      expect(roseItem).toHaveAttribute("data-theme", "rose-pine");
    });
    expect(roseItem).toHaveClass("dark");
    expect(roseItem.style.colorScheme).toBe("dark");

    // Remaining global toasts stay unthemed.
    const visible3 = screen.getByText("Visible 3").closest('li[role="status"]') as HTMLElement;
    expect(visible3).not.toHaveAttribute("data-theme");
  });

  it("disconnects its pending toast MutationObserver on manual cancel without leaking onto later renders", async () => {
    const { observers, restore } = spyMutationObservers();
    try {
      render(() => <Toaster />);

      // Fill the 5 visible toast slots so the next toast stays queued.
      const visibleIds: number[] = [];
      for (let i = 1; i <= 5; i += 1) {
        visibleIds.push(trackToast({ title: `Slot ${i}` }));
      }
      const region = await screen.findByRole("region");
      await waitFor(() => {
        expect(region.querySelectorAll('li[role="status"]')).toHaveLength(5);
      });

      const observersBefore = observers.length;
      const queuedId = trackToast({ title: "Cancelled queued toast" });
      const cancel = scopeNextToastTheme(queuedId, "rose-pine");

      expect(observers).toHaveLength(observersBefore + 1);
      const toastObserver = observers[observersBefore]!;
      expect(toastObserver.disconnect).not.toHaveBeenCalled();

      cancel();
      expect(toastObserver.disconnect).toHaveBeenCalledTimes(1);

      // Once a slot frees up and the toast renders, it must NOT inherit the cancelled scope.
      toast.dismiss(visibleIds[0]!);
      const rendered = (await screen.findByText("Cancelled queued toast")).closest(
        'li[role="status"]',
      ) as HTMLElement;
      await Promise.resolve();
      expect(rendered).not.toHaveAttribute("data-theme");
    } finally {
      restore();
    }
  });

  it("preserves already-rendered toast themes when another tile triggers a toast later, and disconnects the pending toast MutationObserver specifically on unmount", async () => {
    const { observers, restore } = spyMutationObservers();
    try {
      function ScopedPreview() {
        const theme = usePreviewTheme();
        const showToast = useTrackedPreviewToast();
        return (
          <Button
            onClick={() => {
              showToast({ title: `Toast ${theme ?? "global"}` });
            }}
          >
            Trigger {theme ?? "global"}
          </Button>
        );
      }

      render(() => <Toaster />);
      const { unmount: unmountStrip } = render(() => <ThemeStrip preview={ScopedPreview} />);

      fireEvent.click(screen.getByRole("button", { name: "Trigger matte-black" }));
      const matteBlack = (await screen.findByText("Toast matte-black")).closest(
        'li[role="status"]',
      ) as HTMLElement;
      await waitFor(() => expect(matteBlack).toHaveAttribute("data-theme", "matte-black"));

      fireEvent.click(screen.getByRole("button", { name: "Trigger light" }));
      const light = (await screen.findByText("Toast light")).closest(
        'li[role="status"]',
      ) as HTMLElement;
      await waitFor(() => expect(light).toHaveAttribute("data-theme", "light"));

      // Earlier toast remains in Matte Black while the new toast uses Light.
      expect(matteBlack).toHaveAttribute("data-theme", "matte-black");
      expect(matteBlack).toHaveClass("dark");
      expect(matteBlack.style.colorScheme).toBe("dark");
      expect(light).not.toHaveClass("dark");
      expect(light.style.colorScheme).toBe("light");

      // Fill the remaining 3 visible slots so the next ThemeStrip toast is queued behind limit={5}.
      const fillerIds: number[] = [];
      for (let i = 1; i <= 3; i += 1) {
        fillerIds.push(trackToast({ title: `Filler ${i}` }));
      }
      const region = await screen.findByRole("region");
      await waitFor(() => {
        expect(region.querySelectorAll('li[role="status"]')).toHaveLength(5);
      });

      // ThemeStrip's portal observers are already created; snapshot observer count now.
      const observersBeforeQueue = observers.length;

      // Trigger a 6th toast from Rosé Pine tile so the pending toast observer is created and active.
      fireEvent.click(screen.getByRole("button", { name: "Trigger rose-pine" }));
      expect(observers).toHaveLength(observersBeforeQueue + 1);
      const pendingToastObserver = observers[observersBeforeQueue]!;
      expect(pendingToastObserver.disconnect).not.toHaveBeenCalled();

      // Unmount ThemeStrip before the queued 6th toast renders; the pending toast observer itself must disconnect.
      unmountStrip();
      expect(pendingToastObserver.disconnect).toHaveBeenCalledTimes(1);

      // Releasing a slot lets the queued toast render, and it must not be stamped after cleanup.
      toast.dismiss(fillerIds[0]!);
      const renderedAfterUnmount = (await screen.findByText("Toast rose-pine")).closest(
        'li[role="status"]',
      ) as HTMLElement;
      await Promise.resolve();
      expect(renderedAfterUnmount).not.toHaveAttribute("data-theme");
    } finally {
      restore();
    }
  });

  it("disconnects its pending toast MutationObserver when a reactive owner calling scopeNextToastTheme directly unmounts", async () => {
    const { observers, restore } = spyMutationObservers();
    try {
      render(() => <Toaster />);
      const visibleIds: number[] = [];
      for (let i = 1; i <= 5; i += 1) {
        visibleIds.push(trackToast({ title: `Owner slot ${i}` }));
      }
      const region = await screen.findByRole("region");
      await waitFor(() => {
        expect(region.querySelectorAll('li[role="status"]')).toHaveLength(5);
      });

      const observersBefore = observers.length;
      const queuedId = trackToast({ title: "Owner-scoped queued toast" });

      function OwnerComponent() {
        scopeNextToastTheme(queuedId, "tokyo-night");
        return <div />;
      }

      const { unmount } = render(() => <OwnerComponent />);
      expect(observers).toHaveLength(observersBefore + 1);
      const toastObserver = observers[observersBefore]!;
      expect(toastObserver.disconnect).not.toHaveBeenCalled();

      unmount();
      expect(toastObserver.disconnect).toHaveBeenCalledTimes(1);

      toast.dismiss(visibleIds[0]!);
      const rendered = (await screen.findByText("Owner-scoped queued toast")).closest(
        'li[role="status"]',
      ) as HTMLElement;
      await Promise.resolve();
      expect(rendered).not.toHaveAttribute("data-theme");
    } finally {
      restore();
    }
  });

  it("scopes the IconButton preview clipboard toast to the originating ThemeStrip tile theme", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    try {
      const IconButtonPreview = previews["icon-button"]!;
      render(() => (
        <>
          <ThemeStrip preview={IconButtonPreview} />
          <Toaster />
        </>
      ));

      const buttons = screen.getAllByRole("button", { name: "Copy to clipboard" });
      expect(buttons).toHaveLength(3);

      // Click the Light tile's IconButton (3rd tile: matte-black, rose-pine, light)
      fireEvent.click(buttons[2]!);
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("pelen"));

      const toastItem = (await screen.findByText("Copied to clipboard")).closest(
        'li[role="status"]',
      ) as HTMLElement;
      const toastIdAttr = toastItem.getAttribute("data-toast-id");
      if (toastIdAttr) toastIds.push(Number(toastIdAttr));

      await waitFor(() => {
        expect(toastItem).toHaveAttribute("data-theme", "light");
      });
      expect(toastItem).not.toHaveClass("dark");
      expect(toastItem.style.colorScheme).toBe("light");
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        value: originalClipboard,
        configurable: true,
      });
    }
  });
});

describe("ThemeStrip expandable theme toggle", () => {
  function SimplePreview() {
    const theme = usePreviewTheme();
    return <span>Preview {theme}</span>;
  }

  function getTileIds(container: HTMLElement): (string | null)[] {
    return Array.from(container.querySelectorAll<HTMLElement>("[data-pelen-theme-tile]")).map(
      (el) => el.getAttribute("data-pelen-theme-tile"),
    );
  }

  it("renders only the 3 featured themes (matte-black, rose-pine, light) by default", () => {
    const { container } = render(() => <ThemeStrip preview={SimplePreview} />);

    expect(getTileIds(container)).toEqual(["matte-black", "rose-pine", "light"]);
  });

  it("expands to all themes with scoped light/dark classes and colorScheme, then collapses back to featured themes", () => {
    const { container } = render(() => <ThemeStrip preview={SimplePreview} />);

    const expandButton = screen.getByRole("button", { name: /all themes/i });
    fireEvent.click(expandButton);

    const expandedTiles = Array.from(
      container.querySelectorAll<HTMLElement>("[data-pelen-theme-tile]"),
    );
    expect(expandedTiles).toHaveLength(THEMES.length);
    expect(getTileIds(container)).toEqual(THEMES.map((theme) => theme.id));

    const catppuccinLatte = container.querySelector<HTMLElement>(
      '[data-pelen-theme-tile="catppuccin-latte"]',
    );
    expect(catppuccinLatte).toBeInstanceOf(HTMLElement);
    expect(catppuccinLatte).toHaveAttribute("data-theme", "catppuccin-latte");
    expect(catppuccinLatte).not.toHaveClass("dark");
    expect(catppuccinLatte!.style.colorScheme).toBe("light");

    const nord = container.querySelector<HTMLElement>('[data-pelen-theme-tile="nord"]');
    expect(nord).toBeInstanceOf(HTMLElement);
    expect(nord).toHaveAttribute("data-theme", "nord");
    expect(nord).toHaveClass("dark");
    expect(nord!.style.colorScheme).toBe("dark");

    const collapseButton = screen.getByRole("button", { name: /featured themes/i });
    fireEvent.click(collapseButton);

    expect(getTileIds(container)).toEqual(["matte-black", "rose-pine", "light"]);
  });
});
