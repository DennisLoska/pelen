import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, publicSpecifier } from "../../scripts/lib/entry-points.mjs";
import { planFor, rulesFor, SURFACES, type SurfaceId } from "../../scripts/lib/verification-matrix.mjs";

// Derives from the real imports which Demo Surfaces can render a file, and compares that with the path map.
// Reach is followed per top-level declaration, so passing through a barrel does not count as use. It can still
// name more than a journey ever shows, because an import says nothing about data: such a case needs a reason here.

interface Exception {
  /** As in the map: `dir/` or a file. */
  readonly paths: readonly string[];
  readonly reason: string;
}

/** Surfaces that import the code and are not selected, because they never show it. */
const SURFACE_EXCEPTIONS: readonly (Exception & { readonly surfaces: readonly SurfaceId[] })[] = [
  {
    paths: ["src/ui/media/", "src/ui/chat/chat-media.tsx", "src/ui/chat/attachment-strip.tsx"],
    surfaces: ["tasks", "eval"],
    reason: "No journey sends or receives media in a sidebar, and the offline evaluations produce no artifacts.",
  },
  {
    paths: ["src/ui/code/"],
    surfaces: ["tasks", "chat"],
    reason: "Offline replies are cards and plain text, never a fenced code block.",
  },
  {
    paths: ["src/ui/primitives/alert.tsx"],
    surfaces: ["tasks", "eval", "settings"],
    reason: "Alerts report failures, and only the chat journey provokes one.",
  },
  {
    paths: ["src/ui/primitives/empty-state.tsx"],
    surfaces: ["settings"],
    reason: "Seeding the evaluation baseline records AI usage, so the usage panel is never empty.",
  },
];

/** Listed as code or UI that the demo does not run or show, although the demo imports it. */
const UNOBSERVED_EXCEPTIONS: readonly Exception[] = [
  {
    paths: [
      "src/rpc/server/routers/ai-settings.ts", "src/rpc/server/routers/system.ts", "src/rpc/server/routers/usage.ts",
      "src/rpc/usage-schemas.ts", "src/chat/server/sessions-handler.ts",
    ],
    reason: "The server only builds these at startup. The client uses REST for settings, usage and telemetry, and tRPC for chat history.",
  },
  {
    paths: [
      "src/ai/usage/memory-ledger.ts", "src/chat/server/ai-settings-store.ts", "src/chat/server/stores/memory-attachments.ts",
      "src/eval/server/stores/",
    ],
    reason: "Defaults that the demo replaces with its own SQLite and file stores.",
  },
  {
    paths: ["src/chat/server/error-map.ts", "src/eval/server/errors.ts"],
    reason: "Runs only when the server fails, and journeys inject failures in the browser.",
  },
  {
    paths: [
      "src/eval/artifact-url.ts", "src/eval/server/scorers/media.ts", "src/ui/eval/eval-artifact-preview.tsx",
    ],
    reason: "The offline evaluations produce no artifacts.",
  },
  {
    paths: ["src/chat/highlight/code.ts", "src/chat/highlight/jsx.ts", "src/chat/highlight/markup.ts"],
    reason: "The demo highlights only JSON and Markdown.",
  },
  {
    paths: ["src/ui/chat/tool-call-pill.tsx"],
    reason: "Pills appear only in the expanded list of steps, which no journey opens.",
  },
  {
    paths: ["src/ai/fs/home.ts", "src/system/native/macos.ts"],
    reason: "Offline Mode sets the path of the login file, and the journeys run on Linux.",
  },
];

const UNOBSERVED_RULES = ["code the demo does not run", "UI without a Demo Surface"];
/** The app mounts its sidebar on several surfaces, but only this journey opens it. */
const SIDEBAR_SURFACE: SurfaceId = "tasks";
const APP = "demo/src/app.tsx";
const CLIENT_ENTRY = "demo/src/main.tsx";
const HOST_ENTRIES = ["demo/server/main.ts", "demo/vite.config.ts"];

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const tracked = new Set(
  execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "src", "demo"], { cwd: repoRoot, encoding: "utf8" })
    .split("\0").filter(Boolean),
);

// --- Modules ---------------------------------------------------------------------------------

/** A name of a module: `*` stands for all its exports. */
interface Target { readonly file: string; readonly name: string }
interface Module {
  /** Local name to what it was imported as. */
  readonly imports: ReadonlyMap<string, Target>;
  readonly exports: ReadonlyMap<string, Target>;
  readonly stars: readonly string[];
  readonly declarations: ReadonlyMap<string, readonly ts.Node[]>;
  /** Statements that run on import, without the declarations. */
  readonly effects: readonly ts.Node[];
}

const ENTRY_FILES = new Map(ENTRY_POINTS.map((entry) =>
  [publicSpecifier(entry), entry.srcDir === "index.ts" ? "src/index.ts" : `src/${entry.srcDir}/index.ts`]));

/** The tracked file behind a specifier, or undefined for packages, built-ins and assets. */
function resolveSpecifier(from: string, specifier: string): string | undefined {
  if (specifier.startsWith("@pelen/kit")) {
    const file = ENTRY_FILES.get(specifier);
    // Stylesheets are the only public specifiers outside the manifest.
    if (!file && !specifier.endsWith(".css")) throw new Error(`${from}: unknown Entry Point ${specifier}`);
    return file;
  }
  if (!specifier.startsWith(".")) return undefined;
  const path = posix.join(posix.dirname(from), specifier);
  const stem = path.replace(/\.js$/, "");
  const file = [path, `${stem}.ts`, `${stem}.tsx`].find((candidate) => tracked.has(candidate));
  if (!file) throw new Error(`${from}: cannot resolve ${specifier}`);
  return /\.tsx?$/.test(file) ? file : undefined;
}

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => (ts.isBindingElement(element) ? boundNames(element.name) : []));
}

/** Names that a statement declares, with the code behind each; undefined for any other statement. */
function declarationsOf(statement: ts.Node): [string, ts.Node][] | undefined {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((item) =>
      boundNames(item.name).map((name): [string, ts.Node] => [name, item]));
  }
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) {
    return [[statement.name?.text ?? "default", statement]];
  }
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) return [];
  return undefined;
}

function readModule(file: string): Module {
  const source = parse(file, readFileSync(join(repoRoot, file), "utf8"));
  const imports = new Map<string, Target>();
  const exports = new Map<string, Target>();
  const stars: string[] = [];
  const declarations = new Map<string, ts.Node[]>();
  const effects: ts.Node[] = [];
  const target = (specifier: ts.Expression | undefined) =>
    specifier && ts.isStringLiteral(specifier) ? resolveSpecifier(file, specifier.text) : undefined;

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const from = target(statement.moduleSpecifier);
      if (!from || !clause || clause.isTypeOnly) continue;
      if (clause.name) imports.set(clause.name.text, { file: from, name: "default" });
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) imports.set(bindings.name.text, { file: from, name: "*" });
      else for (const item of bindings?.elements ?? []) {
        if (!item.isTypeOnly) imports.set(item.name.text, { file: from, name: (item.propertyName ?? item.name).text });
      }
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      const from = target(statement.moduleSpecifier);
      if (!statement.exportClause) {
        if (from) stars.push(from);
      } else if (ts.isNamedExports(statement.exportClause)) {
        for (const item of statement.exportClause.elements) {
          if (!item.isTypeOnly && (from || !statement.moduleSpecifier)) {
            exports.set(item.name.text, { file: from ?? file, name: (item.propertyName ?? item.name).text });
          }
        }
      } else if (from) exports.set(statement.exportClause.name.text, { file: from, name: "*" });
    } else if (ts.isExportAssignment(statement)) {
      declarations.set("default", [statement.expression]);
    } else {
      const declared = declarationsOf(statement);
      if (!declared) effects.push(statement);
      for (const [name, node] of declared ?? []) declarations.set(name, [...(declarations.get(name) ?? []), node]);
    }
  }
  return { imports, exports, stars, declarations, effects };
}

const modules = new Map<string, Module>();
function moduleOf(file: string): Module {
  let found = modules.get(file);
  if (!found) modules.set(file, (found = readModule(file)));
  return found;
}

/** Calls back for every identifier that is used as a value, and for every dynamic import. */
function visitValues(
  root: ts.Node,
  onName: (name: string) => void,
  onImport: (specifier: string) => void = () => undefined,
  skip?: ReadonlySet<ts.Node>,
): void {
  const visit = (node: ts.Node | undefined): void => {
    if (!node || skip?.has(node)) return;
    if (ts.isIdentifier(node)) return onName(node.text);
    if (ts.isPropertyAccessExpression(node)) return visit(node.expression);
    if (ts.isExpressionWithTypeArguments(node)) return visit(node.expression);
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isJsxAttribute(node)) return visit(node.initializer);
    if (ts.isPropertyAssignment(node)) {
      if (ts.isComputedPropertyName(node.name)) visit(node.name);
      return visit(node.initializer);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteral(specifier)) onImport(specifier.text);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
}

// --- Reach -----------------------------------------------------------------------------------

/** Files whose declarations the given code of `file` can use, directly or through other modules. */
function reachOf(file: string, nodes: readonly ts.Node[], skip?: ReadonlySet<ts.Node>): Set<string> {
  const files = new Set<string>();
  const seen = new Set<string>();
  const queue: (() => void)[] = [];

  const useNodes = (from: string, roots: readonly ts.Node[]) => {
    const { imports, declarations } = moduleOf(from);
    for (const root of roots) {
      visitValues(root, (name) => {
        const imported = imports.get(name);
        if (imported) use(imported);
        else if (declarations.has(name)) use({ file: from, name });
      }, (specifier) => {
        const target = resolveSpecifier(from, specifier);
        if (target) use({ file: target, name: "*" });
      }, skip);
    }
  };
  const use = ({ file: from, name }: Target) => {
    const key = `${from}#${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(() => {
      const { exports, stars, declarations, effects } = moduleOf(from);
      if (name === "*") {
        for (const local of [...declarations.keys(), ...exports.keys()]) use({ file: from, name: local });
        for (const star of stars) use({ file: star, name });
        return;
      }
      const own = declarations.get(name);
      const reexport = exports.get(name);
      if (own) {
        if (!files.has(from)) useNodes(from, effects);
        files.add(from);
        useNodes(from, own);
      } else if (reexport) {
        // `export { local }` of an import has no declaration of its own.
        use(moduleOf(reexport.file).imports.get(reexport.name) ?? reexport);
      } else for (const star of stars) use({ file: star, name });
    });
  };
  useNodes(file, nodes);
  for (let next = queue.pop(); next; next = queue.pop()) next();
  return files;
}

/** Everything that running a module can use. */
const reachOfEntry = (file: string) => {
  const { effects, declarations } = moduleOf(file);
  return reachOf(file, [...effects, ...[...declarations.values()].flat()]).add(file);
};

// --- What the app mounts ---------------------------------------------------------------------

function surfaceAt(path: string | undefined): SurfaceId {
  const surface = SURFACES.find((item) => item.path === path);
  if (!surface) throw new Error(`${APP}: no Demo Surface has the path ${path}`);
  return surface.id;
}
function stringsIn(node: ts.Node): string[] {
  const found = ts.isStringLiteral(node) ? [node.text] : [];
  ts.forEachChild(node, (child) => void found.push(...stringsIn(child)));
  return found;
}
function openingOf(node: ts.Node): ts.JsxOpeningLikeElement | undefined {
  if (ts.isJsxElement(node)) return node.openingElement;
  return ts.isJsxSelfClosingElement(node) ? node : undefined;
}
function isFunctionLocal(node: ts.Node): boolean {
  if (ts.isFunctionDeclaration(node)) return true;
  const value = ts.isVariableDeclaration(node) ? node.initializer : undefined;
  return value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
}

/** Splits the workspace component into its views, its sidebar and the shell around them. */
function readMounts() {
  const { declarations } = moduleOf(APP);
  const body = declarations.get("Workspace")?.map((node) => (ts.isFunctionDeclaration(node) ? node.body : undefined))[0];
  if (!body) throw new Error(`${APP}: no function Workspace`);
  const locals = new Map(body.statements.flatMap((statement) => declarationsOf(statement) ?? []));

  const views = new Map<SurfaceId, ts.Node>();
  const sidebar: ts.Node[] = [];
  const find = (node: ts.Node): void => {
    const opening = openingOf(node);
    const tag = opening?.tagName.getText();
    const attribute = (name: string) => {
      const found = opening?.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText() === name);
      if (!found) throw new Error(`${APP}: <${tag}> has no ${name}`);
      return found;
    };
    if (tag === "Match") views.set(surfaceAt(stringsIn(attribute("when"))[0]), node);
    if (tag === "Switch") views.set(surfaceAt("/"), attribute("fallback"));
    if (tag === "ChatSidebar" || tag === "ChatLauncher") sidebar.push(node);
    ts.forEachChild(node, find);
  };
  find(body);

  /**
   * The given code plus the locals of the component behind it. A value such as `renderers` counts where it is
   * passed on. What only a handler uses, such as the voice recorder that every page change stops, is not shown there.
   */
  const withLocals = (roots: readonly ts.Node[]) => {
    const used = new Set(roots);
    const add = (node: ts.Node, inHandler: boolean): void => visitValues(node, (name) => {
      const local = locals.get(name);
      if (!local || used.has(local) || (inHandler && !isFunctionLocal(local))) return;
      used.add(local);
      add(local, inHandler || isFunctionLocal(local));
    });
    for (const root of roots) add(root, false);
    return [...used];
  };
  const hidden = locals.get("hideChat");
  if (!hidden) throw new Error(`${APP}: no hideChat, which says where the sidebar is missing`);
  const withoutSidebar = stringsIn(hidden).map(surfaceAt);
  return {
    views: new Map(Array.from(views, ([surface, node]) => [surface, reachOf(APP, withLocals([node]))])),
    sidebar: reachOf(APP, withLocals(sidebar)),
    shell: reachOf(CLIENT_ENTRY, moduleOf(CLIENT_ENTRY).effects, new Set([...views.values(), ...sidebar])).add(CLIENT_ENTRY),
    sidebarSurfaces: SURFACES.map(({ id }) => id).filter((id) => !withoutSidebar.includes(id)),
  };
}
const mounts = readMounts();

/** What the map must select for a file: its views, the sidebar's journey, or "any" for what only the shell uses. */
function requiredFor(file: string): (SurfaceId | "any")[] {
  const required = SURFACES.map(({ id }) => id).filter(
    (id) => mounts.views.get(id)?.has(file) || (id === SIDEBAR_SURFACE && mounts.sidebar.has(file)),
  );
  return required.length === 0 && mounts.shell.has(file) ? ["any"] : required;
}

// --- Checks ----------------------------------------------------------------------------------

const covers = (paths: readonly string[], file: string) =>
  paths.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path));
const isUnobserved = (file: string) => rulesFor(file).some(({ label }) => UNOBSERVED_RULES.includes(label));
const planned = [...tracked]
  .filter((file) => /^(?:src\/ui|demo\/src)\//.test(file) && !isUnobserved(file))
  .map((file) => ({ file, ...planFor({ changes: [{ status: "modified", path: file }] }) }));
/** `file: surface` for every surface that can show the file although the map does not select it. */
const missing = planned.flatMap(({ file, journeys, shots }) => {
  const selected = new Set<string>([...journeys, ...shots]);
  if (selected.size > 0) selected.add("any");
  return requiredFor(file).filter((surface) => !selected.has(surface)).map((surface) => ({ file, surface }));
});
/** Files whose selected journeys all run on surfaces that cannot show them. Screenshots alone prove no behaviour. */
const withoutJourney = planned.filter(({ file, journeys }) => {
  const required = requiredFor(file);
  return required.length > 0 && !required.some((surface) => surface === "any" || journeys.includes(surface));
});
/** False for modules that only re-export or declare types: they have nothing of their own to show. */
const hasRuntimeCode = (file: string) => {
  const { declarations, effects } = moduleOf(file);
  return declarations.size > 0 || effects.length > 0;
};
const imported = new Set([...HOST_ENTRIES, CLIENT_ENTRY].flatMap((entry) => [...reachOfEntry(entry)]));
const selectedButNotImported = planned.filter(({ file, journeys, shots }) =>
  journeys.length + shots.length > 0 && /\.tsx?$/.test(file) && !imported.has(file) && hasRuntimeCode(file));
const importedUnobserved = [...tracked].filter((file) => isUnobserved(file) && imported.has(file));

describe("Demo Surfaces that can show a file", () => {
  it("reads the views, the sidebar and the shell of the app", () => {
    expect([...mounts.views.keys()].sort()).toEqual(SURFACES.map(({ id }) => id).sort());
    expect(mounts.sidebarSurfaces).toEqual(["tasks", "insights", "settings", "system"]);
    expect(mounts.sidebarSurfaces).toContain(SIDEBAR_SURFACE);
    expect(requiredFor("src/ui/data/bar-chart.tsx")).toEqual(["insights", "eval"]);
    expect(requiredFor("src/ui/primitives/label.tsx")).toEqual(["eval", "settings"]);
    expect(requiredFor("src/ui/chat/chat-panel.tsx")).toEqual(["tasks", "chat", "eval"]);
    expect(requiredFor("src/ui/chat/chat-session-list.tsx")).toEqual(["chat"]);
    expect(requiredFor("demo/src/components/ChatRenderers.tsx")).toEqual(["tasks", "chat"]);
    expect(requiredFor("src/ui/shell/app-shell.tsx")).toEqual(["any"]);
    expect(requiredFor("src/ui/primitives/tooltip.tsx")).toEqual(["settings"]);
    expect(requiredFor("src/ui/primitives/slider.tsx")).toEqual([]);
  });

  it("are all selected by the path map", () => {
    const unexplained = missing.filter(({ file, surface }) =>
      !SURFACE_EXCEPTIONS.some(({ paths, surfaces }) => covers(paths, file) && surfaces.some((id) => id === surface)));
    expect(unexplained.map(({ file, surface }) => `${file}: ${surface}`)).toEqual([]);
  });

  it("include one whose journey is selected", () => {
    expect(withoutJourney.map(({ file, journeys }) => `${file}: ${journeys.join()}`)).toEqual([]);
  });

  it("are selected only for files that the demo imports", () => {
    expect(selectedButNotImported.map(({ file }) => file)).toEqual([]);
  });

  it("need every listed exception", () => {
    const unused = SURFACE_EXCEPTIONS.flatMap(({ paths, surfaces }) => paths.flatMap((path) =>
      surfaces.filter((id) => !missing.some(({ file, surface }) => surface === id && covers([path], file))).map((id) => `${path}: ${id}`)));
    expect(unused).toEqual([]);
  });
});

describe("files that the map calls unobservable", () => {
  it("are not imported by the demo, or have a reason", () => {
    expect(importedUnobserved.filter((file) => !UNOBSERVED_EXCEPTIONS.some(({ paths }) => covers(paths, file)))).toEqual([]);
  });

  it("need every listed reason", () => {
    const paths = UNOBSERVED_EXCEPTIONS.flatMap((item) => item.paths);
    expect(paths.filter((path) => !importedUnobserved.some((file) => covers([path], file)))).toEqual([]);
  });
});
