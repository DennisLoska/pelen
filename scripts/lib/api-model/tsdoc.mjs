// @ts-check
// TSDoc text parsing for the API Model (private helper of ../api-model.mjs): raw JSDoc slicing, block tags,
// `@example` fences, overload doc pooling and fence-aware text mapping. Link resolution lives in links.mjs.
import ts from "typescript";

/** @typedef {import("../api-model.d.mts").ApiDoc} ApiDoc */
/** @typedef {import("../api-model.d.mts").ApiExample} ApiExample */
/** @typedef {import("./common.mjs").Ctx} Ctx */

const FENCE_RE = /^```(\w*)\s*$/;
const PARAGRAPH_BREAK_RE = /(\n[ \t]*\n)/;

/** @returns {ApiDoc} */
export function emptyDoc() {
  return {
    summary: "",
    experimental: false,
    internal: false,
    examples: [],
    throws: [],
    see: [],
    paramDocs: {},
    links: [],
    tags: [],
  };
}

/**
 * The first documented declaration supplies the primary prose. Keep each additional comment in its own
 * declaration scope until links.mjs resolves its links.
 * @param {Ctx} ctx
 * @param {ts.Node[]} decls
 * @returns {ApiDoc}
 */
export function buildDoc(ctx, decls) {
  /** @type {ApiDoc | undefined} */
  let main;
  let mainKind = ts.SyntaxKind.Unknown;
  for (const decl of decls) {
    const jsDoc = jsDocOf(decl);
    if (!jsDoc) continue;
    const sf = decl.getSourceFile();
    const { doc, typeParamDocs } = parseDoc(sf, jsDoc);
    ctx.docSources.set(doc, sf);
    ctx.typeParamDocs.set(doc, typeParamDocs);
    if (!main) {
      main = doc;
      mainKind = decl.kind;
    } else {
      mergeOverloadDoc(ctx, main, doc, decl.kind === mainKind);
    }
  }
  return main ?? emptyDoc();
}

/**
 * Pool flags before link lookup so member visibility is independent of traversal order.
 * Defer fields containing links until the public anchors are available.
 * @param {Ctx} ctx
 * @param {ApiDoc} main
 * @param {ApiDoc} other
 * @param {boolean} overload
 */
export function mergeOverloadDoc(ctx, main, other, overload) {
  main.tags = [...new Set([...main.tags, ...other.tags])];
  main.internal ||= other.internal;
  main.experimental ||= other.experimental;
  const secondary = ctx.secondaryDocs.get(main) ?? [];
  secondary.push({ doc: other, overload });
  ctx.secondaryDocs.set(main, secondary);
  if (!overload) return;
  /** @param {ApiExample} example */
  const exampleKey = (example) => JSON.stringify([example.title ?? "", example.blocks.map((b) => [b.lang, b.code])]);
  const examples = new Set(main.examples.map(exampleKey));
  for (const example of other.examples) {
    if (examples.has(exampleKey(example))) continue;
    examples.add(exampleKey(example));
    main.examples.push(example);
  }
}

/**
 * Last JSDoc block of a node, ignoring `@packageDocumentation` blocks TS may attach to the first statement.
 * @param {ts.Node} node
 * @returns {ts.JSDoc | undefined}
 */
export function jsDocOf(node) {
  return ts
    .getJSDocCommentsAndTags(node)
    .filter(ts.isJSDoc)
    .filter((d) => !(d.tags ?? []).some((t) => t.tagName.text === "packageDocumentation"))
    .at(-1);
}

/**
 * Removes the leading ` * ` margin of every JSDoc line (the first line only loses one space).
 * @param {string} text
 */
export function stripMargin(text) {
  return text
    .split(/\r?\n/)
    .map((line, i) => (i === 0 ? line.replace(/^ /, "") : line.replace(/^\s*\*(?!\/) ?/, "")))
    .join("\n");
}

/**
 * Parses one JSDoc block from raw source text (TS's own comment text reflows whitespace).
 * `{@link}` targets stay raw; `@typeParam` docs are returned separately (they live on the symbol).
 * @param {ts.SourceFile} sf
 * @param {ts.JSDoc} jsDoc
 * @returns {{ doc: ApiDoc, typeParamDocs: Map<string, string> }}
 */
export function parseDoc(sf, jsDoc) {
  const text = sf.text;
  // TS parses `@throws {@link X}` as a type expression `{` followed by a separate `@link` block tag; such
  // brace-preceded "tags" are inline tags and stay part of the previous tag's text.
  const tags = (jsDoc.tags ?? []).filter((tag) => text[tag.pos - 1] !== "{");
  const end = jsDoc.end - 2; // before "*/"
  const mainEnd = tags[0] ? tags[0].pos : end; // tag.pos is at "@"
  const main = stripMargin(text.slice(jsDoc.pos + 3, mainEnd)).trim();
  const [summary = "", ...rest] = main.split(/\n[ \t]*\n/);
  const doc = emptyDoc();
  doc.summary = summary.replace(/\s*\n\s*/g, " ");
  const body = rest.join("\n\n").trim();
  if (body) doc.body = body;
  /** @type {Map<string, string>} */
  const typeParamDocs = new Map();
  /** @type {string[]} */
  const inlineTags = [...inlineTagNames(main)];

  tags.forEach((tag, i) => {
    const next = tags[i + 1];
    const raw = stripMargin(text.slice(tag.tagName.end, next ? next.pos : end))
      .replace(/^ /, "")
      .replace(/\s+$/, "");
    const name = tag.tagName.text;
    doc.tags.push(name);
    if (name !== "example") inlineTags.push(...inlineTagNames(raw));
    switch (name) {
      case "param": {
        const paramName = ts.isJSDocParameterTag(tag) ? tag.name.getText(sf) : (/^\S+/.exec(raw)?.[0] ?? "");
        const paramDoc = raw.replace(/^\s*(?:\{[^}]*\}\s*)?(?:\[[^\]]*\]|\S+)\s*(?:-\s*)?/, "").trim();
        if (paramName && !(paramName in doc.paramDocs)) doc.paramDocs[paramName] = paramDoc;
        break;
      }
      case "typeParam":
      case "template": {
        const match = /^(\S+)\s*(?:-\s*)?([\s\S]*)$/.exec(raw);
        if (match?.[1] && !typeParamDocs.has(match[1])) typeParamDocs.set(match[1], (match[2] ?? "").trim());
        break;
      }
      case "returns":
        doc.returnsDoc ??= raw;
        break;
      case "default": {
        const [value = "", ...prose] = raw.split("\n");
        const tail = prose.map((line) => line.trim()).filter(Boolean).join(" ");
        const separator = /\s—(?:\s|$)/.test(value) ? " " : " — ";
        doc.default = tail ? `${value.trim()}${separator}${tail}` : value.trim();
        break;
      }
      case "remarks":
        doc.remarks = doc.remarks ? `${doc.remarks}\n\n${raw}` : raw;
        break;
      case "see":
        doc.see.push(raw);
        break;
      case "deprecated":
        doc.deprecated = raw;
        break;
      case "experimental":
        doc.experimental = true;
        break;
      case "internal":
        doc.internal = true;
        break;
      case "throws":
        doc.throws.push({ text: raw });
        break;
      case "example":
        doc.examples.push(parseExample(raw, sf.getLineAndCharacterOfPosition(tag.pos).line + 1));
        break;
      default:
        break;
    }
  });
  doc.tags.push(...inlineTags);
  return { doc, typeParamDocs };
}

/**
 * Inline `{@tag …}` names other than `link`, outside code fences and spans.
 * @param {string} text
 * @returns {string[]}
 */
function inlineTagNames(text) {
  /** @type {string[]} */
  const names = [];
  replaceOutsideCode(text, /\{@(\w+)/, (match) => {
    if (match[1] && match[1] !== "link") names.push(match[1]);
    return match[0];
  });
  return names;
}

/**
 * Splits raw `@example` text into a title and fenced blocks. The title is the non-blank text before the first fence
 * (tag line and following lines, joined with a space), or the tag line when there is no fence.
 * `firstLine` is the `.d.ts` line of the tag.
 * @param {string} raw
 * @param {number} firstLine
 * @returns {ApiExample}
 */
function parseExample(raw, firstLine) {
  /** @type {ApiExample["blocks"]} */
  const blocks = [];
  /** @type {string[]} */
  const problems = [];
  /** @type {{ lang: string, code: string[], line: number } | null} */
  let open = null;
  const lines = raw.split("\n");
  const firstFence = lines.findIndex((line) => FENCE_RE.test(line.trim()));
  const head = (firstFence < 0 ? lines.slice(0, 1) : lines.slice(0, firstFence)).map((l) => l.trim()).filter(Boolean);
  const title = head.length ? head.join(" ") : undefined;
  lines.forEach((line, i) => {
    const fence = FENCE_RE.exec(line.trim());
    if (open) {
      if (fence && fence[1] === "") {
        blocks.push({ lang: open.lang, code: open.code.join("\n"), line: open.line });
        open = null;
        return;
      }
      if (/^\s*@/.test(line)) problems.push(`line starts with "@"`);
      open.code.push(line);
      return;
    }
    if (fence) open = { lang: fence[1] ?? "", code: [], line: firstLine + i + 1 };
  });
  if (open) problems.push("unterminated fence");
  /** @type {ApiExample} */
  const example = { blocks, line: firstLine, problems };
  if (title !== undefined) example.title = title;
  return example;
}

/**
 * Matches a CommonMark inline code span starting at `start` (a maximal backtick run closed by an equal-length
 * run in the same paragraph; backslashes inside a code span are literal). Returns the index right after the
 * closing backtick run, or `-1` if unclosed.
 * @param {string} text
 * @param {number} start
 */
function matchCodeSpan(text, start) {
  let end = start;
  while (text[end] === "`") end++;
  const len = end - start;
  if (len === 0) return -1;
  let i = end;
  while (i < text.length) {
    if (text[i] === "`") {
      let runEnd = i;
      while (text[runEnd] === "`") runEnd++;
      if (runEnd - i === len) return runEnd;
      i = runEnd;
    } else {
      i++;
    }
  }
  return -1;
}

/**
 * Replaces every match of `pattern` outside ``` fences and CommonMark inline code spans.
 * Odd backslash runs before a backtick escape it as plain text; even runs leave the backtick unescaped to
 * open a code span, and backslashes inside an open code span are literal.
 * @param {string} text
 * @param {RegExp} pattern
 * @param {(match: RegExpExecArray) => string} replacer
 */
export function replaceOutsideCode(text, pattern, replacer) {
  const sticky = new RegExp(pattern.source, `${pattern.flags.replace(/[gy]/g, "")}y`);
  /** @param {string} paragraph */
  const replaceParagraph = (paragraph) => {
    let out = "";
    let last = 0;
    let i = 0;
    while (i < paragraph.length) {
      const ch = paragraph[i];
      if (ch === "\\" && (paragraph[i + 1] === "\\" || paragraph[i + 1] === "`")) {
        i += 2;
        continue;
      }
      if (ch === "`") {
        const spanEnd = matchCodeSpan(paragraph, i);
        if (spanEnd !== -1) {
          i = spanEnd;
          continue;
        }
        while (paragraph[i] === "`") i++;
        continue;
      }
      sticky.lastIndex = i;
      const match = sticky.exec(paragraph);
      if (match && match[0].length > 0) {
        out += paragraph.slice(last, i) + replacer(match);
        i += match[0].length;
        last = i;
        continue;
      }
      i++;
    }
    return last === 0 ? paragraph : out + paragraph.slice(last);
  };
  return mapOutsideFences(text, (segment) =>
    segment
      .split(PARAGRAPH_BREAK_RE)
      .map((part, idx) => (idx % 2 === 1 ? part : replaceParagraph(part)))
      .join(""),
  );
}

/**
 * Applies `fn` to every text segment outside ``` fences; fenced lines are kept verbatim.
 * @param {string} text
 * @param {(segment: string) => string} fn
 */
function mapOutsideFences(text, fn) {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  let buffer = [];
  let inFence = false;
  const flush = () => {
    if (buffer.length === 0) return;
    const segment = buffer.join("\n");
    out.push(inFence ? segment : fn(segment));
    buffer = [];
  };
  for (const line of text.split("\n")) {
    const isFence = /^\s*```/.test(line);
    if (isFence && !inFence) {
      flush();
      inFence = true;
      buffer.push(line);
    } else if (isFence && inFence) {
      buffer.push(line);
      flush();
      inFence = false;
    } else {
      buffer.push(line);
    }
  }
  flush();
  return out.join("\n");
}
