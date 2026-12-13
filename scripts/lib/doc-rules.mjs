// @ts-check
// Doc Coverage Gate rules are pure over `ApiModel` and perform no filesystem I/O.
// Rules follow docs/tsdoc-style.md. The Doc Example compile checks live in check-examples.mjs.
import { paramTagNames } from "./api-model/common.mjs";

/** @typedef {import("./api-model.d.mts").ApiDoc} ApiDoc */
/** @typedef {import("./api-model.d.mts").ApiEntry} ApiEntry */
/** @typedef {import("./api-model.d.mts").ApiLink} ApiLink */
/** @typedef {import("./api-model.d.mts").ApiLocation} ApiLocation */
/** @typedef {import("./api-model.d.mts").ApiModel} ApiModel */
/** @typedef {import("./api-model.d.mts").ApiParam} ApiParam */
/** @typedef {import("./api-model.d.mts").ApiSymbol} ApiSymbol */
/** @typedef {import("./doc-rules.d.mts").CoverageFilter} CoverageFilter */
/** @typedef {import("./doc-rules.d.mts").CoverageRow} CoverageRow */
/** @typedef {import("./doc-rules.d.mts").RuleId} RuleId */
/** @typedef {import("./doc-rules.d.mts").Violation} Violation */
/** @typedef {(rule: RuleId, message: string, detail?: string) => void} Report */

/** Block and inline tags allowed by docs/tsdoc-style.md (`link` is handled separately and never recorded). */
export const TAG_VOCABULARY = Object.freeze([
  "param",
  "typeParam",
  "returns",
  "throws",
  "default",
  "remarks",
  "example",
  "see",
  "deprecated",
  "experimental",
  "packageDocumentation",
  "internal",
]);

const SUMMARY_END = /[.!?]["')\]`*_]*$/;
const SUMMARY_END_MESSAGE = 'summary must end with ".", "!" or "?"';
/** A summary needs at least one letter or digit ("." or "..." is not a sentence). */
const HAS_WORD = /[\p{L}\p{N}]/u;
const SUMMARY_SENTENCE_MESSAGE = "summary must be a sentence";
const OPTION_OWNER = /(Options|Config|Init|Settings)$/;
const EXAMPLE_LANGS = new Set(["ts", "tsx"]);
/** Optional members typed only `undefined` / `never` (or a union of them: exclusion markers in option unions) have no default to state. */
const EXCLUSION_TYPE = /^\s*\|?\s*(?:undefined|never)(?:\s*\|\s*(?:undefined|never))*\s*$/;
const DEFAULT_HINT = "write `@default <value>`, or `@default undefined — <why>` when there is no default";
const BUILTIN_ERRORS = "TypeError, RangeError, SyntaxError, Error, TRPCError";
/** Replacements for rejected tag aliases (docs/tsdoc-style.md §3). */
const TAG_ALIASES = Object.freeze(
  /** @type {Record<string, string>} */ ({
    return: "@returns",
    defaultValue: "@default",
    beta: "@experimental",
    alpha: "@experimental",
    template: "@typeParam",
  }),
);
/** A raw `{@link`, a code span, or a Markdown link (the API Model rewrites resolved `{@link}`s to `[label](url)`). */
const DEPRECATED_REPLACEMENT = /\{@link\s|`[^`]+`|\[[^\]]+\]\([^)]+\)/;

/**
 * Stable id: `<rule>|<specifier>[#<symbol>][.<member>][:<detail>]`.
 * @param {Violation} v
 * @returns {string}
 */
export function violationId(v) {
  return `${v.rule}|${v.specifier}${v.symbol ? `#${v.symbol}` : ""}${v.member ? `.${v.member}` : ""}${v.detail ? `:${v.detail}` : ""}`;
}

/**
 * One human-readable line with the declaration (and mapped source) location.
 * @param {Violation} v
 * @returns {string}
 */
export function formatViolation(v) {
  const where = `${v.specifier}${v.symbol ? `#${v.symbol}` : ""}${v.member ? `.${v.member}` : ""}`;
  const loc = `${v.location.dts}:${v.location.line}${v.location.src ? ` → ${v.location.src}:${v.location.srcLine}` : ""}`;
  return v.rule === "example-compiles" ? `${where} ${v.message} (${loc})` : `${where} ${v.rule}: ${v.message} (${loc})`;
}

/**
 * Whether a check located at `location` under home `home` (an entry slug) is in scope of `filter`.
 * `entries` match the home entry's slug or key; `declPath` prefixes are OR-ed; both must hold when both are given.
 * @param {ApiModel} model
 * @param {string} home
 * @param {ApiLocation} location
 * @param {CoverageFilter} [filter]
 * @returns {boolean}
 */
export function matchesFilter(model, home, location, filter) {
  if (filter?.entries && filter.entries.length > 0) {
    const entry = model.entries.find((e) => e.slug === home);
    if (!entry || !filter.entries.some((wanted) => wanted === entry.slug || wanted === entry.key)) return false;
  }
  if (filter?.declPath && filter.declPath.length > 0) {
    if (!filter.declPath.some((prefix) => location.dts.startsWith(normalizeDeclPath(prefix)))) return false;
  }
  return true;
}

/**
 * The `declPath` prefixes (as given) that match no declaration in the model: no Entry Point file, symbol or member
 * is declared under them. Lets a CLI reject a typo instead of reporting an empty (passing) scope.
 * @param {ApiModel} model
 * @param {readonly string[]} declPath
 * @returns {string[]}
 */
export function unmatchedDeclPaths(model, declPath) {
  /** @type {Set<string>} */
  const files = new Set();
  for (const entry of model.entries) files.add(entry.summaryLocation.dts);
  for (const symbol of Object.values(model.symbols)) {
    if (symbol.external) continue;
    files.add(symbol.location.dts);
    for (const member of symbol.members) files.add(member.location.dts);
  }
  return declPath.filter((prefix) => {
    const normalized = normalizeDeclPath(prefix);
    return ![...files].some((file) => file.startsWith(normalized));
  });
}

/**
 * Whether `filter` puts nothing in scope: no non-alias Entry Point summary, canonical own symbol or member matches it
 * (e.g. `--entry chat --decl-path dist/ui/`). Lets a CLI reject such a filter instead of reporting an empty pass.
 * @param {ApiModel} model
 * @param {CoverageFilter} [filter]
 * @returns {boolean}
 */
export function scopeIsEmpty(model, filter) {
  for (const entry of model.entries) {
    if (entry.aliasOf === undefined && matchesFilter(model, entry.slug, entry.summaryLocation, filter)) return false;
  }
  for (const symbol of Object.values(model.symbols)) {
    if (!canonicalEntry(model, symbol)) continue;
    if (matchesFilter(model, symbol.home, symbol.location, filter)) return false;
    if (symbol.members.some((member) => matchesFilter(model, symbol.home, member.location, filter))) return false;
  }
  return true;
}

/**
 * Runs every model-only doc rule and returns the violations sorted (and deduplicated) by `violationId`.
 * @param {ApiModel} model
 * @param {CoverageFilter} [filter]
 * @returns {Violation[]}
 */
export function checkDocCoverage(model, filter) {
  /** @type {Violation[]} */
  const out = [];

  for (const entry of model.entries) {
    if (entry.aliasOf !== undefined) continue;
    if (!matchesFilter(model, entry.slug, entry.summaryLocation, filter)) continue;
    const file = entrySourceFile(entry);
    /** @type {Report} */
    const report = (rule, message, detail) => {
      out.push(violation(rule, entry.specifier, "", undefined, detail, message, entry.summaryLocation));
    };
    // Entry-level messages name the source file to edit; the location points at the built `.d.ts`.
    const inFile = `in the @packageDocumentation comment at the top of ${file}`;
    if (!entry.summary) {
      report("entry-summary", `missing @packageDocumentation summary; add a @packageDocumentation comment at the top of ${file}`);
    } else {
      const problem = summaryProblem(entry.summary);
      if (problem) report("entry-summary", `${problem} ${inFile}`);
    }
    checkLinks(entry.links, (rule, message, detail) => report(rule, `${message} ${inFile}`, detail));
  }

  for (const symbol of Object.values(model.symbols)) {
    const entry = canonicalEntry(model, symbol);
    if (!entry) continue;
    if (matchesFilter(model, symbol.home, symbol.location, filter)) {
      /** @type {Report} */
      const report = (rule, message, detail) => {
        out.push(violation(rule, entry.specifier, symbol.name, undefined, detail, message, symbol.location));
      };
      checkSymbol(model, symbol, report);
    }

    // Members are scoped by their own declaration file (they may be inherited from a hidden base elsewhere),
    // matching unmatchedDeclPaths.
    for (const member of symbol.members) {
      if (!matchesFilter(model, symbol.home, member.location, filter)) continue;
      /** @type {Report} */
      const memberReport = (rule, message, detail) => {
        out.push(violation(rule, entry.specifier, symbol.name, member.path, detail, message, member.location));
      };
      const md = member.doc;
      if (!md.summary) {
        if (!member.discriminant) memberReport("member-summary", "missing member summary");
      } else {
        const problem = summaryProblem(md.summary);
        if (problem) memberReport("member-summary", problem);
      }
      if (
        isOptionOwner(symbol) &&
        member.kind === "property" &&
        member.optional &&
        !member.callable &&
        !EXCLUSION_TYPE.test(member.type) &&
        md.default === undefined
      ) {
        memberReport("default-required", `missing @default on optional option member; ${DEFAULT_HINT}`);
      }
      if (member.kind === "constructor") {
        checkParams(member.params ?? [], md.paramDocs, memberReport);
      } else if (!member.params?.length) {
        reportHiddenParams(member.kind, md.paramDocs, memberReport);
      } else {
        // Method parameter tags are optional, but each supplied tag must render.
        checkParamNames(paramTagNames(member.params, md.paramDocs), md.paramDocs, memberReport);
      }
      if (!member.callable && md.returnsDoc !== undefined) {
        memberReport("unrendered-tag", `@returns is not rendered on ${member.kind}; describe return values in prose instead`, "returns");
      }
      for (const name of Object.keys(md.typeParamDocs ?? {})) {
        memberReport(
          "unrendered-tag",
          `@typeParam ${name} is not rendered on members; describe type parameters in prose instead`,
          `typeParam:${name}`,
        );
      }
      // `returnKind` is "void" only when every overload returns void / never / Promise<void>.
      if (member.returnKind === "void" && md.returnsDoc !== undefined) {
        memberReport("returns-void", "@returns on a void-returning method; remove the @returns tag");
      }
      checkExamples(md, memberReport);
      checkThrows(model, md, memberReport);
      checkCommonDoc(md, memberReport);
    }
  }

  /** @type {Map<string, Violation>} */
  const unique = new Map();
  for (const v of out) {
    const id = violationId(v);
    if (!unique.has(id)) unique.set(id, v);
  }
  return [...unique.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
}

/**
 * One row per non-alias entry in scope, in exports order. With `declPath`, entries with nothing in scope are dropped.
 * @param {ApiModel} model
 * @param {readonly Violation[]} violations
 * @param {CoverageFilter} [filter]
 * @returns {CoverageRow[]}
 */
export function coverageRows(model, violations, filter) {
  /** @type {CoverageRow[]} */
  const rows = [];
  const entriesOnly = filter?.entries ? { entries: filter.entries } : undefined;
  for (const entry of model.entries) {
    if (entry.aliasOf !== undefined) continue;
    if (!matchesFilter(model, entry.slug, entry.summaryLocation, entriesOnly)) continue;
    const own = violations.filter((v) => v.specifier === entry.specifier);
    const flagged = new Set(own.map((v) => v.symbol));
    const symbols = entry.exports
      .filter((e) => e.canonical)
      .map((e) => model.symbols[e.symbolId])
      .filter(
        /** @returns {s is ApiSymbol} */ (s) =>
          s !== undefined && !s.external && matchesFilter(model, s.home, s.location, filter),
      );
    const summaryInScope = matchesFilter(model, entry.slug, entry.summaryLocation, filter);
    if (filter?.declPath && filter.declPath.length > 0 && symbols.length === 0 && !summaryInScope && own.length === 0) continue;
    rows.push({
      slug: entry.slug,
      specifier: entry.specifier,
      exports: symbols.length,
      documented: symbols.filter((s) => !flagged.has(s.name)).length,
      violations: own.length,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------------------------------

/**
 * @param {ApiModel} model
 * @param {ApiSymbol} symbol
 * @param {Report} report
 */
function checkSymbol(model, symbol, report) {
  const d = symbol.doc;
  if (!d.summary) report("summary", "missing summary");
  else {
    const problem = summaryProblem(d.summary);
    if (problem) report("summary", problem);
  }

  if (needsExample(symbol) && d.examples.length === 0) {
    report("example-required", "missing @example with a ```ts or ```tsx block");
  }
  checkExamples(d, report);

  if (symbol.callable && symbol.kind !== "component" && symbol.kind !== "icon") {
    checkParams(symbol.params, d.paramDocs, report);
  } else {
    reportHiddenParams(symbol.kind, d.paramDocs, report);
  }
  if ((symbol.returnKind === "none" || symbol.returnKind === "element") && d.returnsDoc !== undefined) {
    report("unrendered-tag", `@returns is not rendered on ${symbol.kind}; describe return values in prose instead`, "returns");
  }
  // Secondary declarations contribute tag names even when their default text is not pooled.
  if (d.default !== undefined || d.tags.includes("default")) {
    report("unrendered-tag", "@default is only rendered on members; describe defaults in @param or prose instead", "default");
  }
  const tpNames = new Set(symbol.typeParams.map((t) => t.name));
  for (const name of Object.keys(d.typeParamDocs ?? {})) {
    if (!tpNames.has(name)) report("unrendered-tag", `@typeParam ${name} does not match any type parameter`, `typeParam:${name}`);
  }
  if (symbol.returnKind === "value") {
    if (d.returnsDoc === undefined) report("returns", "missing @returns");
    else if (!d.returnsDoc.trim()) report("returns", "empty @returns");
  }
  if (symbol.returnKind === "void" && d.returnsDoc !== undefined) {
    report("returns-void", "@returns on a void-returning function; remove the @returns tag");
  }

  checkThrows(model, d, report);
  checkCommonDoc(d, report);
}

/**
 * `example-fence`: every `@example` has a ```ts or ```tsx fence, no fence problems and no blank code block.
 * @param {ApiDoc} d
 * @param {Report} report
 */
function checkExamples(d, report) {
  d.examples.forEach((example, i) => {
    const n = String(i + 1);
    // Problems (e.g. an unterminated fence) explain a missing fence better, and share its id.
    if (example.problems.length > 0) {
      for (const problem of example.problems) report("example-fence", `@example ${n}: ${problem}`, n);
    } else if (!example.blocks.some((block) => EXAMPLE_LANGS.has(block.lang))) {
      report("example-fence", `@example ${n} has no \`\`\`ts or \`\`\`tsx fence`, n);
    } else if (example.blocks.some((block) => !block.code.trim())) {
      report("example-fence", `@example ${n} has an empty code block`, n);
    }
  });
}

/**
 * `throws-format`: every `@throws` starts with a `{@link}` to a public error class.
 * @param {ApiModel} model
 * @param {ApiDoc} d
 * @param {Report} report
 */
function checkThrows(model, d, report) {
  d.throws.forEach((thrown, i) => {
    const target = thrown.target === undefined ? undefined : model.symbols[thrown.target];
    if (!target?.isError) {
      report(
        "throws-format",
        `@throws must start with {@link <ErrorClass>} naming a public error class; describe built-in errors (${BUILTIN_ERRORS}) in @remarks instead`,
        String(i + 1),
      );
    }
  });
}

/**
 * `unknown-tag`, link, `internal-export` and `deprecated-reason` checks shared by symbols and members.
 * @param {ApiDoc} d
 * @param {Report} report
 */
function checkCommonDoc(d, report) {
  for (const tag of new Set(d.tags)) {
    if (TAG_VOCABULARY.includes(tag)) continue;
    const alias = Object.hasOwn(TAG_ALIASES, tag) ? TAG_ALIASES[tag] : undefined;
    report(
      "unknown-tag",
      alias
        ? `unknown tag @${tag}; use ${alias}`
        : `unknown tag @${tag}; if it is literal text (e.g. a package scope), wrap it in a code span (\`@${tag}\`), otherwise remove the tag`,
      tag,
    );
  }
  checkLinks(d.links, report);
  if (d.internal) report("internal-export", "@internal on a public export");
  if (d.default !== undefined && /^\s*(?:—|$)/.test(d.default)) report("default-required", `empty @default; ${DEFAULT_HINT}`);
  // Checked on the resolved text: resolved links render as [`X`](…) or [label](…).
  if (
    d.deprecated !== undefined &&
    [d.deprecated, ...(d.extraDeprecations ?? [])].some((text) => !DEPRECATED_REPLACEMENT.test(text))
  ) {
    report("deprecated-reason", "@deprecated must name the replacement with {@link X} or a code span");
  }
}

/**
 * @param {readonly ApiLink[]} links
 * @param {Report} report
 */
function checkLinks(links, report) {
  for (const link of links) {
    if (link.private) report("link-private", `{@link ${link.raw}} points at a non-public symbol`, link.raw);
    else if (link.target === undefined) report("unresolved-link", `unresolved {@link ${link.raw}}`, link.raw);
  }
}

/**
 * Use the same one-to-one tag assignment as the reference renderer.
 * @param {readonly ApiParam[]} params
 * @param {Record<string, string>} paramDocs
 * @param {Report} report
 */
function checkParams(params, paramDocs, report) {
  const tagNames = paramTagNames(params, paramDocs);
  params.forEach((param, i) => {
    const tagName = tagNames[i];
    if (tagName === undefined) report("param", `missing @param ${param.name}`, param.name);
    else if (!paramDocs[tagName]?.trim()) report("param", `empty @param ${tagName}`, param.name);
  });
  checkParamNames(tagNames, paramDocs, report);
}

/**
 * @param {string} kind
 * @param {Record<string, string>} paramDocs
 * @param {Report} report
 */
function reportHiddenParams(kind, paramDocs, report) {
  for (const name of Object.keys(paramDocs)) {
    report("unrendered-tag", `@param ${name} is not rendered on ${kind}; describe parameters in prose instead`, `param:${name}`);
  }
}

/**
 * @param {readonly (string | undefined)[]} tagNames
 * @param {Record<string, string>} paramDocs
 * @param {Report} report
 */
function checkParamNames(tagNames, paramDocs, report) {
  const used = new Set(tagNames);
  for (const name of Object.keys(paramDocs)) {
    if (used.has(name)) continue;
    report("param-unknown", `@param ${name} does not match any parameter`, name);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Why a non-empty summary is rejected, or `undefined` when it is a sentence.
 * @param {string} summary
 * @returns {string | undefined}
 */
function summaryProblem(summary) {
  if (!HAS_WORD.test(summary)) return SUMMARY_SENTENCE_MESSAGE;
  return SUMMARY_END.test(summary) ? undefined : SUMMARY_END_MESSAGE;
}

/**
 * The home entry of a symbol that is checked there: own (non-external) and canonical in its home.
 * @param {ApiModel} model
 * @param {ApiSymbol} symbol
 * @returns {ApiEntry | undefined}
 */
function canonicalEntry(model, symbol) {
  if (symbol.external) return undefined;
  const entry = model.entries.find((e) => e.slug === symbol.home);
  return entry?.exports.some((e) => e.symbolId === symbol.id && e.canonical) ? entry : undefined;
}

/**
 * `declPath` prefixes are package-root-relative; a leading `./` is accepted.
 * @param {string} prefix
 */
function normalizeDeclPath(prefix) {
  return prefix.replace(/^(?:\.\/)+/, "");
}

/**
 * The source file holding an Entry Point's `@packageDocumentation` comment: `dist/<x>/index.d.ts` → `src/<x>/index.ts`
 * (the `.` entry → `src/index.ts`); other layouts (fixtures) name the declaration file itself.
 * @param {ApiEntry} entry
 */
function entrySourceFile(entry) {
  return entry.typesFile.startsWith("dist/") ? `src/${entry.typesFile.slice("dist/".length).replace(/\.d\.ts$/, ".ts")}` : entry.typesFile;
}

/**
 * Functions, callable consts, components and constructible non-error classes need a Doc Example; icons are exempt.
 * @param {ApiSymbol} symbol
 */
function needsExample(symbol) {
  switch (symbol.kind) {
    case "function":
    case "component":
      return true;
    case "const":
      return symbol.callable;
    case "class":
      return !symbol.isError && !!symbol.constructible;
    default:
      return false;
  }
}

/**
 * Interfaces and type aliases named `*Options`, `*Config`, `*Init` or `*Settings`.
 * @param {ApiSymbol} symbol
 */
function isOptionOwner(symbol) {
  return (symbol.kind === "interface" || symbol.kind === "type") && OPTION_OWNER.test(symbol.name);
}

/**
 * @param {RuleId} rule
 * @param {string} specifier
 * @param {string} symbol
 * @param {string | undefined} member
 * @param {string | undefined} detail
 * @param {string} message
 * @param {ApiLocation} location
 * @returns {Violation}
 */
function violation(rule, specifier, symbol, member, detail, message, location) {
  /** @type {Violation} */
  const v = { rule, specifier, symbol, message, location };
  if (member !== undefined) v.member = member;
  if (detail !== undefined) v.detail = detail;
  return v;
}
