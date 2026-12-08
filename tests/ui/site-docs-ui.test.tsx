/// <reference types="vite/client" />
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { For } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PELEN_SKILLS } from "../../src/skills/index.js";
import { computeRunMetrics } from "../../src/eval/index.js";
import { CodeBlock } from "../../site/src/docs/code-block.js";
import { CopyMarkdownButton } from "../../site/src/docs/copy-markdown-button.js";
import { DocProse, renderMarkdown } from "../../site/src/docs/doc-prose.js";
import { InstallTabs } from "../../site/src/docs/install-tabs.js";
import { createDemoEvalClient } from "../../site/src/registry/demo-data.js";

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

    // Every heading anchor href must point to its own heading id
    for (const anchor of Array.from(container.querySelectorAll<HTMLAnchorElement>("a.doc-anchor"))) {
      const heading = anchor.closest("h2, h3, h4");
      expect(heading).not.toBeNull();
      expect(anchor.getAttribute("href")).toBe(`#${heading!.id}`);
    }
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
      const { unmount } = render(() => <InstallTabs packages="pelen" />);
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
});
