// @ts-check
// API Model over the built declarations of every `package.json#exports` Entry Point (#83):
//   - typesEntries: one EntryDescriptor per exports entry that has a `types` condition.
//   - loadApiModel: one ts.Program over every types file → a JSON-serializable ApiModel with Canonical
//     Homes, kinds, members, parsed TSDoc, resolved {@link} targets and `src/` locations.
//   - headingSlug / exportAnchor / groupOf / groupedHomeSymbols: API Reference page layout, shared with
//     the renderer so anchors always match the ids DocProse generates.
//   - decodeVlq: tiny source-map VLQ decoder (maps `.d.ts` lines back to `src/` lines).
// Private helpers live in ./api-model/: common (context, printing, locations), members (member walking),
// tsdoc (doc parsing), links ({@link} resolution) and source-map.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import ts from "typescript";
import { isOwnFile, locationOf, posixRelative, print, printFlat } from "./api-model/common.mjs";
import { resolveEntryLinks, resolveSymbolLinks } from "./api-model/links.mjs";
import { membersOf, paramFromNode } from "./api-model/members.mjs";
import { buildDoc, emptyDoc, stripMargin } from "./api-model/tsdoc.mjs";

export { decodeVlq } from "./api-model/source-map.mjs";

/** @typedef {import("./api-model.d.mts").ApiEntry} ApiEntry */
/** @typedef {import("./api-model.d.mts").ApiGroup} ApiGroup */
/** @typedef {import("./api-model.d.mts").ApiKind} ApiKind */
/** @typedef {import("./api-model.d.mts").ApiModel} ApiModel */
/** @typedef {import("./api-model.d.mts").ApiParam} ApiParam */
/** @typedef {import("./api-model.d.mts").ApiSymbol} ApiSymbol */
/** @typedef {import("./api-model.d.mts").EntryDescriptor} EntryDescriptor */
/** @typedef {import("./api-model/common.mjs").Ctx} Ctx */
/** @typedef {import("./api-model/common.mjs").Exporter} Exporter */
/** @typedef {import("./api-model/common.mjs").Rec} Rec */

/** @type {ts.CompilerOptions} */
const COMPILER_OPTIONS = {
  skipLibCheck: true,
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  jsx: ts.JsxEmit.Preserve,
  jsxImportSource: "solid-js",
};

/** Page group order of the API Reference. */
export const GROUP_TITLES = Object.freeze([
  "Functions",
  "Components",
  "Classes",
  "Constants",
  "Interfaces",
  "Types",
  "Enums",
  "Namespaces",
  "Icons",
]);

/** @type {Record<ApiKind, string>} */
const KIND_GROUPS = {
  function: "Functions",
  component: "Components",
  class: "Classes",
  const: "Constants",
  interface: "Interfaces",
  type: "Types",
  enum: "Enums",
  namespace: "Namespaces",
  icon: "Icons",
};

const SIGNATURE_MAX_LINES = 40;
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/;

// ---------------------------------------------------------------------------------------------------------------------
// Public helpers
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Group title of a symbol on its API Reference page. Callable consts are listed with functions.
 * @param {ApiSymbol} symbol
 * @returns {string}
 */
export function groupOf(symbol) {
  if (symbol.kind === "function" || (symbol.kind === "const" && symbol.callable)) return "Functions";
  return KIND_GROUPS[symbol.kind];
}

/**
 * Port of `slugify` in site/src/docs/doc-prose.tsx — keep byte-identical behavior.
 * @param {string} text
 * @returns {string}
 */
export function headingSlug(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]*>/g, "")
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/**
 * Base anchor of an export heading (`` ### `name` ``) before page-level deduplication.
 * @param {string} name
 * @returns {string}
 */
export const exportAnchor = (name) => headingSlug(`\`${name}\``);

/**
 * One descriptor per `package.json#exports` entry with a `types` condition, in exports order.
 * @param {{ name: string, exports?: Record<string, unknown> }} pkgJson
 * @param {string} packageRoot
 * @returns {EntryDescriptor[]}
 */
export function typesEntries(pkgJson, packageRoot) {
  /** @type {EntryDescriptor[]} */
  const out = [];
  const exportsField = pkgJson.exports;
  if (!exportsField || typeof exportsField !== "object") return out;
  for (const [key, value] of Object.entries(exportsField)) {
    if (!value || typeof value !== "object") continue;
    const types = /** @type {Record<string, unknown>} */ (value).types;
    if (typeof types !== "string") continue;
    const sub = key === "." ? "" : key.replace(/^\.\//, "");
    out.push({
      key,
      specifier: sub ? `${pkgJson.name}/${sub}` : pkgJson.name,
      slug: sub ? sub.replaceAll("/", "-") : "kit",
      typesFile: resolve(packageRoot, types),
    });
  }
  return out;
}

/**
 * Canonical symbols of one home page, bucketed by group in GROUP_TITLES order and sorted by name.
 * @param {ApiModel} model
 * @param {string} slug
 * @returns {ApiGroup[]}
 */
export function groupedHomeSymbols(model, slug) {
  /** @type {Map<string, ApiSymbol[]>} */
  const buckets = new Map(GROUP_TITLES.map((title) => [title, []]));
  for (const symbol of Object.values(model.symbols)) {
    if (symbol.home !== slug || symbol.external) continue;
    buckets.get(groupOf(symbol))?.push(symbol);
  }
  return GROUP_TITLES.flatMap((title) => {
    const symbols = (buckets.get(title) ?? []).sort((a, b) => compareNames(a.name, b.name));
    return symbols.length ? [{ title, symbols }] : [];
  });
}

/**
 * Builds the API Model of the package at `packageRoot` from its built `.d.ts` files.
 * @param {{ packageRoot: string, entries?: EntryDescriptor[] }} options
 * @returns {ApiModel}
 */
export function loadApiModel({ packageRoot, entries }) {
  const root = resolve(packageRoot);
  const pkg = /** @type {{ name: string, version: string, exports?: Record<string, unknown> }} */ (
    JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"))
  );
  const descriptors = entries ?? typesEntries(pkg, root);
  for (const entry of descriptors) {
    if (!existsSync(entry.typesFile)) {
      throw new Error(`api-model: types file missing: ${posixRelative(root, entry.typesFile)}. Run \`npm run build\` first.`);
    }
  }

  const host = ts.createCompilerHost(COMPILER_OPTIONS);
  host.getCurrentDirectory = () => root;
  const program = ts.createProgram({ rootNames: descriptors.map((e) => e.typesFile), options: COMPILER_OPTIONS, host });
  /** @type {Ctx} */
  const ctx = {
    root,
    checker: program.getTypeChecker(),
    printer: ts.createPrinter({ removeComments: true }),
    recs: new Map(),
    byName: new Map(),
    sourceMaps: new Map(),
    scopes: new Map(),
    docSources: new WeakMap(),
    typeParamDocs: new WeakMap(),
    secondaryDocs: new WeakMap(),
  };

  assertResolvedReexports(ctx, program);
  collectExports(ctx, program, descriptors);
  assignHomes(ctx);

  /** @type {Record<string, ApiSymbol>} */
  const symbols = {};
  for (const rec of ctx.recs.values()) {
    if (symbols[rec.id]) throw new Error(`api-model: duplicate symbol id ${rec.id}`);
    rec.symbol = rec.external ? externalSymbol(ctx, rec) : ownSymbol(ctx, rec);
    symbols[rec.id] = rec.symbol;
  }

  const model = {
    packageRoot: root,
    packageName: pkg.name,
    version: pkg.version,
    entries: descriptors.map((entry) => buildEntry(ctx, program, entry)),
    symbols,
  };
  assignAnchors(ctx, model);
  for (const symbol of Object.values(symbols)) resolveSymbolLinks(ctx, symbol);
  descriptors.forEach((descriptor, i) => {
    const sf = program.getSourceFile(descriptor.typesFile);
    const entry = /** @type {ApiEntry} */ (model.entries[i]);
    if (sf) resolveEntryLinks(ctx, entry, sf);
  });
  return model;
}

/**
 * Fails fast on stale or partial build output: every relative import/export specifier in a declaration file
 * inside the package root must resolve, and so must every name it imports or re-exports.
 * @param {Ctx} ctx
 * @param {ts.Program} program
 */
function assertResolvedReexports(ctx, program) {
  const { checker } = ctx;
  for (const sf of program.getSourceFiles()) {
    if (!isOwnFile(ctx.root, sf.fileName)) continue;
    /** @param {string} message */
    const stale = (message) =>
      new Error(
        `api-model: ${posixRelative(ctx.root, sf.fileName)}: ${message}. ` +
          "The build output is stale or partial; run `npm run build`.",
      );
    for (const statement of sf.statements) {
      const isReexport = ts.isExportDeclaration(statement);
      if (!isReexport && !(ts.isImportDeclaration(statement) && statement.importClause)) continue;
      const specifier = /** @type {ts.ExportDeclaration | ts.ImportDeclaration} */ (statement).moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier) || !/^\.\.?\//.test(specifier.text)) continue;
      const moduleSymbol = checker.getSymbolAtLocation(specifier);
      if (!moduleSymbol) throw stale(`cannot resolve "${specifier.text}"`);
      for (const name of importedNames(statement)) {
        if (!checker.tryGetMemberInModuleExports(name, moduleSymbol)) {
          throw stale(`"${name}" is not exported by "${specifier.text}"`);
        }
      }
    }
  }
}

/**
 * Names a relative import or re-export takes from its module (`default` for a default import); namespace forms
 * (`export *`, `import * as`) take none.
 * @param {ts.ExportDeclaration | ts.ImportDeclaration} statement
 * @returns {string[]}
 */
function importedNames(statement) {
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    return clause && ts.isNamedExports(clause) ? clause.elements.map((e) => (e.propertyName ?? e.name).text) : [];
  }
  const clause = statement.importClause;
  if (!clause) return [];
  const names = clause.name ? ["default"] : [];
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamedImports(bindings)) names.push(...bindings.elements.map((e) => (e.propertyName ?? e.name).text));
  return names;
}

// ---------------------------------------------------------------------------------------------------------------------
// Exports, identities and Canonical Homes
// ---------------------------------------------------------------------------------------------------------------------

/**
 * @param {Ctx} ctx
 * @param {ts.Program} program
 * @param {EntryDescriptor[]} descriptors
 */
function collectExports(ctx, program, descriptors) {
  const { checker } = ctx;
  for (const entry of descriptors) {
    const sf = program.getSourceFile(entry.typesFile);
    const moduleSymbol = sf && checker.getSymbolAtLocation(sf);
    if (!moduleSymbol) {
      throw new Error(
        `api-model: ${posixRelative(ctx.root, entry.typesFile)} is not a module (no imports or exports). ` +
          "The build output is stale or partial; run `npm run build`.",
      );
    }
    const exported = checker.getExportsOfModule(moduleSymbol);
    for (const exp of exported) {
      const target = exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
      const declarations = target.declarations ?? [];
      const ownDecls = declarations.filter((d) => isOwnFile(ctx.root, d.getSourceFile().fileName));
      /** @type {Rec["external"]} */
      let external;
      /** @type {ts.Symbol | string} */
      let key = target;
      if (ownDecls.length === 0) {
        external = externalOrigin(checker, exp, target);
        if (declarations.length === 0) key = `external:${external.pkg}#${external.name}`;
      }
      let rec = ctx.recs.get(key);
      if (!rec) {
        rec = {
          target: declarations.length ? target : undefined,
          external,
          ownDecls,
          exporters: [],
          home: "",
          name: "",
          id: "",
        };
        ctx.recs.set(key, rec);
      }
      rec.exporters.push({ entry, name: exp.name, exp });
      const named = ctx.byName.get(exp.name) ?? [];
      if (!named.includes(rec)) named.push(rec);
      ctx.byName.set(exp.name, named);
    }
  }
}

/**
 * Home = exporter whose types directory is the longest prefix of the declaration file (first exporter otherwise).
 * External re-exports live on the first exporting entry and are never canonical.
 * @param {Ctx} ctx
 */
function assignHomes(ctx) {
  for (const rec of ctx.recs.values()) {
    const first = /** @type {Exporter} */ (rec.exporters[0]);
    if (rec.external) {
      rec.home = first.entry.slug;
      rec.name = rec.external.name;
      rec.id = `external:${rec.external.pkg}#${rec.external.name}`;
      continue;
    }
    const declFile = resolve(/** @type {ts.Declaration} */ (rec.ownDecls[0]).getSourceFile().fileName);
    let best = first;
    let bestLength = -1;
    for (const exporter of rec.exporters) {
      const dir = dirname(exporter.entry.typesFile) + sep;
      if (declFile.startsWith(dir) && dir.length > bestLength) {
        best = exporter;
        bestLength = dir.length;
      }
    }
    rec.home = best.entry.slug;
    rec.name = best.name;
    rec.id = `${rec.home}#${rec.name}`;
  }
}

/**
 * Package and original name of a re-export that has no declaration inside the package.
 * @param {ts.TypeChecker} checker
 * @param {ts.Symbol} exp
 * @param {ts.Symbol} target
 * @returns {{ pkg: string, name: string }}
 */
function externalOrigin(checker, exp, target) {
  const declFile = target.declarations?.[0]?.getSourceFile().fileName;
  const fromPath = declFile && packageFromPath(declFile);
  if (fromPath) return { pkg: fromPath, name: target.name };
  // Unresolvable module: walk the alias chain to the first bare module specifier.
  /** @type {ts.Symbol | undefined} */
  let current = exp;
  const seen = new Set();
  while (current && current.flags & ts.SymbolFlags.Alias && !seen.has(current)) {
    seen.add(current);
    const decl = current.declarations?.[0];
    const specifier = decl && moduleSpecifierOf(decl);
    if (decl && specifier && !specifier.startsWith(".") && !specifier.startsWith("/")) {
      return { pkg: packageFromSpecifier(specifier), name: importedName(decl) ?? current.name };
    }
    current = checker.getImmediateAliasedSymbol(current);
  }
  return { pkg: "unknown", name: exp.name };
}

/**
 * @param {string} file
 * @returns {string | undefined}
 */
function packageFromPath(file) {
  const normalized = file.replaceAll("\\", "/");
  const index = normalized.lastIndexOf("/node_modules/");
  if (index < 0) return undefined;
  const [first = "", second = ""] = normalized.slice(index + "/node_modules/".length).split("/");
  if (first === "@types") return second.includes("__") ? `@${second.replace("__", "/")}` : second;
  return first.startsWith("@") ? `${first}/${second}` : first;
}

/**
 * @param {string} specifier
 * @returns {string}
 */
function packageFromSpecifier(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : /** @type {string} */ (parts[0]);
}

/**
 * Module specifier of the import/export declaration that owns `decl`, if any.
 * @param {ts.Node} decl
 * @returns {string | undefined}
 */
function moduleSpecifierOf(decl) {
  /** @type {ts.Node | undefined} */
  let node = decl;
  while (node && !ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) node = node.parent;
  const specifier = node && /** @type {ts.ImportDeclaration | ts.ExportDeclaration} */ (node).moduleSpecifier;
  return specifier && ts.isStringLiteral(specifier) ? specifier.text : undefined;
}

/**
 * @param {ts.Node} decl
 * @returns {string | undefined}
 */
function importedName(decl) {
  if (ts.isImportSpecifier(decl) || ts.isExportSpecifier(decl)) return (decl.propertyName ?? decl.name).text;
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Symbols
// ---------------------------------------------------------------------------------------------------------------------

/**
 * @param {Ctx} ctx
 * @param {Rec} rec
 * @returns {ApiSymbol}
 */
function externalSymbol(ctx, rec) {
  const home = /** @type {Exporter} */ (rec.exporters.find((e) => e.entry.slug === rec.home) ?? rec.exporters[0]);
  const specifierDecl = home.exp.declarations?.[0];
  const targetDecl = rec.target?.declarations?.[0];
  /** @type {ApiKind} */
  let kind = targetDecl ? syntacticKind(targetDecl) : "const";
  if (!targetDecl && aliasChainIsTypeOnly(ctx.checker, home.exp)) kind = "type";
  return {
    id: rec.id,
    name: rec.name,
    home: rec.home,
    anchor: "",
    kind,
    isError: false,
    callable: false,
    external: rec.external?.pkg,
    returnKind: "none",
    signatures: [],
    typeParams: [],
    params: [],
    members: [],
    doc: emptyDoc(),
    location: specifierDecl ? locationOf(ctx, specifierDecl) : { dts: "", line: 0 },
  };
}

/**
 * @param {ts.TypeChecker} checker
 * @param {ts.Symbol} exp
 */
function aliasChainIsTypeOnly(checker, exp) {
  /** @type {ts.Symbol | undefined} */
  let current = exp;
  const seen = new Set();
  while (current && current.flags & ts.SymbolFlags.Alias && !seen.has(current)) {
    seen.add(current);
    const decl = current.declarations?.[0];
    if (decl && ts.isTypeOnlyImportOrExportDeclaration(decl)) return true;
    current = checker.getImmediateAliasedSymbol(current);
  }
  return false;
}

/** @type {((node: ts.Node) => boolean)[]} */
const DECLARATION_PRIORITY = [
  ts.isClassDeclaration,
  ts.isFunctionDeclaration,
  ts.isVariableDeclaration,
  ts.isEnumDeclaration,
  ts.isInterfaceDeclaration,
  ts.isTypeAliasDeclaration,
  ts.isModuleDeclaration,
];

/**
 * @param {ts.Node} decl
 * @returns {ApiKind}
 */
function syntacticKind(decl) {
  if (ts.isClassDeclaration(decl)) return "class";
  if (ts.isFunctionDeclaration(decl)) return "function";
  if (ts.isVariableDeclaration(decl)) return "const";
  if (ts.isInterfaceDeclaration(decl)) return "interface";
  if (ts.isTypeAliasDeclaration(decl)) return "type";
  if (ts.isEnumDeclaration(decl)) return "enum";
  return "namespace";
}

/**
 * @param {Ctx} ctx
 * @param {Rec} rec
 * @returns {ApiSymbol}
 */
function ownSymbol(ctx, rec) {
  const { checker } = ctx;
  const target = /** @type {ts.Symbol} */ (rec.target);
  const primary = /** @type {ts.Declaration} */ (
    DECLARATION_PRIORITY.map((is) => rec.ownDecls.find(is)).find(Boolean) ?? rec.ownDecls[0]
  );
  const sf = primary.getSourceFile();

  /** @type {ApiKind} */
  let kind = syntacticKind(primary);
  /** @type {readonly ts.Signature[]} */
  let signatures = [];
  if (ts.isFunctionDeclaration(primary) || ts.isVariableDeclaration(primary)) {
    signatures = checker.getSignaturesOfType(checker.getTypeOfSymbol(target), ts.SignatureKind.Call);
  }
  const callable = signatures.length > 0 && kind !== "class";
  const rendersJsx = callable && PASCAL_CASE.test(rec.name) && signatures.every((s) => returnsJsxElement(checker, s));
  if (rendersJsx) {
    const typeText = ts.isVariableDeclaration(primary) ? (primary.type?.getText(sf) ?? "") : "";
    const isIcon = /^Icon[A-Z]/.test(rec.name) && typeText.replace(/import\("[^"]*"\)\./g, "") === "Component<IconProps>";
    kind = isIcon ? "icon" : "component";
  }

  /** @type {ApiSymbol["returnKind"]} */
  let returnKind = "none";
  if (rendersJsx) returnKind = "element";
  else if (callable) returnKind = signatures.every((s) => returnsVoid(checker, s)) ? "void" : "value";

  const docDecls = [primary, ...rec.ownDecls.filter((d) => d !== primary)];
  const doc = buildDoc(ctx, docDecls);
  const params = callable ? signatureParams(ctx, signatures, primary) : [];

  /** @type {ApiSymbol} */
  const symbol = {
    id: rec.id,
    name: rec.name,
    home: rec.home,
    anchor: "",
    kind,
    isError: ts.isClassDeclaration(primary) && extendsError(checker, target),
    callable,
    returnKind,
    signatures: printSignatures(ctx, rec, primary),
    typeParams: typeParamsOf(primary),
    params,
    members: membersOf(ctx, docDecls),
    doc,
    location: locationOf(ctx, primary),
  };
  if (ts.isClassDeclaration(primary)) {
    symbol.constructible = !(ts.getCombinedModifierFlags(primary) & ts.ModifierFlags.Abstract) &&
      checker.getTypeOfSymbol(target).getConstructSignatures().some((signature) => {
        // Implicit constructors have no declaration. Inherited signatures retain the base constructor.
        const decl = signature.getDeclaration();
        return !decl || !(ts.getCombinedModifierFlags(decl) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected));
      });
  }
  if (callable) {
    const types = new Set(signatures.map((signature) => {
      const type = returnTypeText(ctx, signature);
      return rendersJsx && type === "Element" ? "JSX.Element" : type;
    }));
    if (types.size > 1) types.delete("void");
    const arms = [...types];
    symbol.returns = { type: (arms.length > 1 ? arms.map(unionArm) : arms).join(" | ") };
  }
  return symbol;
}

/**
 * Function, constructor and conditional types bind more loosely than a union.
 * @param {string} arm
 */
function unionArm(arm) {
  const file = ts.createSourceFile("ret.ts", `type _ = ${arm};`, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const alias = file.statements[0];
  if (!alias || !ts.isTypeAliasDeclaration(alias)) return arm;
  return ts.isFunctionOrConstructorTypeNode(alias.type) || ts.isConditionalTypeNode(alias.type) ? `(${arm})` : arm;
}

/**
 * @param {ts.TypeChecker} checker
 * @param {ts.Signature} signature
 */
function returnsJsxElement(checker, signature) {
  const type = checker.getReturnTypeOfSignature(signature);
  const symbol = type.aliasSymbol ?? type.getSymbol();
  if (symbol && checker.getFullyQualifiedName(symbol).endsWith("JSX.Element")) return true;
  const node = signature.getDeclaration()?.type;
  return !!node && /(?:^|\.)JSX\.Element$/.test(node.getText());
}

/**
 * @param {ts.TypeChecker} checker
 * @param {ts.Signature} signature
 */
function returnsVoid(checker, signature) {
  const type = checker.getReturnTypeOfSignature(signature);
  if (type.flags & (ts.TypeFlags.Void | ts.TypeFlags.Never)) return true;
  if (type.getSymbol()?.name !== "Promise" || !(getObjectFlags(type) & ts.ObjectFlags.Reference)) return false;
  const [inner] = checker.getTypeArguments(/** @type {ts.TypeReference} */ (type));
  return !!inner && (inner.flags & ts.TypeFlags.Void) !== 0;
}

/**
 * @param {ts.Type} type
 * @returns {number}
 */
function getObjectFlags(type) {
  return type.flags & ts.TypeFlags.Object ? /** @type {ts.ObjectType} */ (type).objectFlags : 0;
}

/**
 * True when the class extends the lib `Error` (transitively).
 * @param {ts.TypeChecker} checker
 * @param {ts.Symbol} symbol
 */
function extendsError(checker, symbol) {
  /** @type {ts.Type | undefined} */
  let type = checker.getDeclaredTypeOfSymbol(symbol);
  const seen = new Set();
  while (type && !seen.has(type)) {
    seen.add(type);
    const objectFlags = getObjectFlags(type);
    /** @type {ts.Type} */
    const declared = objectFlags & ts.ObjectFlags.Reference ? /** @type {ts.TypeReference} */ (type).target : type;
    if (!(getObjectFlags(declared) & (ts.ObjectFlags.Class | ts.ObjectFlags.Interface))) return false;
    /** @type {ts.BaseType | undefined} */
    const base = checker.getBaseTypes(/** @type {ts.InterfaceType} */ (declared))[0];
    if (!base) return false;
    const baseSymbol = base.getSymbol();
    const isLibError =
      baseSymbol?.name === "Error" &&
      (baseSymbol.declarations ?? []).some((d) => isDefaultLibFile(d.getSourceFile()));
    if (isLibError) return true;
    type = base;
  }
  return false;
}

/**
 * @param {ts.SourceFile} sf
 */
function isDefaultLibFile(sf) {
  return sf.hasNoDefaultLib || /[\\/]typescript[\\/]lib[\\/]lib\.[^\\/]*\.d\.ts$/.test(sf.fileName);
}

/**
 * Parameters pooled across every call signature (overloads), first occurrence of a name wins.
 * @param {Ctx} ctx
 * @param {readonly ts.Signature[]} signatures
 * @param {ts.Node} location
 * @returns {ApiParam[]}
 */
function signatureParams(ctx, signatures, location) {
  /** @type {ApiParam[]} */
  const params = [];
  const seen = new Set();
  for (const signature of signatures) {
    signature.parameters.forEach((parameter) => {
      const node = parameter.valueDeclaration;
      const param = node && ts.isParameter(node) && isOwnFile(ctx.root, node.getSourceFile().fileName)
        ? paramFromNode(ctx, node)
        : {
            name: parameter.name,
            type: ctx.checker.typeToString(ctx.checker.getTypeOfSymbolAtLocation(parameter, location)),
            optional: !!(parameter.flags & ts.SymbolFlags.Optional),
            binding: false,
          };
      if (seen.has(param.name)) return;
      seen.add(param.name);
      params.push(param);
    });
  }
  return params;
}

/**
 * @param {Ctx} ctx
 * @param {ts.Signature} signature
 */
function returnTypeText(ctx, signature) {
  const decl = signature.getDeclaration();
  if (decl?.type && isOwnFile(ctx.root, decl.getSourceFile().fileName)) return printFlat(ctx, decl.type);
  return ctx.checker.typeToString(ctx.checker.getReturnTypeOfSignature(signature));
}

/**
 * @param {ts.Declaration} decl
 * @returns {{ name: string }[]}
 */
function typeParamsOf(decl) {
  const typeParameters = /** @type {{ typeParameters?: ts.NodeArray<ts.TypeParameterDeclaration> }} */ (decl).typeParameters;
  return (typeParameters ?? []).map((p) => ({ name: p.name.text }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------------------------------------------------

/**
 * @param {string} text
 */
function capLines(text) {
  const lines = text.split("\n");
  if (lines.length <= SIGNATURE_MAX_LINES) return text;
  const marker = "// … truncated";
  const prefix = lines.slice(0, SIGNATURE_MAX_LINES - 1).join("\n");
  // The printer can put the end of one arm and the start of the next on the same line.
  // Parse the printed text so arm offsets account for formatting and public-name rewrites.
  const [statement] = ts.createSourceFile("signature.d.ts", text, ts.ScriptTarget.Latest).statements;
  let type;
  if (statement && ts.isVariableStatement(statement)) type = statement.declarationList.declarations[0]?.type;
  else if (statement && (ts.isTypeAliasDeclaration(statement) || ts.isFunctionDeclaration(statement))) type = statement.type;
  if (type && ts.isUnionTypeNode(type)) {
    let end = 0;
    for (const arm of type.types) {
      if (arm.end > prefix.length) break;
      end = arm.end;
    }
    return end ? `${text.slice(0, end)}\n${marker}` : marker;
  }
  return `${prefix}\n${marker}`;
}

/**
 * @param {string} text
 */
function stripExport(text) {
  return text.replace(/^(?:export )?(?:declare )?(?:default )?/, "");
}

/**
 * Replaces the declared name after `keyword` with the public export name (`export { local as renamed }`).
 * @param {string} text
 * @param {string} keyword
 * @param {string | undefined} local
 * @param {string} name
 */
function publicHead(text, keyword, local, name) {
  return local && local !== name && text.startsWith(`${keyword} ${local}`)
    ? `${keyword} ${name}${text.slice(keyword.length + 1 + local.length)}`
    : text;
}

/**
 * @param {Ctx} ctx
 * @param {Rec} rec
 * @param {ts.Declaration} primary
 * @returns {string[]}
 */
function printSignatures(ctx, rec, primary) {
  if (ts.isFunctionDeclaration(primary)) {
    return rec.ownDecls
      .filter(ts.isFunctionDeclaration)
      .map((d) => capLines(publicHead(stripExport(print(ctx, d)), "function", d.name?.text, rec.name)));
  }
  if (ts.isVariableDeclaration(primary)) {
    const listFlags = primary.parent.flags;
    const keyword = listFlags & ts.NodeFlags.Const ? "const" : listFlags & ts.NodeFlags.Let ? "let" : "var";
    const type = primary.type ? `: ${print(ctx, primary.type)}` : "";
    const init = primary.initializer ? ` = ${print(ctx, primary.initializer)}` : "";
    return [capLines(`${keyword} ${rec.name}${type}${init};`)];
  }
  if (ts.isTypeAliasDeclaration(primary)) {
    return [capLines(publicHead(stripExport(print(ctx, primary)), "type", primary.name.text, rec.name))];
  }
  if (ts.isClassDeclaration(primary) || ts.isInterfaceDeclaration(primary)) {
    const isAbstract = ts.getCombinedModifierFlags(primary) & ts.ModifierFlags.Abstract;
    const keyword = ts.isClassDeclaration(primary) ? `${isAbstract ? "abstract " : ""}class` : "interface";
    const typeParams = primary.typeParameters?.length
      ? `<${primary.typeParameters.map((p) => print(ctx, p)).join(", ")}>`
      : "";
    const heritage = (primary.heritageClauses ?? []).map((h) => printFlat(ctx, h).trim()).join(" ");
    return [`${keyword} ${rec.name}${typeParams}${heritage ? ` ${heritage}` : ""}`];
  }
  if (ts.isEnumDeclaration(primary)) {
    const isConst = ts.getCombinedModifierFlags(primary) & ts.ModifierFlags.Const;
    return [`${isConst ? "const " : ""}enum ${rec.name}`];
  }
  return [`namespace ${rec.name}`];
}

// ---------------------------------------------------------------------------------------------------------------------
// Entries and anchors
// ---------------------------------------------------------------------------------------------------------------------

/**
 * @param {Ctx} ctx
 * @param {ts.Program} program
 * @param {EntryDescriptor} descriptor
 * @returns {ApiEntry}
 */
function buildEntry(ctx, program, descriptor) {
  const typesFile = posixRelative(ctx.root, descriptor.typesFile);
  /** @type {ApiEntry["exports"]} */
  const exported = [];
  for (const rec of ctx.recs.values()) {
    for (const exporter of rec.exporters) {
      if (exporter.entry !== descriptor) continue;
      const canonical = !rec.external && rec.home === descriptor.slug && exporter.name === rec.name;
      exported.push({ name: exporter.name, symbolId: rec.id, canonical });
    }
  }
  exported.sort((a, b) => compareNames(a.name, b.name));

  /** @type {ApiEntry} */
  const entry = {
    key: descriptor.key,
    specifier: descriptor.specifier,
    slug: descriptor.slug,
    typesFile,
    summaryLocation: { dts: typesFile, line: 1 },
    links: [],
    exports: exported,
  };
  const sf = program.getSourceFile(descriptor.typesFile);
  const summary = sf && packageSummary(sf);
  if (summary) entry.summary = summary;

  const homes = new Set(
    exported.filter((e) => !e.symbolId.startsWith("external:")).map((e) => homeOfId(e.symbolId)),
  );
  const [onlyHome] = homes;
  if (exported.length > 0 && exported.every((e) => !e.canonical) && homes.size === 1 && onlyHome && onlyHome !== descriptor.slug) {
    entry.aliasOf = onlyHome;
  }
  return entry;
}

/**
 * @param {string} id
 */
function homeOfId(id) {
  return id.slice(0, id.indexOf("#"));
}

/**
 * Summary from the leading `@packageDocumentation` comment of an entry file.
 * @param {ts.SourceFile} sf
 * @returns {string | undefined}
 */
function packageSummary(sf) {
  for (const range of ts.getLeadingCommentRanges(sf.text, 0) ?? []) {
    const comment = sf.text.slice(range.pos, range.end);
    if (!comment.startsWith("/**") || !comment.includes("@packageDocumentation")) continue;
    const inner = stripMargin(comment.slice(3, -2));
    const cut = inner.search(/(?:^|\n)\s*@\w|@packageDocumentation/);
    const summary = (cut < 0 ? inner : inner.slice(0, cut)).replace(/\s+/g, " ").trim();
    return summary || undefined;
  }
  return undefined;
}

/**
 * Simulates DocProse heading ids over each home page in render order: Contents, groups, symbols, Re-exports.
 * @param {Ctx} ctx
 * @param {ApiModel} model
 */
function assignAnchors(ctx, model) {
  for (const entry of model.entries) {
    const groups = groupedHomeSymbols(model, entry.slug);
    const hasReexports = entry.exports.some((e) => !e.canonical);
    if (groups.length === 0 && !hasReexports) continue;
    /** @type {Set<string>} */
    const used = new Set();
    /** @param {string} text */
    const assign = (text) => {
      const base = headingSlug(text) || "section";
      let slug = base;
      let n = 2;
      while (used.has(slug)) slug = `${base}-${n++}`;
      used.add(slug);
      return slug;
    };
    assign("Contents");
    for (const group of groups) {
      const groupSlug = assign(group.title);
      for (const symbol of group.symbols) {
        symbol.anchor = group.title === "Icons" ? groupSlug : assign(`\`${symbol.name}\``);
      }
    }
    if (hasReexports) {
      const reexports = assign("Re-exports");
      for (const rec of ctx.recs.values()) {
        if (rec.external && rec.symbol && rec.home === entry.slug) rec.symbol.anchor = reexports;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------------------------------------------------

/**
 * @param {string} a
 * @param {string} b
 */
function compareNames(a, b) {
  return a.localeCompare(b, "en", { sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0);
}
