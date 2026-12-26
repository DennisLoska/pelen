import { A } from "@solidjs/router";
import { Badge, Card, CardDescription, CardHeader, CardTitle, IconSearch, Input } from "@pelen/kit/ui";
import { createMemo, createSignal, For } from "solid-js";
import { plainInline } from "../docs/doc-prose";
import { apiRoutePages, loadApiMarkdown } from "../registry/api";
import { ApiMarkdownPage } from "./api-markdown-page";

const HOST_SLUGS = new Set(["ai-fs", "chat-fs", "eval-fs", "system-native"]);

function runtimeBadge(slug: string): string {
  if (HOST_SLUGS.has(slug)) return "Host";
  if (slug === "ui") return "Browser";
  return "Web";
}

export function ApiIndex() {
  const [query, setQuery] = createSignal("");
  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return apiRoutePages;
    return apiRoutePages.filter(
      (page) =>
        page.specifier.toLowerCase().includes(q) ||
        page.summary.toLowerCase().includes(q) ||
        page.slug.toLowerCase().includes(q),
    );
  });

  return (
    <ApiMarkdownPage slug="index" docPath="docs/api/index.md" eyebrow="Reference · API" load={loadApiMarkdown}>
      <section class="grid gap-4">
        <div class="relative max-w-md">
          <IconSearch
            size={15}
            class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder="Filter Entry Points by specifier or topic..."
            aria-label="Filter API Entry Points"
            class="pl-9"
          />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <For each={filtered()}>
            {(page) => (
              <A href={`/api/${page.slug}`} class="group block rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
                <Card class="h-full transition-colors group-hover:border-primary">
                  <CardHeader class="gap-1.5">
                    <CardTitle class="flex items-center justify-between gap-2 font-mono text-sm">
                      <span class="truncate text-primary">{page.specifier}</span>
                      <Badge variant={HOST_SLUGS.has(page.slug) ? "outline" : "secondary"} class="shrink-0 text-[10px]">
                        {runtimeBadge(page.slug)}
                      </Badge>
                    </CardTitle>
                    <CardDescription class="line-clamp-2 text-xs">{plainInline(page.summary)}</CardDescription>
                  </CardHeader>
                </Card>
              </A>
            )}
          </For>
        </div>
      </section>
    </ApiMarkdownPage>
  );
}
