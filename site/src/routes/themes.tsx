import { CHART_TOKENS, SEMANTIC_TOKENS, THEMES, getTheme, setTheme, subscribeTheme } from "pelen/themes";
import { Badge, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "pelen/ui";
import { createSignal, For, onCleanup, onMount } from "solid-js";
import markdown from "../../content/themes.md?raw";
import { DocPage } from "../docs/doc-page";

const tokens = [...SEMANTIC_TOKENS, ...CHART_TOKENS];
function readTokens() {
  const style = getComputedStyle(document.documentElement);
  return tokens.map(token => ({ token, value: style.getPropertyValue("--" + token).trim() }));
}

export function Themes() {
  const [theme, updateTheme] = createSignal(getTheme());
  const [values, setValues] = createSignal(readTokens());
  onMount(() => {
    const update = () => { updateTheme(getTheme()); setValues(readTokens()); };
    const unsubscribe = subscribeTheme(update);
    update();
    onCleanup(unsubscribe);
  });
  return <DocPage markdown={markdown} docPath="docs/themes.md" eyebrow="Entry Point · pelen/themes">
    <section class="grid gap-5">
      <div class="grid gap-3 sm:grid-cols-3">
        <For each={THEMES}>{item => <Button variant="outline" class="h-auto flex-col items-start gap-3 p-4" aria-pressed={theme().resolved === item.id} onClick={() => setTheme(item.id)}>
          <span class="flex w-full items-center justify-between gap-2"><span>{item.label}</span>{theme().resolved === item.id && <Badge variant="success">Active</Badge>}</span>
          <span class="flex w-full gap-2"><For each={item.swatches}>{color => <span class="h-10 flex-1 rounded border border-border" style={{ background: color }} />}</For></span>
        </Button>}</For>
      </div>
      <h2 class="text-xl font-semibold">Live CSS tokens · {theme().resolved}</h2>
      <Table><TableHeader><TableRow><TableHead>Token</TableHead><TableHead>Computed value</TableHead><TableHead>Swatch</TableHead></TableRow></TableHeader>
        <TableBody><For each={values()}>{entry => <TableRow><TableCell><code>--{entry.token}</code></TableCell><TableCell class="font-mono">{entry.value}</TableCell><TableCell><span class="block h-6 w-12 rounded border border-border" style={{ background: entry.value }} /></TableCell></TableRow>}</For></TableBody>
      </Table>
    </section>
  </DocPage>;
}
