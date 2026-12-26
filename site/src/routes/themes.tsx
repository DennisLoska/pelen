import {
  CHART_TOKENS,
  SEMANTIC_TOKENS,
  SYNTAX_TOKENS,
  THEMES,
  getTheme,
  setTheme,
  subscribeTheme,
  type ThemeGroup,
} from "@pelen/kit/themes";
import {
  Badge,
  Button,
  CodeBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@pelen/kit/ui";
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import markdown from "../../content/themes.md?raw";
import { DocPage } from "../docs/doc-page";

type SchemeFilter = "all" | "dark" | "light";
type GroupFilter = "all" | ThemeGroup;

const GROUP_OPTIONS: readonly { id: GroupFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "core", label: "Core" },
  { id: "omarchy", label: "Omarchy" },
  { id: "editorial", label: "Editorial" },
];

const darkCount = THEMES.filter((t) => t.scheme === "dark").length;
const lightCount = THEMES.filter((t) => t.scheme === "light").length;

const groupCounts = new Map<GroupFilter, number>([
  ["all", THEMES.length],
  ["core", THEMES.filter((t) => t.group === "core").length],
  ["omarchy", THEMES.filter((t) => t.group === "omarchy").length],
  ["editorial", THEMES.filter((t) => t.group === "editorial").length],
]);

const SYNTAX_PREVIEW_CODE = `// Live --syn-* preview: switch any theme above to re-color instantly
import { defineAgent, pelen, anthropic } from "@pelen/kit/ai";

interface RouteSummary {
  provider: string;
  latencyMs: number;
}

const assistant = defineAgent({
  name: "studio-helper",
  systemPrompt: "Answer clearly and concisely.",
  maxToolSteps: 4,
});

export async function summarize(count = 3): Promise<RouteSummary> {
  const router = pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build();
  const res = await router.complete({ messages: [{ role: "user", content: \`Top \${count}\` }] });
  return { provider: res.route.provider, latencyMs: 142 };
}`;

const tokens = [
  ...SEMANTIC_TOKENS,
  ...CHART_TOKENS,
  ...SYNTAX_TOKENS.map((t) => `syn-${t}`),
];

function readTokens() {
  const style = getComputedStyle(document.documentElement);
  return tokens.map((token) => ({
    token,
    value: style.getPropertyValue("--" + token).trim(),
  }));
}

export function Themes() {
  const [theme, updateTheme] = createSignal(getTheme());
  const [values, setValues] = createSignal(readTokens());
  const [groupFilter, setGroupFilter] = createSignal<GroupFilter>("all");
  const [schemeFilter, setSchemeFilter] = createSignal<SchemeFilter>("all");

  const filteredThemes = createMemo(() =>
    THEMES.filter((t) => {
      if (groupFilter() !== "all" && t.group !== groupFilter()) return false;
      if (schemeFilter() !== "all" && t.scheme !== schemeFilter()) return false;
      return true;
    }),
  );

  onMount(() => {
    const update = () => {
      updateTheme(getTheme());
      setValues(readTokens());
    };
    const unsubscribe = subscribeTheme(update);
    update();
    onCleanup(unsubscribe);
  });

  return (
    <DocPage markdown={markdown} docPath="docs/themes.md" api="themes" eyebrow="Reference · @pelen/kit/themes" wide>
      <section class="grid gap-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Filter themes by group">
            <For each={GROUP_OPTIONS}>
              {(option) => (
                <Button
                  variant={groupFilter() === option.id ? "default" : "outline"}
                  size="sm"
                  aria-pressed={groupFilter() === option.id}
                  onClick={() => setGroupFilter(option.id)}
                >
                  {option.label} ({groupCounts.get(option.id) ?? 0})
                </Button>
              )}
            </For>
          </div>
          <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Filter themes by color scheme">
            <Button
              variant={schemeFilter() === "all" ? "default" : "outline"}
              size="sm"
              aria-pressed={schemeFilter() === "all"}
              onClick={() => setSchemeFilter("all")}
            >
              All ({THEMES.length})
            </Button>
            <Button
              variant={schemeFilter() === "dark" ? "default" : "outline"}
              size="sm"
              aria-pressed={schemeFilter() === "dark"}
              onClick={() => setSchemeFilter("dark")}
            >
              Dark ({darkCount})
            </Button>
            <Button
              variant={schemeFilter() === "light" ? "default" : "outline"}
              size="sm"
              aria-pressed={schemeFilter() === "light"}
              onClick={() => setSchemeFilter("light")}
            >
              Light ({lightCount})
            </Button>
          </div>
        </div>

        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <For each={filteredThemes()}>
            {(item) => (
              <Button
                variant="outline"
                class="h-auto flex-col items-start gap-2.5 p-3.5 text-left"
                aria-pressed={theme().resolved === item.id}
                onClick={() => setTheme(item.id)}
              >
                <span class="flex w-full items-center justify-between gap-2">
                  <span class="truncate font-semibold">{item.label}</span>
                  {theme().resolved === item.id && <Badge variant="success">Active</Badge>}
                </span>
                <Show when={item.description}>
                  <span class="line-clamp-2 text-xs font-normal text-muted-foreground">{item.description}</span>
                </Show>
                <span class="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary">{item.scheme}</Badge>
                  {item.group && <Badge variant="secondary">{item.group}</Badge>}
                </span>
                <span class="flex w-full gap-1.5">
                  <For each={item.swatches}>
                    {(color) => (
                      <span
                        class="h-7 flex-1 rounded border border-border"
                        style={{ background: color }}
                      />
                    )}
                  </For>
                </span>
              </Button>
            )}
          </For>
        </div>

        <div class="grid gap-3">
          <h2 class="text-xl font-semibold">Live syntax tokens · {theme().resolved}</h2>
          <CodeBlock
            code={SYNTAX_PREVIEW_CODE}
            language="ts"
            filename="agent-preview.ts"
            showLineNumbers
          />
        </div>

        <details class="rounded-xl border border-border bg-card/40">
          <summary class="cursor-pointer px-4 py-3 text-sm font-semibold text-foreground">
            Inspect all {values().length} live CSS tokens for {theme().resolved}
          </summary>
          <div class="border-t border-border p-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Token</TableHead>
                  <TableHead>Computed value</TableHead>
                  <TableHead>Swatch</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={values()}>
                  {(entry) => (
                    <TableRow>
                      <TableCell>
                        <code>--{entry.token}</code>
                      </TableCell>
                      <TableCell class="font-mono text-xs">{entry.value}</TableCell>
                      <TableCell>
                        <span
                          class="block h-5 w-10 rounded border border-border"
                          style={{ background: entry.value }}
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </For>
              </TableBody>
            </Table>
          </div>
        </details>
      </section>
    </DocPage>
  );
}
