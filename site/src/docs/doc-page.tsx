import { A } from "@solidjs/router";
import { buttonVariants, PageHeader } from "@pelen/kit/ui";
import { For, Show, type JSX } from "solid-js";
import { apiSpecifier } from "../registry/api.js";
import { CopyMarkdownButton } from "./copy-markdown-button.js";
import { DocProse, InlineMarkdown, splitDoc } from "./doc-prose.js";

export interface DocPageProps {
  /** Raw Markdown of the page (title + summary feed the header). */
  markdown: string;
  /** Raw Markdown path under the site base for "Copy Markdown", e.g. `docs/ai.md`. */
  docPath: string;
  /** Small label above the title, e.g. "Entry Point". */
  eyebrow?: string;
  /** Extra header actions rendered next to the Markdown buttons. */
  actions?: JSX.Element;
  /** Generated API reference slugs linked from the header, e.g. `"chat"` or `["chat", "chat-server"]`. */
  api?: string | readonly string[];
  /** Interactive content rendered between the header and the prose. */
  children?: JSX.Element;
}

/** Standard docs page: header with Markdown actions, optional live content, then prose. */
export function DocPage(props: DocPageProps): JSX.Element {
  const doc = () => splitDoc(props.markdown);
  const apiSlugs = () => (props.api === undefined ? [] : typeof props.api === "string" ? [props.api] : [...props.api]);
  return (
    <article class="flex min-w-0 flex-col gap-10">
      <div class="flex flex-col gap-3">
        <Show when={props.eyebrow}>
          <span class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{props.eyebrow}</span>
        </Show>
        <PageHeader
          class="items-start gap-4 [&_h1]:text-3xl [&_h1]:font-bold [&_h1]:tracking-tight md:[&_h1]:text-4xl"
          title={<InlineMarkdown markdown={doc().title} />}
          description={
            doc().summary ? (
              <InlineMarkdown markdown={doc().summary} class="text-base leading-relaxed" />
            ) : undefined
          }
          actions={
            <div class="flex flex-wrap items-center gap-2">
              <For each={apiSlugs()}>
                {(slug) => (
                  <A href={`/api/${slug}`} class={buttonVariants({ variant: "ghost", size: "sm" })}>
                    {apiSlugs().length === 1 ? "API reference →" : `${apiSpecifier(slug) ?? slug} API →`}
                  </A>
                )}
              </For>
              {props.actions}
              <CopyMarkdownButton docPath={props.docPath} />
            </div>
          }
        />
      </div>
      {props.children}
      <DocProse markdown={doc().body} />
    </article>
  );
}
