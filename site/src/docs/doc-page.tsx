import { A } from "@solidjs/router";
import { buttonVariants, cn, PageHeader } from "@pelen/kit/ui";
import { createMemo, For, Show, type Accessor, type JSX } from "solid-js";
import { apiSpecifier } from "../registry/api.js";
import { CopyMarkdownButton } from "./copy-markdown-button.js";
import { DocProse, extractHeadings, InlineMarkdown, splitDoc } from "./doc-prose.js";
import { useActiveHeading } from "./use-active-heading.js";
import { useScrollToHash } from "./use-scroll-to-hash.js";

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
  /** Use full container width for showcase pages (components, themes, icons, eval, system). */
  wide?: boolean;
  /** Hide the sticky right-hand "On this page" table of contents. */
  hideToc?: boolean;
  /** Interactive content rendered between the header and the prose. */
  children?: JSX.Element;
  /** Optional custom body renderer replacing the default `<DocProse>` (and its `wide` prose width) while keeping the header and TOC derived from `markdown`. */
  renderBody?: (body: Accessor<string>) => JSX.Element;
}

/** Standard docs page: header with Markdown actions, optional live content, prose, and sticky TOC. */
export function DocPage(props: DocPageProps): JSX.Element {
  const doc = createMemo(() => splitDoc(props.markdown));
  const apiSlugs = () => (props.api === undefined ? [] : typeof props.api === "string" ? [props.api] : [...props.api]);
  const headings = createMemo(() => extractHeadings(doc().body));
  const showToc = () => !props.wide && !props.hideToc && headings().length >= 3;
  let tocRef: HTMLElement | undefined;

  useScrollToHash(() => doc().body);
  const { activeId, selectHeading } = useActiveHeading({
    headings,
    enabled: showToc,
    tocRef: () => tocRef,
  });

  return (
    <div
      class={
        props.wide
          ? "flex min-w-0 flex-col gap-10"
          : showToc()
            ? "doc-shell doc-shell--with-toc"
            : "doc-shell doc-shell--centered"
      }
    >
      <article class="flex min-w-0 flex-col gap-9">
        <div class="flex flex-col gap-3">
          <Show when={props.eyebrow}>
            <span class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{props.eyebrow}</span>
          </Show>
          <PageHeader
            class="flex-col items-start gap-4 sm:flex-col sm:items-start sm:justify-start [&_h1]:text-3xl [&_h1]:font-bold [&_h1]:tracking-tight md:[&_h1]:text-4xl [&>div:first-child]:max-w-[65ch] [&>div:last-child]:min-w-0 [&>div:last-child]:shrink"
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
        <Show
          when={props.renderBody}
          fallback={<DocProse markdown={doc().body} class={props.wide ? "max-w-[52rem]" : undefined} />}
        >
          {(render) => render()(() => doc().body)}
        </Show>
      </article>
      <Show when={showToc()}>
        <aside
          ref={(el) => {
            tocRef = el;
          }}
          class="doc-toc"
          aria-label="On this page"
        >
          <p class="doc-toc-title">On this page</p>
          <ul class="doc-toc-list">
            <For each={headings()}>
              {(heading) => {
                const isActive = () => activeId() === heading.id;
                return (
                  <li>
                    <a
                      href={`#${heading.id}`}
                      aria-current={isActive() ? "location" : undefined}
                      class={cn(
                        "doc-toc-link",
                        heading.depth === 3 && "doc-toc-link--sub",
                        isActive() && "doc-toc-link--active",
                      )}
                      onClick={(event) => {
                        if (
                          event.defaultPrevented ||
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey
                        ) {
                          return;
                        }
                        selectHeading(heading.id);
                      }}
                    >
                      {heading.text}
                    </a>
                  </li>
                );
              }}
            </For>
          </ul>
        </aside>
      </Show>
    </div>
  );
}
