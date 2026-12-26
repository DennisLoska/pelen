import { A } from "@solidjs/router";
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  IconSearch,
  Input,
} from "@pelen/kit/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import markdown from "../../content/components.md?raw";
import { DocPage } from "../docs/doc-page";
import { CATEGORIES, components } from "../registry/content";

const countByCategory = new Map<string, number>([
  ["all", components.length],
  ...CATEGORIES.map(
    (category) => [category.id, components.filter((entry) => entry.category === category.id).length] as const,
  ),
]);

export function ComponentsIndex() {
  const [query, setQuery] = createSignal("");
  const [selectedCategory, setSelectedCategory] = createSignal<string>("all");

  const filteredCategories = createMemo(() => {
    const q = query().trim().toLowerCase();
    const cat = selectedCategory();
    return CATEGORIES.filter((category) => cat === "all" || category.id === cat)
      .map((category) => ({
        category,
        items: components.filter((entry) => {
          if (entry.category !== category.id) return false;
          if (!q) return true;
          return (
            entry.name.toLowerCase().includes(q) ||
            entry.slug.toLowerCase().includes(q) ||
            entry.description.toLowerCase().includes(q)
          );
        }),
      }))
      .filter((group) => group.items.length > 0);
  });

  const totalVisible = createMemo(() =>
    filteredCategories().reduce((sum, group) => sum + group.items.length, 0),
  );

  return (
    <DocPage
      markdown={markdown}
      docPath="docs/components.md"
      api="ui"
      eyebrow="Reference · @pelen/kit/ui"
      wide
      actions={
        <a href="#install" class={buttonVariants({ variant: "outline", size: "sm" })}>
          Setup &amp; patterns
        </a>
      }
    >
      <div class="grid gap-6">
        <div class="grid gap-3">
          <div class="relative max-w-md">
            <IconSearch
              size={15}
              class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder={`Filter ${components.length} components by name or purpose...`}
              aria-label="Search components"
              class="pl-9"
            />
          </div>
          <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Filter components by category">
            <Button
              size="sm"
              variant={selectedCategory() === "all" ? "default" : "outline"}
              aria-pressed={selectedCategory() === "all"}
              onClick={() => setSelectedCategory("all")}
            >
              All ({countByCategory.get("all") ?? 0})
            </Button>
            <For each={CATEGORIES}>
              {(category) => (
                <Button
                  size="sm"
                  variant={selectedCategory() === category.id ? "default" : "outline"}
                  aria-pressed={selectedCategory() === category.id}
                  onClick={() => setSelectedCategory(category.id)}
                >
                  {category.label} ({countByCategory.get(category.id) ?? 0})
                </Button>
              )}
            </For>
          </div>
          <p class="text-xs text-muted-foreground">
            Showing {totalVisible()} of {components.length} components across {filteredCategories().length} categories.
          </p>
        </div>

        <Show
          when={filteredCategories().length > 0}
          fallback={
            <EmptyState
              icon={<IconSearch size={24} />}
              title="No matching components"
              description="Try another search term or switch back to All categories."
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setSelectedCategory("all");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          }
        >
          <div class="grid gap-8">
            <For each={filteredCategories()}>
              {({ category, items }) => (
                <section class="grid gap-3">
                  <div class="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 class="text-xl font-semibold">{category.label}</h2>
                    <span class="text-xs text-muted-foreground">{items.length} components</span>
                  </div>
                  <p class="max-w-[68ch] text-sm text-muted-foreground">{category.description}</p>
                  <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    <For each={items}>
                      {(entry) => (
                        <A
                          href={"/components/" + entry.slug}
                          class="group block rounded-xl focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Card class="h-full transition-colors group-hover:border-primary">
                            <CardHeader>
                              <CardTitle class="flex items-center justify-between gap-2 text-base">
                                {entry.name}
                                <Badge variant="outline">→</Badge>
                              </CardTitle>
                              <CardDescription>{entry.description}</CardDescription>
                            </CardHeader>
                          </Card>
                        </A>
                      )}
                    </For>
                  </div>
                </section>
              )}
            </For>
          </div>
        </Show>
      </div>
    </DocPage>
  );
}
