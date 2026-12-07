import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button, Toaster, toast } from "../../src/ui/index.js";
import {
  ThemeStrip,
  scopeNextToastTheme,
  usePreviewTheme,
} from "../../site/src/docs/theme-strip.js";

const toastIds: number[] = [];

function trackToast(opts: Parameters<typeof toast>[0]): number {
  const id = toast(opts);
  toastIds.push(id);
  return id;
}

afterEach(async () => {
  while (toastIds.length > 0) {
    const id = toastIds.pop();
    if (id !== undefined) toast.dismiss(id);
  }
  await waitFor(() => {
    expect(document.querySelectorAll('[role="region"] li[role="status"]')).toHaveLength(0);
  });
});

describe("ThemeStrip toast theme scoping", () => {
  it("scopes concurrent toasts from Tokyo Night, Rosé Pine, and Light tiles without theming the outer region or unrelated toasts", async () => {
    function SavePreview() {
      const theme = usePreviewTheme();
      const label = theme ? `Save ${theme}` : "Save global";
      return (
        <Button
          onClick={() => {
            scopeNextToastTheme(theme);
            trackToast({ title: `Saved (${theme ?? "global"})`, variant: "success" });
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

    fireEvent.click(screen.getByRole("button", { name: "Save tokyo-night" }));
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

    const tokyo = findToastItem("Saved (tokyo-night)");
    const rose = findToastItem("Saved (rose-pine)");
    const light = findToastItem("Saved (light)");
    const globalItem = findToastItem("Saved (global)");

    expect(tokyo).toHaveAttribute("data-theme", "tokyo-night");
    expect(tokyo).toHaveClass("dark");
    expect(tokyo.style.colorScheme).toBe("dark");

    expect(rose).toHaveAttribute("data-theme", "rose-pine");
    expect(rose).toHaveClass("dark");
    expect(rose.style.colorScheme).toBe("dark");

    expect(light).toHaveAttribute("data-theme", "light");
    expect(light).not.toHaveClass("dark");
    expect(light.style.colorScheme).toBe("light");

    expect(globalItem).not.toHaveAttribute("data-theme");
  });

  it("disconnects its MutationObserver on cleanup or microtask expiry without leaking onto later toasts", async () => {
    const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect");
    render(() => <Toaster />);

    const cancel = scopeNextToastTheme("rose-pine");
    cancel();

    expect(disconnectSpy).toHaveBeenCalled();
    disconnectSpy.mockClear();

    // Expire without triggering any toast.
    scopeNextToastTheme("tokyo-night");
    await Promise.resolve();
    await Promise.resolve();

    expect(disconnectSpy).toHaveBeenCalled();

    // A later unrelated global toast must NOT inherit the expired scope.
    trackToast({ title: "Later global toast" });
    const later = (await screen.findByText("Later global toast")).closest('li[role="status"]');
    expect(later).not.toHaveAttribute("data-theme");

    disconnectSpy.mockRestore();
  });

  it("preserves already-rendered toast themes when another tile triggers a toast later, and cleans up on unmount", async () => {
    const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect");

    function ScopedPreview() {
      const theme = usePreviewTheme();
      return (
        <Button
          onClick={() => {
            scopeNextToastTheme(theme);
            trackToast({ title: `Toast ${theme ?? "global"}` });
          }}
        >
          Trigger {theme ?? "global"}
        </Button>
      );
    }

    const { unmount } = render(() => (
      <>
        <ThemeStrip preview={ScopedPreview} />
        <Toaster />
      </>
    ));

    fireEvent.click(screen.getByRole("button", { name: "Trigger tokyo-night" }));
    const tokyo = (await screen.findByText("Toast tokyo-night")).closest('li[role="status"]') as HTMLElement;
    await waitFor(() => expect(tokyo).toHaveAttribute("data-theme", "tokyo-night"));

    fireEvent.click(screen.getByRole("button", { name: "Trigger light" }));
    const light = (await screen.findByText("Toast light")).closest('li[role="status"]') as HTMLElement;
    await waitFor(() => expect(light).toHaveAttribute("data-theme", "light"));

    // Earlier toast remains in Tokyo Night while the new toast uses Light.
    expect(tokyo).toHaveAttribute("data-theme", "tokyo-night");
    expect(tokyo).toHaveClass("dark");
    expect(tokyo.style.colorScheme).toBe("dark");
    expect(light).not.toHaveClass("dark");
    expect(light.style.colorScheme).toBe("light");

    disconnectSpy.mockClear();
    unmount();
    expect(disconnectSpy).toHaveBeenCalled();
    disconnectSpy.mockRestore();
  });
});
