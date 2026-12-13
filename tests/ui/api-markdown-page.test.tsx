/// <reference types="vite/client" />
import { MemoryRouter, Route } from "@solidjs/router";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { ApiMarkdownPage } from "../../site/src/routes/api-markdown-page.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mount(initialSlug: string, load: (slug: string) => Promise<string | undefined>, reload = vi.fn()) {
  const [slug, setSlug] = createSignal(initialSlug);
  render(() => (
    <MemoryRouter>
      <Route
        path="*"
        component={() => (
          <ApiMarkdownPage slug={slug()} docPath={`docs/api/${slug()}.md`} eyebrow="API reference" load={load} reload={reload} />
        )}
      />
    </MemoryRouter>
  ));
  return { setSlug, reload };
}

describe("ApiMarkdownPage lazy chunk states", () => {
  it("shows an error with a reload action when the page chunk fails, and recovers on the next slug", async () => {
    const pages = { a: deferred<string | undefined>(), b: deferred<string | undefined>() };
    const load = vi.fn((slug: string) => pages[slug as keyof typeof pages].promise);
    const { setSlug, reload } = mount("a", load);

    expect(screen.getByText("Loading API reference…")).toBeInTheDocument();
    pages.a.reject(new TypeError("Failed to fetch dynamically imported module"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load this API reference page");
    fireEvent.click(screen.getByRole("button", { name: "Reload page" }));
    expect(reload).toHaveBeenCalledTimes(1);

    setSlug("b");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Loading API reference…")).toBeInTheDocument();
    pages.b.resolve("# `@fixture/kit/b` API reference\n\nPage B.\n\n## Functions\n");

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("@fixture/kit/b API reference");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("never keeps the previous page visible while the next slug loads", async () => {
    const pages = { a: deferred<string | undefined>(), b: deferred<string | undefined>() };
    const { setSlug } = mount("a", (slug) => pages[slug as keyof typeof pages].promise);
    pages.a.resolve("# Page A\n\nSummary A.");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Page A");

    setSlug("b");
    expect(screen.queryByText("Page A")).toBeNull();
    expect(screen.getByText("Loading API reference…")).toBeInTheDocument();
    pages.b.reject(new Error("chunk failed"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Page A")).toBeNull();
  });

  it("renders Not Found when the slug has no generated page", async () => {
    mount("missing", async () => undefined);
    expect(await screen.findByText("Page not found")).toBeInTheDocument();
  });
});
