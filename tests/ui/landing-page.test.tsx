/// <reference types="vite/client" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MemoryRouter, Route } from "@solidjs/router";
import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import type { Component } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractRouterExample } from "../../site/src/lib/router-example.js";
import { DemoChatPanel } from "../../site/src/registry/previews/index.js";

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

const landingCss = readFileSync(resolve(import.meta.dirname, "../../site/src/routes/landing.css"), "utf8");

/** Elements a keyboard user can move focus to. */
const FOCUSABLE = "a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex='-1'])";

/**
 * Every landing stylesheet rule that styles keyboard focus, split into individual selectors.
 * At-rule preludes (such as media queries) are dropped, so only real element selectors survive.
 */
function focusRules(css: string): { selector: string; declarations: string }[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => !selector!.trimStart().startsWith("@"))
    .flatMap(([, selector, declarations]) =>
      selector!
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => ({ selector: part, declarations: declarations! })),
    )
    .filter((rule) => rule.selector.includes(":focus-visible"));
}

/** True only when a focus rule paints its own ring; `outline: none` and `box-shadow: 0` do not. */
function paintsFocusRing(property: "outline" | "box-shadow", value: string): boolean {
  if (/^(?:none|revert|unset|initial|inherit)\b/i.test(value)) return false;
  if (property === "outline") return !/^0(?:px|em|rem)?(?:\s|$)/i.test(value);
  // A shadow can have zero offsets but still draw a ring with its spread radius.
  return !/^(?:0(?:px|em|rem)?\s*){1,4}$/i.test(value);
}

/** The value a declaration block sets for one property, or null when it does not set it. */
function declarationValue(declarations: string, property: string): string | null {
  const match = declarations.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i"));
  return match?.[1]?.trim() ?? null;
}

/**
 * Focus styles can never be triggered in jsdom, so each `:focus-visible` selector is rewritten to
 * the same selector with a never-matching id in its place. Whatever that selector matches is
 * exactly the set of elements the landing stylesheet would give a focus outline to.
 */
function focusProbe(selector: string): string {
  return selector.replaceAll(":focus-visible", ":not(#pelen-focus-visible-probe)");
}

/**
 * Whether the landing stylesheet leaves a visible focus ring on an element. Rules are read in
 * source order, and the last matching rule that sets `outline` (or `box-shadow`) wins for that
 * property, so a scoped reset inside the preview counts as leaving the component's ring alone.
 */
function paintsFocus(element: Element, rules: { selector: string; declarations: string }[]): boolean {
  const ring: Record<"outline" | "box-shadow", boolean> = { outline: false, "box-shadow": false };
  for (const rule of rules) {
    if (!element.matches(focusProbe(rule.selector))) continue;
    for (const property of ["outline", "box-shadow"] as const) {
      const value = declarationValue(rule.declarations, property);
      if (value !== null) ring[property] = paintsFocusRing(property, value);
    }
  }
  return ring.outline || ring["box-shadow"];
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("standalone landing page at /", () => {
  it("extracts the same AI router Quickstart from LF and CRLF checkouts", () => {
    const guide = readFileSync(resolve("site/content/ai.md"), "utf8").replace(/\r\n/g, "\n");
    const example = extractRouterExample(guide);
    expect(example).toContain("@pelen/kit/ai");
    expect(extractRouterExample(guide.replace(/\n/g, "\r\n"))).toBe(example);
  });

  it("recognizes a focus ring with zero offsets and a nonzero spread", () => {
    const button = document.createElement("button");
    const check = (shadow: string) => paintsFocus(button, focusRules(`button:focus-visible { box-shadow: ${shadow}; }`));
    expect(check("0 0 0 2px var(--ring)")).toBe(true);
    expect(check("0 0 0 0")).toBe(false);
  });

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
    expect(await within(panelFor(settings)).findByText("Active chat route")).toBeInTheDocument();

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

  it("leaves component-owned focus intact and keeps visible focus on its own controls", () => {
    const { container } = renderLanding();
    const rules = focusRules(landingCss);
    expect(rules.length, "the landing must style :focus-visible itself").toBeGreaterThan(0);

    // The real ChatPanel owns focus: its composer suppresses the native outline and draws its own
    // ring. A broad `.landing :focus-visible` outline or box-shadow rule would paint over that ring.
    const chatPanel = panelFor(screen.getByRole("tab", { name: /streaming chat/i }));
    const previewControls = Array.from(chatPanel.querySelectorAll<HTMLElement>(FOCUSABLE));
    expect(previewControls.length, "the streaming chat preview must render focusable controls").toBeGreaterThan(0);
    const painted = previewControls.filter((element) => paintsFocus(element, rules));
    expect(
      painted.map((element) => element.getAttribute("aria-label") ?? element.tagName),
      "landing focus styles must not reach inside the component-owned chat preview",
    ).toEqual([]);

    // Landing-owned controls keep a visible keyboard focus outline.
    const copyButton = installCopyButton();
    const navToggle = Array.from(container.querySelectorAll<HTMLElement>("button[aria-expanded]")).find(
      (button) => /menu|nav/i.test(button.getAttribute("aria-label") ?? button.textContent ?? ""),
    );
    expect(navToggle, "the landing header must keep its mobile nav disclosure button").not.toBeNull();
    for (const control of [copyButton, navToggle!]) {
      expect(
        paintsFocus(control, rules),
        `landing control ${control.getAttribute("aria-label") ?? control.textContent?.trim()} must keep a visible focus outline`,
      ).toBe(true);
    }
  });

  it("streams the same real scripted chat as the docs preview for the same question", { timeout: 15_000 }, async () => {
    const user = userEvent.setup();
    const question = "How do themes work?";

    const ask = async (textbox: HTMLElement): Promise<string> => {
      await user.type(textbox, `${question}{enter}`);
      const log = screen.getByRole("log");
      await waitFor(
        () => {
          expect(log.textContent, "the scripted reply must stream into the chat log").toContain("20 built-in themes");
          expect(log).not.toHaveAttribute("aria-busy", "true");
        },
        { timeout: 5000 },
      );
      const text = log.textContent ?? "";
      return text.slice(text.indexOf(question) + question.length).trim();
    };

    const landing = renderLanding();
    let landingReply: string;
    try {
      landingReply = await ask(
        within(panelFor(screen.getByRole("tab", { name: /streaming chat/i })))
          .getByRole("textbox", { name: /message/i }),
      );
    } finally {
      landing.unmount();
    }

    const docs = render(() => <DemoChatPanel />);
    let docsReply: string;
    try {
      docsReply = await ask(screen.getByRole("textbox", { name: /message/i }));
    } finally {
      docs.unmount();
    }

    expect(
      landingReply,
      "the landing preview must reuse the docs ChatPanel and its shared scripted answers",
    ).not.toBe("");
    expect(landingReply).toBe(docsReply);
  });
});
