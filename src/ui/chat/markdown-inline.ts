import { safeMediaUrl } from "../../chat/index.js";
import { matchAngleAutolink, matchBareAutolink, matchEntity } from "./markdown-autolink.js";

const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "mailto:"]);
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
export const MAX_DEPTH = 8;

/**
 * Returns the trimmed `href` when it is an absolute `http:`, `https:` or
 * `mailto:` URL, otherwise `null`. Rejects `javascript:`, `data:`, `vbscript:`,
 * relative URLs and anything containing control characters.
 *
 * @param href - Link target to validate.
 * @returns The trimmed `href` when it is safe to render as a link, otherwise `null`.
 * @example
 * ```ts
 * import { safeHref } from "@pelen/kit/ui";
 *
 * safeHref(" https://example.com/docs "); // "https://example.com/docs"
 * safeHref("javascript:alert(1)"); // null
 * ```
 */
export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (trimmed.length === 0 || CONTROL_CHARS.test(trimmed)) {
    return null;
  }
  try {
    return SAFE_PROTOCOLS.has(new URL(trimmed).protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "del"; children: Inline[] }
  | { type: "link"; href: string; title?: string | undefined; children: Inline[] }
  | { type: "image"; src: string; alt: string; title?: string | undefined }
  | { type: "video"; src: string; label: string; poster?: string | undefined }
  | { type: "footnote"; label: string };

/** Where a reference link such as `[a][b]` leads. */
export interface LinkTarget {
  url: string;
  title: string | undefined;
}

/** What the definitions of a document add to a line of it. */
export interface InlineRefs {
  links: ReadonlyMap<string, LinkTarget>;
  footnotes: ReadonlySet<string>;
}

const NO_REFS: InlineRefs = { links: new Map(), footnotes: new Set() };
const MAX_LABEL = 999;
const ASCII_PUNCTUATION_RE = /[!-/:-@[-`{-~]/;
const SPACE_RE = /\s/;
const PUNCTUATION_RE = /[\p{P}\p{S}]/u;
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// Full-width punctuation ends a Chinese or Japanese phrase with no space around the emphasis.
const CJK_PUNCTUATION_RE = /[\u3000-\u303f\uff00-\uffef]/;
const VIDEO_RE = /\.(?:mp4|m4v|webm|mov|ogv)$/i;
const IMAGE_RE = /\.(?:png|jpe?g|gif|webp|avif|svg)$/i;

/**
 * Whether the character at `index` is backslash-escaped. Escape status is a
 * local property: an odd run of backslashes right before it (`\\` always pairs).
 */
export function isEscaped(src: string, index: number): boolean {
  let count = 0;
  for (let k = index - 1; k >= 0 && src.charCodeAt(k) === 92; k -= 1) {
    count += 1;
  }
  return count % 2 === 1;
}

/** The closing quote of a link title that starts at `open`, or -1 when no title starts there. */
function titleEnd(src: string, open: number): number {
  const quote = src.charAt(open);
  let close = src.indexOf(quote, open + 1);
  while (close !== -1 && isEscaped(src, close)) close = src.indexOf(quote, close + 1);
  if (close === -1) return -1;
  let next = close + 1;
  while (SPACE_RE.test(src.charAt(next))) next += 1;
  return src.charAt(next) === ")" ? close : -1;
}

/**
 * Pairs every unescaped `openCh` with its nesting-aware `closeCh` in one pass,
 * so link and image detection stays linear even for thousands of unmatched brackets.
 * With `titles`, brackets inside the quoted title of a link destination do not count.
 */
function matchPairs(
  src: string,
  openCh: string,
  closeCh: string,
  titles = false,
): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      i += 1;
    } else if (ch === openCh) {
      stack.push(i);
    } else if (ch === closeCh) {
      const open = stack.pop();
      if (open !== undefined) {
        pairs.set(open, i);
      }
    } else if (titles && (ch === '"' || ch === "'") && SPACE_RE.test(src.charAt(i - 1))) {
      const destination = stack[stack.length - 1];
      if (destination !== undefined && src.charAt(destination - 1) === "]") {
        const end = titleEnd(src, i);
        if (end !== -1) i = end;
      }
    }
  }
  return pairs;
}

/** Resolves backslash escapes and character references. */
export function decodeText(raw: string): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw.charAt(i);
    const next = raw.charAt(i + 1);
    if (ch === "\\" && ASCII_PUNCTUATION_RE.test(next)) {
      out += next;
      i += 2;
      continue;
    }
    const entity = ch === "&" ? matchEntity(raw, i) : null;
    out += entity ? entity.text : ch;
    i = entity ? entity.end : i + 1;
  }
  return out;
}

/** The form under which a reference label is defined and looked up. */
export function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Whether the path of a URL, or a file path in its query, has this extension. */
function hasExtension(url: string, extension: RegExp): boolean {
  const hash = url.indexOf("#");
  const address = hash === -1 ? url : url.slice(0, hash);
  const query = address.indexOf("?");
  return extension.test(address) || (query !== -1 && extension.test(address.slice(0, query)));
}

function isVideo(url: string): boolean {
  return hasExtension(url, VIDEO_RE);
}

/** Whether a reference definition may point to `url`: a link, or a picture or video of this site. */
export function isUsableTarget(url: string): boolean {
  if (safeHref(url) !== null) return true;
  return ownSiteUrl(url) !== null && (isVideo(url) || hasExtension(url, IMAGE_RE));
}

/** Whether the address as written names the same site as the decoded one. */
function namesSameSite(written: string, decoded: string): boolean {
  const safe = safeMediaUrl(written, { allowBlob: false });
  return safe !== null && !safe.startsWith("/") && new URL(safe).origin === new URL(decoded).origin;
}

/** The address when it is on the page's own site, the only kind a player loads by itself. */
function ownSiteUrl(url: string): string | null {
  const safe = safeMediaUrl(url, { allowBlob: false });
  return safe?.startsWith("/") ? safe : null;
}

interface Destination {
  /** The address as written, without the title. */
  raw: string;
  url: string;
  title: string | undefined;
}

/** Splits what is between the parentheses of a link into address and title. */
function parseDestination(inside: string): Destination {
  let raw = inside.trim();
  let title: string | undefined;
  const last = raw.charAt(raw.length - 1);
  if (last === '"' || last === "'" || last === ")") {
    const quote = last === ")" ? "(" : last;
    let open = raw.lastIndexOf(quote, raw.length - 2);
    while (open > 0 && isEscaped(raw, open)) open = raw.lastIndexOf(quote, open - 1);
    if (open > 0 && SPACE_RE.test(raw.charAt(open - 1))) {
      title = decodeText(raw.slice(open + 1, -1));
      raw = raw.slice(0, open).trim();
    }
  }
  const bare = raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1) : raw;
  return { raw, url: decodeText(bare), title };
}

interface Node {
  prev: Node | null;
  next: Node | null;
  inline: Inline;
  /** Levels of nested formatting inside, including this one. */
  depth: number;
}

interface Delimiter {
  prev: Delimiter | null;
  next: Delimiter | null;
  node: Node;
  ch: string;
  /** Position in the source. */
  at: number;
  count: number;
  length: number;
  canOpen: boolean;
  canClose: boolean;
}

interface Bracket {
  node: Node;
  image: boolean;
  /** Index of the `[`. */
  open: number;
  /** The last delimiter before this bracket. */
  below: Delimiter;
}

/** The nodes of one line, in a list so that a match can wrap a range of them at once. */
class Nodes {
  readonly head: Node = { prev: null, next: null, inline: { type: "text", text: "" }, depth: 0 };
  tail: Node = this.head;

  push(inline: Inline, depth = 0): Node {
    const node: Node = { prev: this.tail, next: null, inline, depth };
    this.tail.next = node;
    this.tail = node;
    return node;
  }

  /** Removes the nodes between `from` and `to` (`null`: the end) and returns them. */
  take(from: Node, to: Node | null): Node[] {
    const taken: Node[] = [];
    for (let node = from.next; node !== null && node !== to; node = node.next) taken.push(node);
    from.next = to;
    if (to) to.prev = from;
    else this.tail = from;
    return taken;
  }

  insertAfter(before: Node, inline: Inline, depth: number): void {
    const node: Node = { prev: before, next: before.next, inline, depth };
    if (before.next) before.next.prev = node;
    else this.tail = node;
    before.next = node;
  }

  remove(node: Node): void {
    if (node.prev) node.prev.next = node.next;
    if (node.next) node.next.prev = node.prev;
    else if (node.prev) this.tail = node.prev;
  }
}

/** Merges neighboring texts and drops empty ones. */
function merge(nodes: Node[]): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = (): void => {
    if (text !== "") out.push({ type: "text", text });
    text = "";
  };
  for (const { inline } of nodes) {
    if (inline.type === "text") {
      text += inline.text;
    } else {
      flush();
      out.push(inline);
    }
  }
  flush();
  return out;
}

function textOf(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "code") return node.text;
      if (node.type === "image") return node.alt;
      if (node.type === "video") return node.label;
      if (node.type === "footnote") return "";
      return textOf(node.children);
    })
    .join("");
}

/** A link label holds no other link and no player. */
function unlinked(nodes: Inline[]): Inline[] {
  return nodes.flatMap((node): Inline[] => {
    if (node.type === "link") return unlinked(node.children);
    if (node.type === "video") return [{ type: "text", text: node.label }];
    if (node.type === "strong" || node.type === "em" || node.type === "del") {
      return [{ type: node.type, children: unlinked(node.children) }];
    }
    return [node];
  });
}

/**
 * The CommonMark delimiter algorithm: pairs `*`, `_` and `~` runs into emphasis and strikethrough.
 * `below` is the last delimiter that stays untouched. Linear, because a failed search is remembered.
 */
class Delimiters {
  /** A sentinel before the first delimiter. */
  readonly head: Delimiter;
  private tail: Delimiter;
  /** Source position of the latest wrapper that is as deep as allowed. */
  private fullAt = -1;

  constructor(private readonly nodes: Nodes) {
    this.head = {
      prev: null,
      next: null,
      node: nodes.head,
      ch: "",
      at: -1,
      count: 0,
      length: 0,
      canOpen: false,
      canClose: false,
    };
    this.tail = this.head;
  }

  get last(): Delimiter {
    return this.tail;
  }

  push(delimiter: Omit<Delimiter, "prev" | "next">): void {
    const added: Delimiter = { ...delimiter, prev: this.tail, next: null };
    this.tail.next = added;
    this.tail = added;
  }

  private remove(delimiter: Delimiter): void {
    if (delimiter.prev) delimiter.prev.next = delimiter.next;
    if (delimiter.next) delimiter.next.prev = delimiter.prev;
    else if (delimiter.prev) this.tail = delimiter.prev;
  }

  drop(below: Delimiter): void {
    below.next = null;
    this.tail = below;
  }

  process(below: Delimiter): void {
    const searched = new Map<string, number>();
    let closer = below.next;
    while (closer) {
      if (!closer.canClose) {
        closer = closer.next;
        continue;
      }
      const key = `${closer.ch}${closer.canOpen ? 1 : 0}${closer.length % 3}`;
      const floor = Math.max(below.at, searched.get(key) ?? -1);
      let opener = closer.prev;
      while (opener && opener.at > floor && !this.pairs(opener, closer)) opener = opener.prev;
      if (!opener || opener.at <= floor) {
        searched.set(key, closer.prev?.at ?? -1);
        if (!closer.canOpen) this.remove(closer);
        closer = closer.next;
        continue;
      }
      opener.next = closer;
      closer.prev = opener;
      // A pair around a wrapper that is already full stays text.
      if (opener.at < this.fullAt) {
        this.remove(opener);
        this.remove(closer);
        closer = closer.next;
        continue;
      }
      const use = closer.ch === "~" ? closer.count : opener.count >= 2 && closer.count >= 2 ? 2 : 1;
      this.wrap(opener, closer, use);
      opener.count -= use;
      closer.count -= use;
      for (const delimiter of [opener, closer]) {
        delimiter.node.inline = { type: "text", text: delimiter.ch.repeat(delimiter.count) };
        if (delimiter.count === 0) {
          this.nodes.remove(delimiter.node);
          this.remove(delimiter);
        }
      }
      if (closer.count === 0) closer = closer.next;
    }
    this.drop(below);
  }

  private pairs(opener: Delimiter, closer: Delimiter): boolean {
    if (opener.ch !== closer.ch || !opener.canOpen) return false;
    if (closer.ch === "~") return opener.count === closer.count;
    // CommonMark's "rule of three" for runs that can both open and close.
    return !(
      (closer.canOpen || opener.canClose) &&
      closer.length % 3 !== 0 &&
      (opener.length + closer.length) % 3 === 0
    );
  }

  private wrap(opener: Delimiter, closer: Delimiter, use: number): void {
    const inside = this.nodes.take(opener.node, closer.node);
    let depth = 1;
    for (const node of inside) depth = Math.max(depth, node.depth + 1);
    if (depth >= MAX_DEPTH) this.fullAt = Math.max(this.fullAt, opener.at);
    const type = closer.ch === "~" ? "del" : use === 2 ? "strong" : "em";
    this.nodes.insertAfter(opener.node, { type, children: merge(inside) }, depth);
  }
}

/** Whether a run of `length` characters `ch` from `start` may open or close emphasis. */
function flanking(
  src: string,
  start: number,
  ch: string,
  length: number,
): { canOpen: boolean; canClose: boolean } {
  // A code point before the run may take two units.
  const low = src.charCodeAt(start - 1);
  const wide = low >= 0xdc00 && low <= 0xdfff;
  const before = src.slice(Math.max(0, start - (wide ? 2 : 1)), start);
  const code = src.codePointAt(start + length);
  const after = code === undefined ? "" : String.fromCodePoint(code);
  const spaceBefore = before === "" || SPACE_RE.test(before);
  const spaceAfter = after === "" || SPACE_RE.test(after);
  const punctuationBefore = PUNCTUATION_RE.test(before);
  const punctuationAfter = PUNCTUATION_RE.test(after);
  // Chinese, Japanese and Korean text has no space that would let punctuation open or close. A run
  // next to their script or their punctuation may, as well as where the rules for Latin text allow it.
  const cjk = ch !== "_";
  const beside = (side: string): boolean =>
    cjk && (CJK_RE.test(side) || CJK_PUNCTUATION_RE.test(side));
  const left =
    !spaceAfter &&
    (!punctuationAfter ||
      spaceBefore ||
      punctuationBefore ||
      beside(before) ||
      (cjk && CJK_PUNCTUATION_RE.test(after)));
  const right =
    !spaceBefore &&
    (!punctuationBefore ||
      spaceAfter ||
      punctuationAfter ||
      beside(after) ||
      (cjk && CJK_PUNCTUATION_RE.test(before)));
  if (ch === "_") {
    return {
      canOpen: left && (!right || punctuationBefore),
      canClose: right && (!left || punctuationAfter),
    };
  }
  if (ch === "~" && length === 1) {
    // Stricter than GFM: a single tilde also means "about" and the home folder.
    return {
      canOpen: left && spaceBefore && after !== "/",
      canClose: right && after !== "/" && (spaceAfter || punctuationAfter),
    };
  }
  return { canOpen: left, canClose: right };
}

/** Finds the closing run of a code span: one of the same length. */
function createCodeCloser(src: string): (from: number, length: number) => number {
  let runs: Map<number, number[]> | undefined;
  const used = new Map<number, number>();
  return (from, length) => {
    if (!runs) {
      runs = new Map();
      for (let i = src.indexOf("`"); i !== -1; i = src.indexOf("`", i)) {
        let end = i + 1;
        while (src.charAt(end) === "`") end += 1;
        const starts = runs.get(end - i);
        if (starts) starts.push(i);
        else runs.set(end - i, [i]);
        i = end;
      }
    }
    const starts = runs.get(length) ?? [];
    let next = used.get(length) ?? 0;
    while (next < starts.length && (starts[next] ?? 0) < from) next += 1;
    used.set(length, next);
    return starts[next] ?? -1;
  };
}

function codeText(raw: string): string {
  const text = raw.replace(/\n/g, " ");
  return text.startsWith(" ") && text.endsWith(" ") && text.trim() !== "" ? text.slice(1, -1) : text;
}

/** Parses the inline Markdown of one block. Linear in the length of `src`. */
export function parseInline(src: string, refs: InlineRefs = NO_REFS): Inline[] {
  const nodes = new Nodes();
  const delimiters = new Delimiters(nodes);
  const brackets: Bracket[] = [];
  /** Open brackets below this index are inside a finished link, so they cannot start one. */
  let inactive = 0;
  /** No bare URL starts before this index: a rejected one was already read up to here. */
  let bareFrom = 0;
  const pairs = matchPairs(src, "[", "]");
  const parens = matchPairs(src, "(", ")", true);
  const closeCode = createCodeCloser(src);
  let buffer = "";
  const flush = (): void => {
    if (buffer !== "") nodes.push({ type: "text", text: buffer });
    buffer = "";
  };
  const add = (inline: Inline): void => {
    flush();
    nodes.push(inline);
  };

  /** Turns the label after `bracket` into `inline`, or into literal source. */
  const replace = (bracket: Bracket, inline: Inline): void => {
    delimiters.drop(bracket.below);
    const before = bracket.node.prev ?? nodes.head;
    nodes.take(before, null);
    nodes.push(inline);
  };

  /** Handles the `]` at `at` and returns where to go on. */
  const closeBracket = (at: number): number => {
    const bracket = brackets.pop();
    if (!bracket) {
      buffer += "]";
      return at + 1;
    }
    const dead = !bracket.image && brackets.length < inactive;
    inactive = Math.min(inactive, brackets.length);
    flush();
    const short = at - bracket.open <= MAX_LABEL;
    const label = short ? src.slice(bracket.open + 1, at) : "";
    if (!bracket.image && label.startsWith("^") && refs.footnotes.has(label.slice(1))) {
      replace(bracket, { type: "footnote", label: label.slice(1) });
      return at + 1;
    }
    if (dead) {
      buffer += "]";
      return at + 1;
    }
    let destination: Destination | undefined;
    let end = at + 1;
    /** Whether the address stands in parentheses right here. */
    let inline = false;
    const paren = src.charAt(at + 1) === "(" ? parens.get(at + 1) : undefined;
    if (paren !== undefined) {
      destination = parseDestination(src.slice(at + 2, paren));
      end = paren + 1;
      inline = true;
    } else {
      const second = src.charAt(at + 1) === "[" ? pairs.get(at + 1) : undefined;
      const named = second !== undefined && second - at - 2 <= MAX_LABEL;
      const name = named ? src.slice(at + 2, second) : "";
      const target = refs.links.get(normalizeLabel(name || label));
      if (target) {
        destination = { raw: target.url, url: target.url, title: target.title };
        end = named ? second + 1 : at + 1;
      }
    }
    if (!destination) {
      buffer += "]";
      return at + 1;
    }

    const { raw, url, title } = destination;
    const start = bracket.image ? bracket.open - 1 : bracket.open;
    const literal = (): void => replace(bracket, { type: "text", text: src.slice(start, end) });
    delimiters.process(bracket.below);
    const children = merge(nodes.take(bracket.node, null));
    const titled = title === undefined ? {} : { title };

    if (bracket.image) {
      // Bounded, or images inside images would copy an ever longer text.
      const alt = textOf(children).slice(0, MAX_LABEL);
      const safe = safeMediaUrl(url, { allowBlob: false });
      if (safe === null) {
        literal();
        return end;
      }
      const ownSite = safe.startsWith("/");
      if (isVideo(safe) && ownSite) {
        replace(bracket, { type: "video", src: safe, label: alt });
        // Only `![alt](https://…)` loads from another site by itself, as it always did. An escape or
        // character reference may not choose that site.
      } else if (!isVideo(safe) && (ownSite || (inline && namesSameSite(raw, safe)))) {
        replace(bracket, { type: "image", src: safe, alt, ...titled });
      } else {
        const href = safeHref(safe);
        if (href === null) literal();
        else {
          const text: Inline = { type: "text", text: alt || href };
          replace(bracket, { type: "link", href, ...titled, children: [text] });
        }
      }
      return end;
    }

    const href = safeHref(url);
    const video = href === null && isVideo(url) ? ownSiteUrl(url) : null;
    if (href !== null) {
      replace(bracket, { type: "link", href, ...titled, children: unlinked(children) });
      inactive = brackets.length;
    } else if (video !== null) {
      const picture = children.find((child) => child.type === "image");
      const poster = picture ? ownSiteUrl(picture.src) : null;
      replace(bracket, {
        type: "video",
        src: video,
        label: textOf(children).slice(0, MAX_LABEL),
        ...(poster ? { poster } : {}),
      });
    } else {
      literal();
    }
    return end;
  };

  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    const next = src.charAt(i + 1);
    if (ch === "\\") {
      if (next === "\n") {
        i += 1;
      } else if (ASCII_PUNCTUATION_RE.test(next)) {
        buffer += next;
        i += 2;
      } else {
        buffer += ch;
        i += 1;
      }
    } else if (ch === "`") {
      let start = i + 1;
      while (src.charAt(start) === "`") start += 1;
      const length = start - i;
      const closer = closeCode(start, length);
      if (closer === -1) {
        buffer += src.slice(i, start);
        i = start;
      } else {
        add({ type: "code", text: codeText(src.slice(start, closer)) });
        i = closer + length;
      }
    } else if (ch === "*" || ch === "_" || ch === "~") {
      let end = i + 1;
      while (src.charAt(end) === ch) end += 1;
      const length = end - i;
      if (ch === "~" && length > 2) {
        buffer += src.slice(i, end);
      } else {
        flush();
        const node = nodes.push({ type: "text", text: src.slice(i, end) });
        const sides = flanking(src, i, ch, length);
        delimiters.push({ node, ch, at: i, count: length, length, ...sides });
      }
      i = end;
    } else if (ch === "[" || (ch === "!" && next === "[")) {
      flush();
      const open = ch === "!" ? i + 1 : i;
      const node = nodes.push({ type: "text", text: src.slice(i, open + 1) });
      brackets.push({ node, image: ch === "!", open, below: delimiters.last });
      i = open + 1;
    } else if (ch === "]") {
      i = closeBracket(i);
    } else if (ch === "&") {
      const entity = matchEntity(src, i);
      buffer += entity ? entity.text : ch;
      i = entity ? entity.end : i + 1;
    } else {
      const bare =
        i >= bareFrom && (ch === "h" || ch === "H" || ch === "m" || ch === "M")
          ? matchBareAutolink(src, i)
          : null;
      const link = ch === "<" ? matchAngleAutolink(src, i) : (bare?.link ?? null);
      const href = link ? safeHref(link.url) : null;
      if (bare && href === null) bareFrom = bare.scanned;
      if (link && href !== null) {
        add({ type: "link", href, children: [{ type: "text", text: link.text }] });
        i = link.end;
      } else {
        buffer += ch;
        i += 1;
      }
    }
  }
  flush();
  delimiters.process(delimiters.head);
  return merge(nodes.take(nodes.head, null));
}
