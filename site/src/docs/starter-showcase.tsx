import {
  cn,
  IconMessage,
  IconMoon,
  IconSliders,
  IconSparkles,
  IconSun,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@pelen/kit/ui";
import { createSignal, For, onCleanup, onMount, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { assetUrl } from "../lib/site.js";

export interface StarterShowcaseProps {
  class?: string;
}

const VIEWS = [
  {
    id: "home",
    label: "Hello World",
    icon: IconSparkles,
    darkSrc: "images/starter/starter-home-dark.png",
    lightSrc: "images/starter/starter-home-light.png",
    alt: "Pelen starter app Hello World view with themed AppShell sidebar, quick actions, and floating chat launcher",
    caption: "Themed AppShell, navigation, quick actions, and floating chat launcher ready out of the box.",
  },
  {
    id: "chat",
    label: "Chat + History",
    icon: IconMessage,
    darkSrc: "images/starter/starter-chat-dark.png",
    lightSrc: "images/starter/starter-chat-light.png",
    alt: "Pelen starter app streaming Chat view with expandable session history sidebar, markdown replies, token usage badges, and file upload composer",
    caption: "Full-height streaming chat with collapsible session history, token usage pills, and multimodal file uploads.",
  },
  {
    id: "settings",
    label: "Fallback Ladder",
    icon: IconSliders,
    darkSrc: "images/starter/starter-settings-dark.png",
    lightSrc: "images/starter/starter-settings-light.png",
    alt: "Pelen starter app Settings view showing the active model and single-row draggable fallback ladder cards for OpenAI, Anthropic, and Gemini",
    caption: "Inspect active routing, check provider readiness, and drag single-row fallback ladder cards to reorder routes live.",
  },
] as const;

function readDocumentDark(): boolean {
  if (typeof document === "undefined") return true;
  return document.documentElement.classList.contains("dark");
}

function readDocumentTheme(): string | null {
  if (typeof document === "undefined") return null;
  return document.documentElement.getAttribute("data-theme");
}

/** Interactive theme-aware showcase of the Basho-style starter app screenshots. */
export function StarterShowcase(props: StarterShowcaseProps): JSX.Element {
  const [schemeOverride, setSchemeOverride] = createSignal<"dark" | "light" | null>(null);
  const [docDark, setDocDark] = createSignal(readDocumentDark());

  onMount(() => {
    let prevDark = readDocumentDark();
    let prevTheme = readDocumentTheme();
    setDocDark(prevDark);
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      const nextDark = readDocumentDark();
      const nextTheme = readDocumentTheme();
      if (nextDark !== prevDark || nextTheme !== prevTheme) {
        prevDark = nextDark;
        prevTheme = nextTheme;
        setDocDark(nextDark);
        setSchemeOverride(null);
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
    onCleanup(() => observer.disconnect());
  });

  const isDark = () => {
    const override = schemeOverride();
    return override !== null ? override === "dark" : docDark();
  };

  return (
    <div class={cn("min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-sm", props.class)}>
      <Tabs defaultValue="settings" class="gap-0">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/70 px-3 py-2">
          <TabsList class="min-w-0 max-w-full self-center flex-wrap h-auto gap-1 rounded-none bg-transparent p-0">
            <For each={VIEWS}>
              {(view) => (
                <TabsTrigger value={view.id} class="min-h-8 gap-1.5 px-2.5 text-xs">
                  <Dynamic component={view.icon} size={14} />
                  <span>{view.label}</span>
                </TabsTrigger>
              )}
            </For>
          </TabsList>

          <div
            class="inline-flex shrink-0 items-center rounded-md border border-border bg-background p-0.5 text-xs"
            role="group"
            aria-label="Preview color scheme"
          >
            <button
              type="button"
              onClick={() => setSchemeOverride("dark")}
              aria-pressed={isDark()}
              class={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 font-medium transition-colors max-md:min-h-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 motion-reduce:transition-none",
                isDark()
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <IconMoon size={12} />
              <span>Dark</span>
            </button>
            <button
              type="button"
              onClick={() => setSchemeOverride("light")}
              aria-pressed={!isDark()}
              class={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 font-medium transition-colors max-md:min-h-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 motion-reduce:transition-none",
                !isDark()
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <IconSun size={12} />
              <span>Light</span>
            </button>
          </div>
        </div>

        <For each={VIEWS}>
          {(view) => (
            <TabsContent value={view.id} class="mt-0">
              <div class="bg-background">
                <img
                  src={assetUrl(isDark() ? view.darkSrc : view.lightSrc)}
                  alt={view.alt}
                  width={1360}
                  height={840}
                  loading={view.id === "settings" ? "eager" : "lazy"}
                  decoding="async"
                  class="block w-full border-0"
                />
              </div>
              <p class="border-t border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
                {view.caption}
              </p>
            </TabsContent>
          )}
        </For>
      </Tabs>
    </div>
  );
}
