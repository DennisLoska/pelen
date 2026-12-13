// @ts-check
// `{@link}` resolution for the API Model (private helper of ../api-model.mjs): rewrites links outside code fences
// and inline code spans into Markdown links to API Reference anchors and records every link (resolved or not) so
// the Doc Coverage Gate can report unresolved and private targets.
import ts from "typescript";
import { isOwnFile, paramTagNames } from "./common.mjs";
import { replaceOutsideCode } from "./tsdoc.mjs";

/** @typedef {import("../api-model.d.mts").ApiDoc} ApiDoc */
/** @typedef {import("../api-model.d.mts").ApiEntry} ApiEntry */
/** @typedef {import("../api-model.d.mts").ApiLink} ApiLink */
/** @typedef {import("../api-model.d.mts").ApiParam} ApiParam */
/** @typedef {import("../api-model.d.mts").ApiSymbol} ApiSymbol */
/** @typedef {import("./common.mjs").Ctx} Ctx */
/** @typedef {import("./common.mjs").Rec} Rec */

/** Matches a `{@link target}` or `{@link target | text}` inline tag. */
const LINK_RE = /\{@link\s+([^\s|}]+)(?:\s*\|\s*|\s+)?([^}]*)\}/;

/**
 * Resolves `{@link}` in every doc text of a symbol and its members, then attaches param/return docs.
 * @param {Ctx} ctx
 * @param {ApiSymbol} symbol
 */
export function resolveSymbolLinks(ctx, symbol) {
  resolveDoc(ctx, symbol.doc, symbol.home);
  attachParamDocs(symbol.params, symbol.doc.paramDocs);
  if (symbol.returns && symbol.doc.returnsDoc !== undefined) symbol.returns.doc = symbol.doc.returnsDoc;
  const typeParamDocs = ctx.typeParamDocs.get(symbol.doc);
  for (const typeParam of symbol.typeParams) {
    const text = typeParamDocs?.get(typeParam.name);
    if (text !== undefined) typeParam.doc = text;
  }
  for (const member of symbol.members) {
    resolveDoc(ctx, member.doc, symbol.home);
    if (member.params) attachParamDocs(member.params, member.doc.paramDocs);
  }
}

/**
 * Resolves `{@link}` in an entry's `@packageDocumentation` summary into `entry.links`.
 * @param {Ctx} ctx
 * @param {ApiEntry} entry
 * @param {ts.SourceFile} sf The entry's types file.
 */
export function resolveEntryLinks(ctx, entry, sf) {
  if (entry.summary !== undefined) entry.summary = resolveText(ctx, entry.summary, sf, entry.slug, entry.links);
}

/**
 * @param {ApiParam[]} params
 * @param {Record<string, string>} paramDocs
 */
function attachParamDocs(params, paramDocs) {
  const tags = paramTagNames(params, paramDocs);
  params.forEach((param, i) => {
    const tag = tags[i];
    if (tag !== undefined) param.doc = paramDocs[tag];
  });
}

/**
 * @param {Ctx} ctx
 * @param {ApiDoc} doc
 * @param {string} home
 */
function resolveDoc(ctx, doc, home) {
  const sf = ctx.docSources.get(doc);
  if (!sf) return;
  /** @param {string} text */
  const resolveField = (text) => resolveText(ctx, text, sf, home, doc.links);
  const typeParams = ctx.typeParamDocs.get(doc);
  for (const [name, text] of typeParams ?? []) typeParams?.set(name, resolveField(text));
  doc.summary = resolveField(doc.summary);
  if (doc.body !== undefined) doc.body = resolveField(doc.body);
  if (doc.remarks !== undefined) doc.remarks = resolveField(doc.remarks);
  if (doc.default !== undefined) doc.default = resolveField(doc.default);
  if (doc.returnsDoc !== undefined) doc.returnsDoc = resolveField(doc.returnsDoc);
  for (const name of Object.keys(doc.paramDocs)) doc.paramDocs[name] = resolveField(/** @type {string} */ (doc.paramDocs[name]));
  doc.throws = doc.throws.map((thrown) => {
    const { text } = thrown;
    /** @type {ApiLink[]} */
    const found = [];
    const resolved = resolveText(ctx, text, sf, home, found);
    doc.links.push(...found);
    const first = found[0];
    /** @type {{ target?: string, text: string }} */
    const entry = { text: resolved };
    if (text.startsWith("{@link") && first?.target && !first.external) entry.target = first.target;
    return entry;
  });
  doc.see = doc.see.map(resolveField);
  if (doc.deprecated !== undefined) doc.deprecated = resolveField(doc.deprecated);

  // Validate links even in secondary prose that the reference doesn't display. Only copy resolved
  // fields so that aliases from another declaration are never looked up in the primary file.
  for (const { doc: other, overload } of ctx.secondaryDocs.get(doc) ?? []) {
    resolveDoc(ctx, other, home);
    doc.links.push(...other.links);
    for (const [name, text] of Object.entries(other.paramDocs)) doc.paramDocs[name] ??= text;
    for (const [name, text] of ctx.typeParamDocs.get(other) ?? []) {
      if (typeParams && !typeParams.has(name)) typeParams.set(name, text);
    }
    if (other.returnsDoc !== undefined) doc.returnsDoc ??= other.returnsDoc;
    if (other.deprecated !== undefined) {
      if (doc.deprecated === undefined) doc.deprecated = other.deprecated;
      else (doc.extraDeprecations ??= []).push(other.deprecated);
    }
    if (!overload) continue;
    for (const entry of other.throws) {
      if (!doc.throws.some((t) => t.text === entry.text)) doc.throws.push(entry);
    }
  }
  if (typeParams?.size) doc.typeParamDocs = Object.fromEntries(typeParams);
}

/**
 * Replaces `{@link X}` / `{@link X | text}` outside fences and inline code spans with Markdown links and records
 * each link. `X.member` / `X#member` resolves only when `member` exists on `X`.
 * @param {Ctx} ctx
 * @param {string} text
 * @param {ts.SourceFile} sf
 * @param {string} home
 * @param {ApiLink[]} links
 */
function resolveText(ctx, text, sf, home, links) {
  return replaceOutsideCode(text, LINK_RE, (match) => {
    const raw = match[1] ?? "";
    const linkText = (match[2] ?? "").trim();
    if (/^https?:\/\//.test(raw)) {
      links.push({ raw, text: linkText || raw, target: raw, external: true });
      return `[${linkText || raw}](${raw})`;
    }
    const [head = "", ...memberPath] = raw.split(/\.|(?<![.#])#/);
    const found = lookupLink(ctx, head, sf, home);
    const visibility =
      found.symbol && found.rec && memberPath.length > 0
        ? memberVisibility(ctx, found.rec, found.symbol, memberPath)
        : "public";
    if (found.symbol && found.rec && visibility === "public") {
      links.push({ raw, text: linkText || raw, target: found.symbol.id, external: false });
      return `[${linkText || `\`${raw}\``}](/api/${found.symbol.home}#${found.symbol.anchor})`;
    }
    /** @type {ApiLink} */
    const link = { raw, text: linkText || raw, external: false };
    if (found.private || visibility === "private") link.private = true;
    links.push(link);
    return `\`${linkText || raw}\``;
  });
}

/**
 * Visibility of `path` on `symbol`: `"public"` when it names a non-`@internal` walked member (union-arm labels
 * ignored) or, for a single segment, a public property, static, or namespace export the checker knows (covering
 * inherited members of exported bases); `"private"` when the member exists only as `private`, `protected`, ES
 * `#private`, or `@internal`; `"missing"` otherwise.
 * @param {Ctx} ctx
 * @param {Rec} rec
 * @param {ApiSymbol} symbol
 * @param {string[]} path
 * @returns {"public" | "private" | "missing"}
 */
function memberVisibility(ctx, rec, symbol, path) {
  const wanted = path.join(".");
  const walked = symbol.members.filter((m) => m.path.replace(/\[[^\]]*\]\./g, "") === wanted);
  if (walked.length > 0) return walked.some((m) => !m.doc.internal) ? "public" : "private";
  const target = rec.target;
  const [first = ""] = path;
  if (!target || path.length > 1) return "missing";
  const { checker } = ctx;
  let sawPrivate = false;
  const nsMember = target.exports?.get(ts.escapeLeadingUnderscores(first));
  if (nsMember) {
    const resolved = nsMember.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(nsMember) : nsMember;
    if (!isPrivateMember(nsMember) && (resolved === nsMember || !isPrivateMember(resolved))) return "public";
    sawPrivate = true;
  }
  for (const type of [checker.getDeclaredTypeOfSymbol(target), checker.getTypeOfSymbol(target)]) {
    const prop =
      checker.getPropertyOfType(type, first) ??
      (first.startsWith("#") ? checker.getPropertiesOfType(type).find((p) => p.name === first) : undefined);
    if (!prop) continue;
    if (!isPrivateMember(prop)) return "public";
    sawPrivate = true;
  }
  return sawPrivate ? "private" : "missing";
}

/**
 * True when any declaration of `symbol` is `private`, `protected`, an ES `#private` identifier, or `@internal`.
 * @param {ts.Symbol} symbol
 */
function isPrivateMember(symbol) {
  const decls = symbol.declarations ?? (symbol.valueDeclaration ? [symbol.valueDeclaration] : []);
  return decls.some((decl) => {
    if (ts.getCombinedModifierFlags(decl) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) return true;
    const name = ts.getNameOfDeclaration(decl);
    if (name && ts.isPrivateIdentifier(name)) return true;
    return ts.getJSDocTags(decl).some((tag) => tag.tagName.text === "internal");
  });
}

/**
 * Scope lookup first (imports and locals of the declaring file), then public export names (same home first).
 * @param {Ctx} ctx
 * @param {string} name
 * @param {ts.SourceFile} sf
 * @param {string} home
 * @returns {{ symbol?: ApiSymbol, rec?: Rec, private?: boolean }}
 */
function lookupLink(ctx, name, sf, home) {
  const { checker } = ctx;
  let scope = ctx.scopes.get(sf);
  if (!scope) {
    scope = new Map();
    const flags = ts.SymbolFlags.Type | ts.SymbolFlags.Value | ts.SymbolFlags.Alias | ts.SymbolFlags.Namespace;
    for (const symbol of checker.getSymbolsInScope(sf.statements[0] ?? sf, flags)) {
      if (!scope.has(symbol.name)) scope.set(symbol.name, symbol);
    }
    ctx.scopes.set(sf, scope);
  }
  const scoped = scope.get(name);
  if (scoped) {
    // Exported declarations appear in scope as local symbols; map them to the exported identity first.
    const exportSymbol = checker.getExportSymbolOfSymbol(scoped);
    const resolved = exportSymbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exportSymbol) : exportSymbol;
    const rec = ctx.recs.get(resolved);
    if (rec?.symbol) return { symbol: rec.symbol, rec };
    if ((resolved.declarations ?? []).some((d) => isOwnFile(ctx.root, d.getSourceFile().fileName))) return { private: true };
  }
  const candidates = ctx.byName.get(name) ?? [];
  const rec = candidates.find((r) => r.home === home) ?? candidates[0];
  return rec?.symbol ? { symbol: rec.symbol, rec } : {};
}
