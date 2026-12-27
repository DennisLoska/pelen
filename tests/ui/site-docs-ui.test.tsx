/// <reference types="vite/client" />
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createMemo, createSignal, For, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PELEN_SKILLS } from "../../src/skills/index.js";
import { computeRunMetrics } from "../../src/eval/index.js";
import { AppShell, ThemeSwitcher } from "../../src/ui/index.js";
import { CodeBlock } from "../../site/src/docs/code-block.js";
import { CopyMarkdownButton } from "../../site/src/docs/copy-markdown-button.js";
import { DocPage } from "../../site/src/docs/doc-page.js";
import {
  collectHeadingSlugs,
  DocProse,
  plainInline,
  renderInlineMarkdown,
  renderMarkdown,
  splitAfterH2Section,
} from "../../site/src/docs/doc-prose.js";
import { InstallTabs } from "../../site/src/docs/install-tabs.js";
import { PropsTable } from "../../site/src/docs/props-table.js";
import { ThemeStrip } from "../../site/src/docs/theme-strip.js";
import { Skills } from "../../site/src/routes/skills.js";
import { createDemoEvalClient } from "../../site/src/registry/demo-data.js";
import { DemoEvalLab } from "../../site/src/registry/previews.js";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DocProse heading ID uniqueness", () => {
  it("deduplicates repeated headings within one document without collisions", () => {
    const html = renderMarkdown(
      [
        "## Setup",
        "## Setup 2",
        "## Setup",
        "## Setup",
      ].join("\n\n"),
    );

    const ids = Array.from(html.matchAll(/<h2 id="([^"]+)">/g), (m) => m[1]);
    expect(ids).toEqual(["setup", "setup-2", "setup-3", "setup-4"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("scopes heading IDs and internal fragment links with idPrefix across all skill previews", () => {
    const prefixedHtml = renderMarkdown(
      ["## Install", "See [install](#install) for details."].join("\n\n"),
      { idPrefix: "pelen-ui" },
    );
    expect(prefixedHtml).toContain('<h2 id="pelen-ui-install">');
    expect(prefixedHtml).toContain('href="#pelen-ui-install"');

    const { container } = render(() => (
      <div>
        <For each={PELEN_SKILLS}>
          {(skill) => <DocProse idPrefix={skill.name} markdown={skill.content} />}
        </For>
      </div>
    ));

    const headings = Array.from(container.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id]"));
    expect(headings.length).toBeGreaterThan(20);
    const ids = headings.map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);

    // Every heading anchor href must point to its own heading id and sit AFTER the heading text
    // so secondary headings stay flush with body copy instead of indenting behind a hidden `#`.
    for (const anchor of Array.from(container.querySelectorAll<HTMLAnchorElement>("a.doc-anchor"))) {
      const heading = anchor.closest("h2, h3, h4");
      expect(heading).not.toBeNull();
      expect(anchor.getAttribute("href")).toBe(`#${heading!.id}`);
      expect(heading!.lastElementChild).toBe(anchor);
      expect(heading!.firstChild).not.toBe(anchor);
    }
  });

  it("renders local /images/ paths safely while rejecting traversal or untrusted schemes", () => {
    const html = renderMarkdown(
      [
        "![Starter](/images/starter/starter-home-dark.png)",
        "![External](https://pelen.dev/images/pelen-mark.svg)",
        "![Traversal](/images/../secret.png)",
        "![Bad](javascript:alert(1))",
      ].join("\n\n"),
    );
    expect(html).toContain('src="/images/starter/starter-home-dark.png"');
    expect(html).toContain('src="https://pelen.dev/images/pelen-mark.svg"');
    expect(html).not.toContain("secret.png");
    expect(html).not.toContain("javascript:");
  });

  it("plainInline preserves underscores inside code spans for API TOC symbols", () => {
    expect(plainInline("`THEME_INLINE_SCRIPT` and _emphasis_")).toBe("THEME_INLINE_SCRIPT and emphasis");
    expect(plainInline("[`ALLOWED_ATTACHMENT_MIME_TYPES`](/api/chat)")).toBe("ALLOWED_ATTACHMENT_MIME_TYPES");
  });
});

describe("copy feedback timer lifecycle and disposal guards", () => {
  it("CodeBlock resets timer on consecutive copies and cancels it on unmount", async () => {
    vi.useFakeTimers();
    const restoreClipboard = stubClipboard(vi.fn().mockResolvedValue(undefined));
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    try {
      const { unmount } = render(() => <CodeBlock lang="ts" code="const x = 1;" />);
      const button = screen.getByRole("button", { name: "Copy code" });

      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
      expect(button).toHaveAttribute("aria-label", "Copied");

      // Second click at t=1000ms must clear previous timer and extend feedback window to t=2500ms.
      await vi.advanceTimersByTimeAsync(1000);
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
      expect(clearTimeoutSpy).toHaveBeenCalled();

      // At t=1600ms (past the first timer's 1500ms expiry), feedback must STILL be active.
      await vi.advanceTimersByTimeAsync(600);
      expect(button).toHaveAttribute("aria-label", "Copied");

      // Unmounting while timer is active must clear the pending timer.
      const clearsBeforeUnmount = clearTimeoutSpy.mock.calls.length;
      unmount();
      expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(clearsBeforeUnmount);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      restoreClipboard();
    }
  });

  it("CodeBlock ignores async clipboard completion after unmount without scheduling a timer", async () => {
    vi.useFakeTimers();
    const deferred = createDeferred<void>();
    const restoreClipboard = stubClipboard(() => deferred.promise);

    try {
      const { unmount } = render(() => <CodeBlock lang="ts" code="const x = 1;" />);
      fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
      unmount();

      deferred.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      restoreClipboard();
    }
  });

  it("InstallTabs resets timer on consecutive copies and cancels on unmount", async () => {
    vi.useFakeTimers();
    const restoreClipboard = stubClipboard(vi.fn().mockResolvedValue(undefined));

    try {
      const { unmount } = render(() => <InstallTabs packages="@pelen/kit" />);
      const button = screen.getByRole("button", { name: "Copy install command" });

      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
      expect(button).toHaveAttribute("aria-label", "Copied");

      await vi.advanceTimersByTimeAsync(1000);
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);

      await vi.advanceTimersByTimeAsync(600);
      expect(button).toHaveAttribute("aria-label", "Copied");

      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      restoreClipboard();
    }
  });

  it("DocProse code block copy button resets timer on consecutive copies and guards disposal", async () => {
    vi.useFakeTimers();
    const deferred = createDeferred<void>();
    let useDeferred = false;
    const restoreClipboard = stubClipboard(() => (useDeferred ? deferred.promise : Promise.resolve()));

    try {
      const { container, unmount } = render(() => <DocProse markdown={"```ts\nconst a = 1;\n```"} />);
      const button = container.querySelector<HTMLButtonElement>("button.doc-code-copy")!;
      expect(button).not.toBeNull();
      expect(button).toHaveAttribute("aria-label", "Copy code");
      expect(button.querySelector("svg")).not.toBeNull();
      expect(button.querySelector("svg rect")).not.toBeNull();

      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
      expect(button).toHaveAttribute("aria-label", "Copied");
      expect(button.querySelector("svg polyline")).not.toBeNull();

      await vi.advanceTimersByTimeAsync(1000);
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);

      await vi.advanceTimersByTimeAsync(600);
      expect(button).toHaveAttribute("aria-label", "Copied");
      expect(button.querySelector("svg polyline")).not.toBeNull();

      // After the extended 1500ms window finishes, aria-label and icon revert to Copy code.
      await vi.advanceTimersByTimeAsync(900);
      expect(button).toHaveAttribute("aria-label", "Copy code");
      expect(button.querySelector("svg rect")).not.toBeNull();

      // Re-arm an active timer, then trigger an async copy that settles after unmount.
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
      expect(button).toHaveAttribute("aria-label", "Copied");
      expect(vi.getTimerCount()).toBe(1);

      useDeferred = true;
      fireEvent.click(button);
      unmount();
      expect(vi.getTimerCount()).toBe(0);

      deferred.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      restoreClipboard();
    }
  });

  it("CopyMarkdownButton shows resettable copied feedback and guards async fetch/clipboard after unmount", async () => {
    vi.useFakeTimers();
    const restoreClipboard = stubClipboard(vi.fn().mockResolvedValue(undefined));
    const fetchDeferred = createDeferred<Response>();
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        callCount += 1;
        if (callCount <= 2) {
          return Promise.resolve(new Response("# Hello", { status: 200 }));
        }
        return fetchDeferred.promise;
      }),
    );

    try {
      const { unmount } = render(() => <CopyMarkdownButton docPath="docs/chat.md" />);
      const button = screen.getByRole("button", { name: "Copy Markdown" });

      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
      expect(button).toHaveTextContent("Copied");

      await vi.advanceTimersByTimeAsync(1000);
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(600);
      expect(button).toHaveTextContent("Copied");

      // Third click hangs in fetch; unmount cancels active timer and ignores late resolution.
      fireEvent.click(button);
      unmount();
      expect(vi.getTimerCount()).toBe(0);

      fetchDeferred.resolve(new Response("# Late", { status: 200 }));
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      restoreClipboard();
    }
  });
});

describe("demo eval client Hard-Fail Invariant", () => {
  it("sets score to 0 for hard-failed preview cases and keeps run summary avgScore consistent", async () => {
    const client = createDemoEvalClient();
    const detail = await client.getRun("run-baseline-v1");
    const hardFailedResults = detail.results.filter((result) => result.hardFailed);
    expect(hardFailedResults.length).toBeGreaterThan(0);

    for (const result of hardFailedResults) {
      expect(result.status).toBe("failed");
      expect(result.score).toBe(0);
    }

    const expectedMetrics = computeRunMetrics(detail.results);
    expect(detail.run.metrics?.averageScore).toBeCloseTo(expectedMetrics.averageScore, 10);
    expect(detail.run.metrics?.averageScore).toBeCloseTo((0.88 + 0 + 0.82 + 0.86) / 4, 10);
  });

  it("preserves id and createdAt when updating an existing review for a case", async () => {
    const client = createDemoEvalClient();
    const before = await client.listReviews("run-candidate-v2");
    const existing = before.find((r) => r.caseId === "case-1");
    expect(existing).toBeDefined();

    const updated = await client.submitReview("run-candidate-v2", {
      caseId: "case-1",
      verdict: "fail",
      score: 0.25,
      notes: "Updated verdict after closer inspection.",
    });

    expect(updated.id).toBe(existing!.id);
    expect(updated.createdAt).toBe(existing!.createdAt);
    expect(updated.verdict).toBe("fail");
    expect(updated.score).toBe(0.25);

    const after = await client.listReviews("run-candidate-v2");
    expect(after.filter((r) => r.caseId === "case-1")).toHaveLength(1);
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
  });

  it("throws when startRun is called with an unknown datasetId", async () => {
    const client = createDemoEvalClient();
    await expect(
      client.startRun({
        datasetId: "ds-does-not-exist",
        targetId: "tgt-prompt-v2",
      }),
    ).rejects.toThrow("Dataset ds-does-not-exist not found");
  });
});

describe("DemoEvalLab preview copilot gating", () => {
  it("mounts the floating Eval Copilot launcher standalone and omits it inside ThemeStrip tiles", () => {
    const standalone = render(() => <DemoEvalLab />);
    expect(screen.getByRole("button", { name: "Open Eval Copilot" })).toBeInTheDocument();
    standalone.unmount();

    const strip = render(() => <ThemeStrip preview={DemoEvalLab} />);
    expect(screen.queryByRole("button", { name: "Open Eval Copilot" })).toBeNull();
    strip.unmount();
  });
});

describe("inline Markdown in docs chrome", () => {
  it("renderInlineMarkdown renders code, emphasis, and allowlisted links without block wrappers and escapes raw HTML", () => {
    const html = renderInlineMarkdown(
      "Evaluation Lab (`pelen/eval`) with **bold**, *em*, [AI](ai.md), [bad](ftp://example.com/x) <script>alert(1)</script>",
    );
    expect(html).toContain("<code>pelen/eval</code>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>em</em>");
    expect(html).toMatch(/<a href="[^"]*\/ai">AI<\/a>/);
    expect(html).toContain("<span>bad</span>");
    expect(html).not.toContain("ftp://");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/<p>|<h1/);
    expect(html).not.toContain("`");
  });

  it("renderMarkdown drops HTML comment tokens but still escapes all other raw HTML", () => {
    const html = renderMarkdown(
      [
        "<!-- docs-check-ignore SOME_CODE: hidden maintainer note -->",
        "",
        "Before <!-- inline note --> after <b>bold</b>.",
        "",
        "<div onclick=\"x()\">block</div>",
        "",
        "<!-- a --><i>kept</i><!-- b -->",
      ].join("\n"),
    );
    expect(html).not.toContain("docs-check-ignore");
    expect(html).not.toContain("hidden maintainer note");
    expect(html).not.toContain("inline note");
    expect(html).not.toContain("<!--");
    expect(html).toContain("Before");
    expect(html).toContain("after");
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;div onclick=&quot;x()&quot;&gt;block&lt;/div&gt;");
    expect(html).not.toContain("<div");
    // Comments mixed with other markup are not comment-only, so the whole token stays escaped.
    expect(html).toContain("&lt;!-- a --&gt;&lt;i&gt;kept&lt;/i&gt;&lt;!-- b --&gt;");
    expect(html.match(/&lt;!--/g)).toHaveLength(2);
  });

  it("DocPage renders inline Markdown in the title and summary with exactly one h1", () => {
    const markdown = [
      "# Evaluation Lab (`pelen/eval`)",
      "",
      "Isomorphic **evaluation** helpers such as `createEvalClient`.",
      "",
      "## Usage",
      "",
      "Body text.",
    ].join("\n");
    const { container } = render(() => <DocPage markdown={markdown} docPath="docs/eval.md" />);

    const h1s = container.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    const h1 = h1s[0]!;
    expect(h1.querySelector("code")?.textContent).toBe("pelen/eval");
    expect(h1.textContent).toBe("Evaluation Lab (pelen/eval)");
    expect(h1.querySelector(".doc-inline")).not.toBeNull();

    const summary = screen.getByText(/Isomorphic/).closest(".doc-inline") as HTMLElement;
    expect(summary.querySelector("strong")?.textContent).toBe("evaluation");
    expect(summary.querySelector("code")?.textContent).toBe("createEvalClient");
    expect(summary.textContent).not.toMatch(/[`*]/);
  });

  it("keeps a single h1 when DocPage embeds the EvalLab preview", () => {
    const { container } = render(() => (
      <DocPage markdown={"# Evaluation Lab (`pelen/eval`)\n\nSummary."} docPath="docs/eval.md">
        <DemoEvalLab />
      </DocPage>
    ));
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 2, name: "Evaluation Lab · Offline Preview" }),
    ).toBeInTheDocument();
  });

  it("PropsTable empty state renders the build hint as inline code", () => {
    const { container } = render(() => <PropsTable props={[]} interfaceName="DividerProps" />);
    expect(screen.getByText("npm run site:build").tagName).toBe("CODE");
    expect(container.textContent).toContain("DividerProps only forwards native attributes.");
    expect(container.textContent).not.toContain("`");
  });

  it("DocPage highlights the active TOC link with aria-current and updates on click and markdown change", async () => {
    const pageOne = [
      "# Router Guide",
      "",
      "Overview of routing.",
      "",
      "## Overview",
      "",
      "First section.",
      "",
      "### Details",
      "",
      "Nested section.",
      "",
      "## Fallback",
      "",
      "Third section.",
    ].join("\n");

    const pageTwo = [
      "# Chat Guide",
      "",
      "Streaming chat.",
      "",
      "## Protocol",
      "",
      "SSE events.",
      "",
      "## Client",
      "",
      "Client reducer.",
      "",
      "## Server",
      "",
      "Server handler.",
    ].join("\n");

    const [markdown, setMarkdown] = createSignal(pageOne);
    const { container } = render(() => <DocPage markdown={markdown()} docPath="docs/ai.md" />);

    const getTocLinks = () => Array.from(container.querySelectorAll<HTMLAnchorElement>("aside.doc-toc a.doc-toc-link"));
    expect(getTocLinks()).toHaveLength(3);

    // First heading is active initially
    const [overviewLink, detailsLink, fallbackLink] = getTocLinks();
    expect(overviewLink!.getAttribute("aria-current")).toBe("location");
    expect(overviewLink!.className).toContain("doc-toc-link--active");
    expect(detailsLink!.getAttribute("aria-current")).toBeNull();
    expect(detailsLink!.className).toContain("doc-toc-link--sub");
    expect(detailsLink!.className).not.toContain("doc-toc-link--active");
    expect(fallbackLink!.getAttribute("aria-current")).toBeNull();

    // Modified and non-primary clicks (e.g. Cmd/Ctrl+click to open in a new tab) do not steal active state
    fireEvent.click(fallbackLink!, { metaKey: true });
    fireEvent.click(fallbackLink!, { ctrlKey: true });
    fireEvent.click(fallbackLink!, { shiftKey: true });
    fireEvent.click(fallbackLink!, { altKey: true });
    fireEvent.click(fallbackLink!, { button: 1 });
    expect(overviewLink!.getAttribute("aria-current")).toBe("location");
    expect(fallbackLink!.getAttribute("aria-current")).toBeNull();
    expect(fallbackLink!.className).not.toContain("doc-toc-link--active");

    // Clicking an h3 TOC link immediately marks it active while preserving --sub
    fireEvent.click(detailsLink!);
    expect(detailsLink!.getAttribute("aria-current")).toBe("location");
    expect(detailsLink!.className).toContain("doc-toc-link--sub");
    expect(detailsLink!.className).toContain("doc-toc-link--active");
    expect(overviewLink!.getAttribute("aria-current")).toBeNull();
    expect(overviewLink!.className).not.toContain("doc-toc-link--active");

    // Switching markdown (route change) resets active heading to the new page's first heading
    setMarkdown(pageTwo);
    const nextLinks = getTocLinks();
    expect(nextLinks.map((a) => a.textContent)).toEqual(["Protocol", "Client", "Server"]);
    expect(nextLinks[0]!.getAttribute("aria-current")).toBe("location");
    expect(nextLinks[0]!.className).toContain("doc-toc-link--active");
    expect(nextLinks[1]!.getAttribute("aria-current")).toBeNull();
    expect(nextLinks[2]!.getAttribute("aria-current")).toBeNull();
  });

  it("DocPage syncs active TOC heading with @solidjs/router hash and route transitions", async () => {
    const aiMarkdown = [
      "# AI Guide",
      "",
      "Router summary.",
      "",
      "## Overview",
      "",
      "First section.",
      "",
      "### Details",
      "",
      "Nested section.",
      "",
      "## Fallback",
      "",
      "Third section.",
    ].join("\n");

    const chatMarkdown = [
      "# Chat Guide",
      "",
      "Chat summary.",
      "",
      "## Protocol",
      "",
      "SSE events.",
      "",
      "## Client",
      "",
      "Client reducer.",
      "",
      "## Server",
      "",
      "Server handler.",
    ].join("\n");

    const history = createMemoryHistory();
    history.set({ value: "/ai#fallback" });

    const { container } = render(() => (
      <MemoryRouter history={history}>
        <Route path="/ai" component={() => <DocPage markdown={aiMarkdown} docPath="docs/ai.md" />} />
        <Route path="/chat" component={() => <DocPage markdown={chatMarkdown} docPath="docs/chat.md" />} />
      </MemoryRouter>
    ));

    const activeHref = () =>
      container.querySelector<HTMLAnchorElement>('aside.doc-toc a[aria-current="location"]')?.getAttribute("href");

    // Initial URL hash is active immediately
    expect(activeHref()).toBe("#fallback");

    // Router hash change updates active TOC link via location.hash effect
    history.set({ value: "/ai#details" });
    await waitFor(() => expect(activeHref()).toBe("#details"));

    // Router navigation to a different doc route resets active heading to new page's first heading
    history.set({ value: "/chat" });
    await waitFor(() => expect(activeHref()).toBe("#protocol"));

    // Navigating directly to a hash on another route highlights that target heading
    history.set({ value: "/ai#overview" });
    await waitFor(() => expect(activeHref()).toBe("#overview"));
  });
});

describe("DocsLayout mobile sidebar theme switcher", () => {
  it("shows only the theme button in the mobile drawer footer when mode='popover' and opens the theme list on click", async () => {
    const user = userEvent.setup();
    render(() => (
      <AppShell
        brand={<span>pelen</span>}
        currentPath="/system"
        nav={[{ href: "/system", label: "System telemetry" }]}
        footer={
          <div class="flex items-center justify-between gap-2">
            <ThemeSwitcher align="start" mode="popover" />
            <a href="https://github.com/DennisLoska/pelen">GitHub</a>
          </div>
        }
      >
        <p>System docs</p>
      </AppShell>
    ));

    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const drawer = await screen.findByRole("dialog", { name: "Navigation" });

    expect(within(drawer).queryByRole("radiogroup", { name: "Theme" })).toBeNull();
    const themeButton = within(drawer).getByRole("button", { name: "Change theme" });
    expect(themeButton).toBeInTheDocument();

    await user.click(themeButton);
    const themeGroup = await screen.findByRole("radiogroup", { name: "Theme" });
    expect(themeGroup).toBeInTheDocument();

    await user.click(within(themeGroup).getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("Skills page preview expansion", () => {
  it("expands SKILL.md previews cleanly without horizontal overflow classes or frontmatter headings", () => {
    const { container } = render(() => (
      <MemoryRouter>
        <Route path="*" component={Skills} />
      </MemoryRouter>
    ));

    const detailsList = Array.from(container.querySelectorAll<HTMLDetailsElement>("section details"));
    expect(detailsList).toHaveLength(PELEN_SKILLS.length);

    for (const details of detailsList) {
      expect(details.className).toContain("min-w-0");
      expect(details.className).toContain("overflow-hidden");
      const card = details.closest(".rounded-lg.border.bg-card");
      expect(card).not.toBeNull();
      expect(card!.className).not.toContain("md:col-span-2");

      // No YAML frontmatter rendered as a Setext h2 inside any skill preview
      const headings = Array.from(details.querySelectorAll("h2")).map((el) => el.textContent ?? "");
      expect(headings.some((text) => /^name:\s*/i.test(text))).toBe(false);
    }

    const firstDetails = detailsList[0]!;
    const firstCard = firstDetails.closest(".rounded-lg.border.bg-card")!;
    const secondCard = detailsList[1]!.closest(".rounded-lg.border.bg-card")!;

    firstDetails.open = true;
    fireEvent(firstDetails, new Event("toggle"));

    expect(firstCard.className).toContain("md:col-span-2");
    expect(secondCard.className).not.toContain("md:col-span-2");

    const prose = firstDetails.querySelector(".doc-prose");
    expect(prose).not.toBeNull();
    expect(prose!.parentElement!.className).toContain("min-w-0");
    expect(prose!.parentElement!.className).toContain("overflow-y-auto");

    firstDetails.open = false;
    fireEvent(firstDetails, new Event("toggle"));

    expect(firstCard.className).not.toContain("md:col-span-2");
  });

  it("renders Existing projects and When to install before the skills cards and keeps TOC order aligned", () => {
    const { container } = render(() => (
      <MemoryRouter>
        <Route path="*" component={Skills} />
      </MemoryRouter>
    ));

    const existingHeading = container.querySelector<HTMLHeadingElement>(
      "#existing-projects-use-a-single-line-in-agentsmd-recommended",
    );
    const installHeading = container.querySelector<HTMLHeadingElement>("#when-to-install-the-skills");
    const includedHeading = container.querySelector<HTMLHeadingElement>("#included-skills");
    const downloadHeading = container.querySelector<HTMLHeadingElement>("#download-directly");
    const programmaticHeading = container.querySelector<HTMLHeadingElement>("#programmatic-access");
    const llmsHeading = container.querySelector<HTMLHeadingElement>("#for-llms");
    const cardsSection = container.querySelector<HTMLElement>('section[aria-label="Included skills"]');

    expect(existingHeading).not.toBeNull();
    expect(installHeading).not.toBeNull();
    expect(includedHeading).not.toBeNull();
    expect(cardsSection).not.toBeNull();
    expect(downloadHeading).not.toBeNull();
    expect(programmaticHeading).not.toBeNull();
    expect(llmsHeading).not.toBeNull();

    expect(cardsSection!.querySelectorAll("details")).toHaveLength(PELEN_SKILLS.length);

    const orderedNodes = [
      existingHeading!,
      installHeading!,
      includedHeading!,
      cardsSection!,
      downloadHeading!,
      programmaticHeading!,
      llmsHeading!,
    ];
    for (let i = 0; i < orderedNodes.length - 1; i++) {
      const current = orderedNodes[i]!;
      const next = orderedNodes[i + 1]!;
      expect(
        Boolean(current.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING),
        `expected node ${i} to precede node ${i + 1}`,
      ).toBe(true);
    }

    const tocLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('aside[aria-label="On this page"] a.doc-toc-link'),
    );
    expect(tocLinks.map((link) => link.textContent?.trim())).toEqual([
      "Existing projects: use a single line in AGENTS.md (recommended)",
      "When to install the skills",
      "Included skills",
      "Download directly",
      "Programmatic access",
      "For LLMs",
    ]);

    const tocTargets = tocLinks.map((link) => {
      const href = link.getAttribute("href") ?? "";
      expect(href.startsWith("#")).toBe(true);
      const id = href.slice(1);
      const matches = container.querySelectorAll(`[id="${id}"]`);
      expect(matches, `TOC target #${id} must resolve uniquely`).toHaveLength(1);
      return matches[0]!;
    });

    for (let i = 0; i < tocTargets.length - 1; i++) {
      expect(
        Boolean(tocTargets[i]!.compareDocumentPosition(tocTargets[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING),
        `expected TOC target ${i} to precede target ${i + 1} in the DOM`,
      ).toBe(true);
    }
  });

  it("keeps DocPage renderBody interactive state mounted across reactive markdown updates and deduplicates split heading IDs", () => {
    const initialMd = [
      "# Guide",
      "",
      "Summary.",
      "",
      "## Intro",
      "",
      "### Notes",
      "",
      "First version.",
      "",
      "## Reference",
      "",
      "### Notes",
      "",
      "Reference body.",
    ].join("\n");
    const updatedMd = initialMd.replace("First version.", "Second version.");
    const [markdown, setMarkdown] = createSignal(initialMd);

    const { container } = render(() => (
      <DocPage
        markdown={markdown()}
        docPath="docs/guide.md"
        renderBody={(body) => {
          const sections = createMemo(() => splitAfterH2Section(body(), "Intro"));
          const beforeSlugs = createMemo(() => collectHeadingSlugs(sections().before));
          return (
            <>
              <DocProse markdown={sections().before} />
              <details data-testid="interactive-slot">
                <summary>Toggle</summary>
                <p>Interactive content</p>
              </details>
              <Show when={sections().after}>
                {(rest) => <DocProse markdown={rest()} usedIds={beforeSlugs()} />}
              </Show>
            </>
          );
        }}
      />
    ));

    const details = container.querySelector<HTMLDetailsElement>('[data-testid="interactive-slot"]')!;
    details.open = true;

    // Every TOC link resolves uniquely even with repeated "### Notes" across the split.
    const tocLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('aside[aria-label="On this page"] a.doc-toc-link'),
    );
    expect(tocLinks.map((link) => link.getAttribute("href"))).toEqual(["#intro", "#notes", "#reference", "#notes-2"]);
    for (const link of tocLinks) {
      const id = link.getAttribute("href")!.slice(1);
      expect(container.querySelectorAll(`[id="${id}"]`), `target #${id}`).toHaveLength(1);
    }

    // Updating markdown updates the prose without remounting the interactive <details> element.
    setMarkdown(updatedMd);
    expect(container.textContent).toContain("Second version.");
    const detailsAfter = container.querySelector<HTMLDetailsElement>('[data-testid="interactive-slot"]')!;
    expect(detailsAfter).toBe(details);
    expect(detailsAfter.open).toBe(true);
  });
});
