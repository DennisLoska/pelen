import { Marked, type Tokens } from "marked";
import { tokenizeCode } from "@pelen/kit/chat";
import { cn } from "@pelen/kit/ui";
import { createEffect, createMemo, type JSX } from "solid-js";
import { assetUrl, createCopyFeedback, ROUTER_BASE } from "../lib/site.js";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Exactly one HTML comment: no `-->` inside, so `<!-- a --><b>x</b><!-- b -->` does not match. */
const HTML_COMMENT_ONLY = /^<!--(?:(?!-->)[\s\S])*-->$/;

/** Leading YAML frontmatter block (`---\nkey: value\n---`) at the start of a Markdown document. */
const YAML_FRONTMATTER = /^---\r?\n(?:[A-Za-z0-9_-]+:[^\r\n]*\r?\n(?:[ \t][^\r\n]*\r?\n)*)+---(?:\r?\n|$)/;

/** Removes leading YAML frontmatter so Markdown renderers do not misparse it as a Setext heading. */
export function stripFrontmatter(markdown: string): string {
  return markdown.replace(YAML_FRONTMATTER, "");
}

/** Escapes text for safe interpolation into HTML text and attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

/** GitHub-style heading slug used for in-page anchors. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]*>/g, "")
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

interface ResolvedHref {
  href: string;
  /** `true` for links the SPA router must not intercept (other origins and raw files). */
  external: boolean;
  newTab: boolean;
}

/**
 * Maps a Markdown link target to a safe href, or `null` to render the link text only.
 * Docs Markdown links to sibling `.md` files (so the raw files work for LLMs); in the SPA
 * those become client-side routes. Anything outside a small allowlist is dropped.
 */
export function resolveDocHref(raw: string, idPrefix?: string): ResolvedHref | null {
  const href = raw.trim();
  if (/^(https?:)?\/\//i.test(href) || /^mailto:/i.test(href)) {
    return /^mailto:/i.test(href) ? { href, external: true, newTab: false } : { href, external: true, newTab: true };
  }
  if (/^#[\w-]*$/.test(href)) {
    const normalizedPrefix = idPrefix ? slugify(idPrefix) : "";
    if (normalizedPrefix && href.length > 1) {
      return { href: `#${normalizedPrefix}-${href.slice(1)}`, external: false, newTab: false };
    }
    return { href, external: false, newTab: false };
  }
  const doc = /^(?:\.\/)?([\w-]+)\.md(#[\w-]*)?$/.exec(href);
  if (doc) {
    const slug = doc[1] === "index" ? "" : doc[1];
    return { href: `${ROUTER_BASE}/${slug}${doc[2] ?? ""}`, external: false, newTab: false };
  }
  const file = /^(?:\.\.\/|\/)?(llms(?:-full)?\.txt|skills\/[\w-]+\.md|docs\/[\w/-]+\.md)$/.exec(href);
  if (file?.[1]) return { href: assetUrl(file[1]), external: true, newTab: true };
  if (/^\/[\w/-]*(#[\w-]*)?$/.test(href)) return { href: `${ROUTER_BASE}${href}`, external: false, newTab: false };
  return null;
}

/** Resolves a safe image source (HTTPS URLs or local site `/images/...` assets). */
export function resolveDocImageSrc(raw: string): string | null {
  const href = raw.trim();
  if (/^https:\/\//i.test(href)) return href;
  if (/^\/images\/[\w./-]+$/.test(href) && !href.includes("..")) {
    return assetUrl(href.slice(1));
  }
  return null;
}

export interface RenderMarkdownOptions {
  /** Optional prefix prepended to heading IDs and internal fragment links so multiple documents on one page do not collide. */
  idPrefix?: string;
  /** Unprefixed heading slugs already claimed by earlier `<DocProse>` blocks on the same page. */
  usedIds?: ReadonlySet<string>;
}

export interface DocHeading {
  id: string;
  text: string;
  depth: 2 | 3;
}

function nextHeadingId(text: string, usedIds: Set<string>, prefix: string): string {
  const base = slugify(text) || "section";
  let slug = base;
  let suffix = 2;
  while (usedIds.has(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(slug);
  return `${prefix}${slug}`;
}

/** Extracts `h2` and `h3` headings with IDs matching `renderMarkdown` for the in-page table of contents. */
export function extractHeadings(markdown: string, options?: RenderMarkdownOptions): DocHeading[] {
  const normalizedPrefix = options?.idPrefix ? slugify(options.idPrefix) : "";
  const prefix = normalizedPrefix ? `${normalizedPrefix}-` : "";
  const usedIds = new Set<string>();
  const headings: DocHeading[] = [];
  const lexer = new Marked({ gfm: true, async: false });
  for (const token of lexer.lexer(stripFrontmatter(markdown))) {
    if (token.type !== "heading") continue;
    const h = token as Tokens.Heading;
    const id = nextHeadingId(h.text, usedIds, prefix);
    if (h.depth === 2 || h.depth === 3) {
      headings.push({ id, text: plainInline(h.text), depth: h.depth });
    }
  }
  return headings;
}

/** Collects all unprefixed heading slugs (`h1`..`h6`) used when rendering `markdown`, matching `createDocMarked`. */
export function collectHeadingSlugs(markdown: string): Set<string> {
  const usedIds = new Set<string>();
  const lexer = new Marked({ gfm: true, async: false });
  for (const token of lexer.lexer(stripFrontmatter(markdown))) {
    if (token.type !== "heading") continue;
    nextHeadingId((token as Tokens.Heading).text, usedIds, "");
  }
  return usedIds;
}

function createDocMarked(options?: RenderMarkdownOptions): Marked {
  const normalizedPrefix = options?.idPrefix ? slugify(options.idPrefix) : "";
  const prefix = normalizedPrefix ? `${normalizedPrefix}-` : "";
  const usedIds = new Set<string>(options?.usedIds);

  return new Marked({
    gfm: true,
    async: false,
    renderer: {
      // Docs are trusted repo content, but raw HTML is still never interpreted. A token that is
      // only one HTML comment (e.g. a `docs-check-ignore` marker) is a source note: render nothing.
      html(token: Tokens.HTML | Tokens.Tag): string {
        if (HTML_COMMENT_ONLY.test(token.text.trim())) return "";
        return escapeHtml(token.text);
      },
      heading(token: Tokens.Heading): string {
        const inner = this.parser.parseInline(token.tokens);
        const id = nextHeadingId(token.text, usedIds, prefix);
        if (token.depth === 1) return `<h1 id="${id}">${inner}</h1>\n`;
        // Trailing anchor keeps heading text flush with body copy instead of reserving a phantom left gutter.
        return `<h${token.depth} id="${id}">${inner}<a class="doc-anchor" href="#${id}" aria-label="Link to ${escapeHtml(plainInline(token.text))}">#</a></h${token.depth}>\n`;
      },
      link(token: Tokens.Link): string {
        const text = this.parser.parseInline(token.tokens);
        const resolved = resolveDocHref(token.href, options?.idPrefix);
        if (!resolved) return `<span>${text}</span>`;
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : "";
        const rel = resolved.external ? ` rel="external noopener noreferrer"` : "";
        const target = resolved.newTab ? ` target="_blank"` : "";
        return `<a href="${escapeHtml(resolved.href)}"${title}${rel}${target}>${text}</a>`;
      },
      image(token: Tokens.Image): string {
        const resolved = resolveDocImageSrc(token.href);
        if (!resolved) return escapeHtml(token.text);
        return `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(token.text)}" loading="lazy" />`;
      },
      code(token: Tokens.Code): string {
        const lang = (token.lang ?? "").match(/^[\w-]+/)?.[0] ?? "";
        const body = token.escaped
          ? token.text
          : tokenizeCode(token.text, lang || undefined)
              .map(
                (tok) =>
                  `<span class="syn-${tok.type}" data-token="${tok.type}">${escapeHtml(tok.value)}</span>`,
              )
              .join("");
        const label = lang ? ` data-lang="${lang}"` : "";
        return `<pre${label}><code${lang ? ` class="language-${lang}"` : ""}>${body}</code></pre>\n`;
      },
      table(token: Tokens.Table): string {
        const cell = (c: Tokens.TableCell, tag: "th" | "td") => {
          const align = c.align ? ` style="text-align:${c.align}"` : "";
          return `<${tag}${align}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        };
        const head = `<tr>${token.header.map((c) => cell(c, "th")).join("")}</tr>`;
        const rows = token.rows.map((row) => `<tr>${row.map((c) => cell(c, "td")).join("")}</tr>`).join("");
        return `<div class="doc-table"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });
}

/** Renders trusted repository Markdown to HTML with raw HTML escaped, links allowlisted, and unique heading IDs. */
export function renderMarkdown(markdown: string, options?: RenderMarkdownOptions): string {
  return createDocMarked(options).parse(stripFrontmatter(markdown)) as string;
}

/** Renders one line of trusted repository Markdown as inline HTML (no block wrappers), with raw HTML escaped and links allowlisted. */
export function renderInlineMarkdown(markdown: string, options?: RenderMarkdownOptions): string {
  return createDocMarked(options).parseInline(markdown) as string;
}

export interface InlineMarkdownProps {
  /** Single-line Markdown source (trusted repo content). */
  markdown: string;
  class?: string;
}

/** Inline Markdown span for titles and summaries (code, emphasis, allowlisted links). */
export function InlineMarkdown(props: InlineMarkdownProps): JSX.Element {
  const html = createMemo(() => renderInlineMarkdown(props.markdown));
  return <span class={cn("doc-inline", props.class)} innerHTML={html()} />;
}

/** Splits a docs page into its `# ` title, first paragraph summary, and the remaining body. */
export function splitDoc(markdown: string): { title: string; summary: string; body: string } {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const titleIndex = lines.findIndex((line) => line.startsWith("# "));
  const title = titleIndex >= 0 ? (lines[titleIndex] ?? "").slice(2).trim() : "";
  let index = titleIndex + 1;
  while (index < lines.length && (lines[index] ?? "").trim() === "") index++;
  const summaryLines: string[] = [];
  while (index < lines.length && (lines[index] ?? "").trim() !== "" && !/^(#|```|\||[-*] |>)/.test((lines[index] ?? "").trim())) {
    summaryLines.push((lines[index] ?? "").trim());
    index++;
  }
  return { title, summary: summaryLines.join(" "), body: lines.slice(index).join("\n").trim() };
}

/**
 * Splits a Markdown body right after the given `## <heading>` section (immediately before the
 * next top-level `h2` heading, parsed with `marked` so CommonMark edge cases match `extractHeadings`).
 * Falls back to `{ before: clean.trim(), after: "" }` when the heading is absent or is already the final section.
 */
export function splitAfterH2Section(body: string, heading: string): { before: string; after: string } {
  const clean = stripFrontmatter(body);
  const target = plainInline(heading).toLowerCase();
  const tokens = new Marked({ gfm: true, async: false }).lexer(clean);
  let foundTarget = false;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type !== "heading" || (token as Tokens.Heading).depth !== 2) continue;
    const h = token as Tokens.Heading;
    if (!foundTarget) {
      if (plainInline(h.text).toLowerCase() === target) {
        foundTarget = true;
      }
    } else {
      return {
        before: tokens
          .slice(0, i)
          .map((t) => t.raw)
          .join("")
          .replace(/^\n+|\n+$/g, ""),
        after: tokens
          .slice(i)
          .map((t) => t.raw)
          .join("")
          .replace(/^\n+|\n+$/g, ""),
      };
    }
  }

  return { before: clean.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, ""), after: "" };
}

/** Strips Markdown inline syntax for plain-text contexts while preserving code spans (such as `SCREAMING_SNAKE_CASE` symbols). */
export function plainInline(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .split(/(`[^`]+`)/g)
    .map((segment) =>
      segment.startsWith("`") && segment.endsWith("`")
        ? segment.slice(1, -1)
        : segment.replace(/[*_]/g, ""),
    )
    .join("")
    .trim();
}

export interface DocProseProps {
  /** Markdown source (trusted repo content). */
  markdown: string;
  /** Optional prefix prepended to heading IDs and fragment links to keep IDs unique across multiple instances. */
  idPrefix?: string;
  /** Unprefixed heading slugs already claimed by earlier `<DocProse>` blocks on the same page. */
  usedIds?: ReadonlySet<string>;
  class?: string;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function createCopyButtonIcon(kind: "copy" | "check"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  if (kind === "check") {
    const polyline = document.createElementNS(SVG_NS, "polyline");
    polyline.setAttribute("points", "4.5 12.5 9.5 17.5 19.5 6.5");
    svg.append(polyline);
    return svg;
  }

  const rect = document.createElementNS(SVG_NS, "rect");
  rect.setAttribute("x", "8.5");
  rect.setAttribute("y", "8.5");
  rect.setAttribute("width", "12");
  rect.setAttribute("height", "12");
  rect.setAttribute("rx", "2");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute(
    "d",
    "M5.5 15.5H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h9a1.5 1.5 0 0 1 1.5 1.5v0.5",
  );
  svg.append(rect, path);
  return svg;
}

/** Docs typography for Markdown pages, with copy buttons on every code block. */
export function DocProse(props: DocProseProps): JSX.Element {
  const html = createMemo(() =>
    renderMarkdown(props.markdown, { idPrefix: props.idPrefix, usedIds: props.usedIds }),
  );
  let root!: HTMLDivElement;

  createEffect(() => {
    html();
    for (const pre of Array.from(root.querySelectorAll("pre"))) {
      if (pre.parentElement?.classList.contains("doc-code")) continue;
      const wrapper = document.createElement("div");
      wrapper.className = "doc-code";
      pre.replaceWith(wrapper);
      wrapper.append(pre);
      const lang = pre.dataset.lang;
      if (lang) {
        const badge = document.createElement("span");
        badge.className = "doc-code-lang";
        badge.textContent = lang;
        wrapper.append(badge);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "doc-code-copy";
      button.setAttribute("aria-label", "Copy code");
      button.append(createCopyButtonIcon("copy"));
      const feedback = createCopyFeedback(1500, (copied) => {
        button.setAttribute("aria-label", copied ? "Copied" : "Copy code");
        button.replaceChildren(createCopyButtonIcon(copied ? "check" : "copy"));
      });
      button.addEventListener("click", () => {
        void feedback.copy(pre.textContent ?? "", "Code copied");
      });
      wrapper.append(button);
    }
  });

  return <div ref={(el) => { root = el; }} class={cn("doc-prose", props.class)} innerHTML={html()} />;
}
