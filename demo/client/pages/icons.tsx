import {
  Badge,
  Button,
  EmptyState,
  ICON_CATALOG,
  IconSearch,
  Input,
  PageHeader,
  toast,
  type IconCategory,
  type IconMeta,
} from "@pelen/kit/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Dynamic } from "solid-js/web";

const CATEGORIES: readonly ("all" | IconCategory)[] = [
  "all",
  "navigation",
  "chat",
  "media",
  "hardware",
  "actions",
  "status",
  "code",
];

export async function copyIconImport(icon: Pick<IconMeta, "name">): Promise<void> {
  const snippet = `import { ${icon.name} } from "@pelen/kit/ui";`;
  if (
    typeof navigator !== "undefined"
    && navigator.clipboard
    && typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(snippet);
      toast({ title: `Copied ${icon.name}`, description: snippet, variant: "success" });
      return;
    } catch {
      // Fall through to info toast when clipboard write fails.
    }
  }
  toast({ title: icon.name, description: snippet, variant: "info" });
}

export function Icons() {
  const [query, setQuery] = createSignal("");
  const [category, setCategory] = createSignal<"all" | IconCategory>("all");

  const filtered = createMemo<readonly IconMeta[]>(() => {
    const q = query().trim().toLowerCase();
    const activeCat = category();
    return ICON_CATALOG.filter(item => {
      if (activeCat !== "all" && item.category !== activeCat) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(q)
        || item.category.toLowerCase().includes(q)
        || item.tags.some(tag => tag.toLowerCase().includes(q))
      );
    });
  });

  const copyImport = (icon: IconMeta): Promise<void> => copyIconImport(icon);

  return (
    <div class="space-y-6">
      <PageHeader
        title="Icons"
        description={`Browse all ${ICON_CATALOG.length} original geometric SVG icons shipped with @pelen/kit/ui. Click any tile to copy its import.`}
        actions={<Badge variant="secondary">{filtered().length} shown</Badge>}
      />

      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="relative max-w-sm flex-1">
          <IconSearch size={15} class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query()}
            onInput={e => setQuery(e.currentTarget.value)}
            placeholder="Search icons by name or tag..."
            class="pl-9"
            aria-label="Search icons"
          />
        </div>
        <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter icons by category">
          <For each={CATEGORIES}>
            {cat => (
              <Button
                size="sm"
                variant={category() === cat ? "default" : "outline"}
                aria-pressed={category() === cat}
                onClick={() => setCategory(cat)}
                class="capitalize"
              >
                {cat}
              </Button>
            )}
          </For>
        </div>
      </div>

      <Show
        when={filtered().length > 0}
        fallback={
          <EmptyState
            icon={<IconSearch size={20} />}
            title="No matching icons"
            description="Try a different keyword or reset the category filter."
            action={
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setCategory("all");
                }}
              >
                Reset filters
              </Button>
            }
          />
        }
      >
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          <For each={filtered()}>
            {item => (
              <button
                type="button"
                onClick={() => void copyImport(item)}
                class="group flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-border bg-card p-4 text-center transition-colors hover:border-primary/60 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span class="grid size-10 place-items-center rounded-lg bg-muted/60 text-foreground transition-colors group-hover:bg-primary/15 group-hover:text-primary">
                  <Dynamic component={item.component} size={20} />
                </span>
                <span class="w-full truncate font-mono text-xs font-medium text-foreground">
                  {item.name}
                </span>
                <span class="text-[11px] capitalize text-muted-foreground">{item.category}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
