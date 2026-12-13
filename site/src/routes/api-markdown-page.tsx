import { Button, EmptyState } from "@pelen/kit/ui";
import { createResource, Match, Switch, type JSX } from "solid-js";
import { DocPage } from "../docs/doc-page.js";
import { useScrollToHash } from "../docs/use-scroll-to-hash.js";
import { NotFound } from "./not-found.js";

export interface ApiMarkdownPageProps {
  /** Generated page slug (`index` for the overview); changing it loads the new page. */
  slug: string;
  /** Raw Markdown path for "Copy Markdown", e.g. `docs/api/chat.md`. */
  docPath: string;
  eyebrow: string;
  /** Lazily loads the page's Markdown chunk; `undefined` means no such page. */
  load: (slug: string) => Promise<string | undefined>;
  /** Recovery action for a failed chunk (a new deploy usually renamed it); defaults to a full page reload. */
  reload?: () => void;
}

/**
 * One lazily loaded API reference page. Renders from the resource state, never from its last value, so a slug change
 * shows the loading state instead of the previous page and a failed chunk shows an error instead of a stale page.
 */
export function ApiMarkdownPage(props: ApiMarkdownPageProps): JSX.Element {
  const [markdown] = createResource(() => props.slug, (slug) => props.load(slug));
  // Reading an errored resource throws, so only read it once it is ready.
  const ready = () => (markdown.state === "ready" ? markdown() : undefined);
  useScrollToHash(ready);
  return (
    <Switch fallback={<p class="text-sm text-muted-foreground">Loading API reference…</p>}>
      <Match when={markdown.state === "errored"}>
        <EmptyState
          role="alert"
          class="min-h-80"
          title="Could not load this API reference page"
          description="The page may have been updated since this tab was opened. Reload to fetch the latest version."
          action={<Button onClick={() => (props.reload ?? (() => window.location.reload()))()}>Reload page</Button>}
        />
      </Match>
      <Match when={markdown.state === "ready" && ready() === undefined}>
        <NotFound />
      </Match>
      <Match when={ready()}>
        {(md) => <DocPage markdown={md()} docPath={props.docPath} eyebrow={props.eyebrow} />}
      </Match>
    </Switch>
  );
}
