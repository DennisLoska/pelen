import {
  Badge,
  Button,
  buttonVariants,
  EmptyState,
  ICON_CATALOG,
  IconCheck,
  IconCopy,
  IconSearch,
  Input,
  type IconCategory,
  type IconMeta,
} from "@pelen/kit/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import markdown from "../../content/icons.md?raw";
import { DocPage } from "../docs/doc-page";
import { createCopyFeedback } from "../lib/site";

type CategoryFilter = "all" | IconCategory;

const CATEGORY_OPTIONS: readonly { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "navigation", label: "Navigation" },
  { id: "chat", label: "Chat" },
  { id: "media", label: "Media" },
  { id: "hardware", label: "Hardware" },
  { id: "actions", label: "Actions" },
  { id: "status", label: "Status" },
  { id: "code", label: "Code" },
];

const SIZE_OPTIONS = [16, 20, 24, 32] as const;

const countByCategory = new Map<CategoryFilter, number>([
  ["all", ICON_CATALOG.length],
  ...CATEGORY_OPTIONS.filter((c) => c.id !== "all").map(
    (c) => [c.id, ICON_CATALOG.filter((item) => item.category === c.id).length] as const,
  ),
]);

function IconTile(props: { item: IconMeta; size: number }) {
  const feedback = createCopyFeedback(1500);
  const snippet = () => `import { ${props.item.name} } from "@pelen/kit/ui";`;

  return (
    <button
      type="button"
      onClick={() => void feedback.copy(snippet(), `Copied ${props.item.name} import`)}
      title={`Copy: ${snippet()}`}
      class="group flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground transition-colors hover:border-primary hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div class="flex size-12 items-center justify-center rounded-lg bg-muted/60 text-foreground transition-colors group-hover:text-primary">
        <Dynamic component={props.item.component} size={props.size} />
      </div>
      <div class="flex w-full items-center justify-center gap-1.5">
        <span class="truncate font-mono text-xs font-medium">{props.item.name}</span>
        <span class="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <Show when={feedback.copied()} fallback={<IconCopy size={12} />}>
            <IconCheck size={12} class="text-success" />
          </Show>
        </span>
      </div>
      <Badge variant="secondary" class="text-[10px] capitalize">
        {props.item.category}
      </Badge>
    </button>
  );
}

export function Icons() {
  const [query, setQuery] = createSignal("");
  const [category, setCategory] = createSignal<CategoryFilter>("all");
  const [size, setSize] = createSignal<number>(24);

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    const cat = category();
    return ICON_CATALOG.filter((item) => {
      if (cat !== "all" && item.category !== cat) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  });

  return (
    <DocPage
      markdown={markdown}
      docPath="docs/icons.md"
      api="ui"
      eyebrow="Reference · @pelen/kit/ui"
      wide
      actions={
        <a href="#usage" class={buttonVariants({ variant: "outline", size: "sm" })}>
          Usage &amp; props
        </a>
      }
    >
      <section class="grid gap-5">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="relative flex-1 max-w-md">
            <IconSearch
              size={15}
              class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder={`Search ${ICON_CATALOG.length} icons by name or tag...`}
              aria-label="Search icons"
              class="pl-9"
            />
          </div>
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Preview icon size">
            <span class="mr-1 text-xs text-muted-foreground">Size:</span>
            <For each={SIZE_OPTIONS}>
              {(px) => (
                <Button
                  size="sm"
                  variant={size() === px ? "default" : "outline"}
                  aria-pressed={size() === px}
                  onClick={() => setSize(px)}
                >
                  {px}px
                </Button>
              )}
            </For>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Filter icons by category">
          <For each={CATEGORY_OPTIONS}>
            {(option) => (
              <Button
                size="sm"
                variant={category() === option.id ? "default" : "outline"}
                aria-pressed={category() === option.id}
                onClick={() => setCategory(option.id)}
              >
                {option.label} ({countByCategory.get(option.id) ?? 0})
              </Button>
            )}
          </For>
        </div>

        <p class="text-xs text-muted-foreground">
          Showing {filtered().length} of {ICON_CATALOG.length} icons · Click any tile to copy its JSX import snippet.
        </p>

        <Show
          when={filtered().length > 0}
          fallback={
            <EmptyState
              icon={<IconSearch size={24} />}
              title="No matching icons"
              description="Try another keyword or switch back to All categories."
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          }
        >
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            <For each={filtered()}>{(item) => <IconTile item={item} size={size()} />}</For>
          </div>
        </Show>
      </section>
    </DocPage>
  );
}
