import { PageHeader } from "@pelen/kit/ui";
import { Show, type JSX } from "solid-js";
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
  /** Interactive content rendered between the header and the prose. */
  children?: JSX.Element;
}

/** Standard docs page: header with Markdown actions, optional live content, then prose. */
export function DocPage(props: DocPageProps): JSX.Element {
  const doc = () => splitDoc(props.markdown);
  return (
    <article class="flex flex-col gap-10">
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
