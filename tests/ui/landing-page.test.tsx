/// <reference types="vite/client" />
import { MemoryRouter, Route } from "@solidjs/router";
import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import type { Component } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// Vite loads the site routes. Their TypeScript imports use the site's Bundler config.
const [App] = Object.values(import.meta.glob<Component>("../../site/src/app.tsx", { eager: true, import: "App" }));
const [Home] = Object.values(import.meta.glob<Component>("../../site/src/routes/home.tsx", { eager: true, import: "Home" }));
if (!App || !Home) throw new Error("Missing landing page routes");

const LANDING_INSTALL_COMMAND = "npm install @pelen/kit";
const LANDING_INSTALL_COMMAND_PATTERN = /npm\s+install\s+@pelen\/kit/;

function renderLanding() {
  return render(() => (
    <MemoryRouter>
      <Route path="*" component={Home} />
    </MemoryRouter>
  ));
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const original = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return () => {
    Object.defineProperty(navigator, "clipboard", {
      value: original,
      configurable: true,
    });
  };
}

function liveFeedbackText(): string {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"], [aria-live]'),
  )
    .map((node) => node.getAttribute("aria-label") ?? node.textContent ?? "")
    .join(" ")
    .trim();
}

/** What a screen reader would announce for one control: its live regions plus its own label. */
function feedbackFor(button: HTMLElement): string {
  const label = `${button.getAttribute("aria-label") ?? ""} ${button.textContent ?? ""}`;
  return `${liveFeedbackText()} ${label}`.trim();
}

/**
 * The hero's one-click install control is the clickable that displays the npm command itself.
 * The docs InstallTabs copy control elsewhere on the page has a different label, so the
 * lookup keys off the visible command text rather than a generic /install/ name match.
 */
function installCopyButton(): HTMLElement {
  const control = screen
    .getAllByRole("button")
    .find((button) => LANDING_INSTALL_COMMAND_PATTERN.test(button.textContent ?? ""));
  if (!control) {
    throw new Error(
      `landing hero must render a copy control showing "${LANDING_INSTALL_COMMAND}"`,
    );
  }
  return control;
}

/** The panel a selected preview tab points at, via its own `aria-controls` relationship. */
function panelFor(tab: HTMLElement): HTMLElement {
  const panelId = tab.getAttribute("aria-controls");
  if (!panelId) throw new Error("the selected preview tab must point at its panel with aria-controls");
  const panel = document.getElementById(panelId);
  if (!panel) throw new Error(`missing preview tabpanel #${panelId}`);
  return panel;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("standalone landing page at /", () => {
  it("copies the npm install command in one click and announces success accessibly", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const restoreClipboard = stubClipboard(writeText);

    try {
      renderLanding();
      const button = installCopyButton();
      fireEvent.click(button);

      await waitFor(() => expect(writeText).toHaveBeenCalledWith(LANDING_INSTALL_COMMAND));
      await waitFor(() => expect(feedbackFor(button)).toMatch(/copied/i));
    } finally {
      restoreClipboard();
    }
  });

  it("announces an accessible failure and does not claim success when the clipboard rejects", async () => {
    const writeText = vi
      .fn()
      .mockRejectedValue(new DOMException("Clipboard access denied", "NotAllowedError"));
    const restoreClipboard = stubClipboard(writeText);

    try {
      renderLanding();
      const button = installCopyButton();
      fireEvent.click(button);

      await waitFor(() => expect(writeText).toHaveBeenCalledWith(LANDING_INSTALL_COMMAND));
      await waitFor(() =>
        expect(
          feedbackFor(button),
          "a blocked clipboard write must surface accessible failure feedback",
        ).toMatch(/couldn'?t|can'?t|failed|blocked|unable|error/i),
      );
      expect(feedbackFor(button)).not.toMatch(/copied/i);
      expect(screen.queryByRole("button", { name: /copied/i })).toBeNull();
    } finally {
      restoreClipboard();
    }
  });

  it("exposes a mobile nav disclosure button that toggles its expanded state", () => {
    const { container } = renderLanding();

    // A disclosure (not a popup menu) whose accessible name identifies navigation.
    const toggles = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]:not([aria-haspopup])"),
    ).filter((button) => /menu|nav/i.test(button.getAttribute("aria-label") ?? button.textContent ?? ""));

    expect(
      toggles,
      "landing header must render a mobile nav disclosure button with aria-expanded and a nav/menu label",
    ).toHaveLength(1);
    const toggle = toggles[0]!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    const controls = toggle.getAttribute("aria-controls");
    if (controls) {
      expect(container.querySelector(`#${CSS.escape(controls)}`)).not.toBeNull();
    }

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("renders a single h1 with a Get started link to /getting-started", () => {
    const { container } = renderLanding();

    expect(container.querySelectorAll("h1")).toHaveLength(1);

    const getStarted = screen.getByRole("link", { name: /get started/i });
    expect(getStarted).toHaveAttribute("href", "/getting-started");
  });

  it("states the open-source TypeScript proposition in the hero heading", () => {
    renderLanding();

    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    const heading = headings[0]!.textContent ?? "";

    expect(heading, "the hero h1 must name TypeScript").toMatch(/typescript/i);
    expect(heading, "the hero h1 must say the kit is open source").toMatch(/open[\s-]?source/i);
  });

  it("opens on the interactive streaming chat preview and switches to AI settings and the AI router example", async () => {
    const user = userEvent.setup();
    renderLanding();

    const chat = screen.getByRole("tab", { name: /streaming chat/i });
    const settings = screen.getByRole("tab", { name: /ai settings/i });
    const router = screen.getByRole("tab", { name: /ai router/i });

    expect(chat).toHaveAttribute("aria-selected", "true");
    expect(settings).toHaveAttribute("aria-selected", "false");
    expect(
      within(panelFor(chat)).getByRole("textbox", { name: /message/i }),
      "the default preview must be the interactive chat composer, not a static mockup",
    ).toBeInTheDocument();

    await user.click(settings);
    expect(settings).toHaveAttribute("aria-selected", "true");
    expect(chat).toHaveAttribute("aria-selected", "false");
    expect(within(panelFor(settings)).getByText(/choose a model/i)).toBeInTheDocument();

    await user.click(router);
    expect(router).toHaveAttribute("aria-selected", "true");
    expect(settings).toHaveAttribute("aria-selected", "false");
    expect(
      panelFor(router).textContent ?? "",
      "the AI router preview must show a real @pelen/kit/ai example",
    ).toMatch(/@pelen\/kit\/ai/);
  });

  it("serves the landing at / without the docs App Shell chrome", () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const { container } = render(() => <App />);

    expect(container.querySelector("h1")).not.toBeNull();
    // AppShell always renders the docs sidebar as its own <aside> region.
    expect(
      container.querySelector("aside"),
      "the docs sidebar (AppShell aside) must not wrap the standalone landing",
    ).toBeNull();
  });
});
