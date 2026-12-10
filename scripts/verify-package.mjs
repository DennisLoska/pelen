import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { ENTRY_POINTS, distEntryFile, hostImportGuard, publicSpecifier } from "./lib/entry-points.mjs";
import { resolveExportTarget, walkImportGraph } from "./lib/import-graph.mjs";
import { checkRuntimeConsumer, parseRuntimeFlags, resolveRuntimeSelection } from "./lib/runtime-flags.mjs";
import { CANARY_KEY } from "./consumers/canary.mjs";

/* global Request -- Web-standard global (Node >= 18) used by the edge consumer */

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const runtimeFlags = parseRuntimeFlags(process.argv.slice(2));

const SKILL_NAMES = ["pelen", "pelen-themes", "pelen-ai", "pelen-chat", "pelen-ui", "pelen-eval"];
const SKILL_FILES = SKILL_NAMES.map((name) => `skills/${name}/SKILL.md`);
const ALLOWED_SKILL_FILES = new Set(SKILL_FILES);

const REQUIRED_FILES = [
  "dist/index.js",
  "dist/index.d.ts",
  "dist/index.js.map",
  "dist/index.d.ts.map",
  "dist/ai/index.js",
  "dist/ai/index.d.ts",
  "dist/ai/index.js.map",
  "dist/ai/index.d.ts.map",
  "dist/ai/fs/index.js",
  "dist/ai/fs/index.d.ts",
  "dist/ai/fs/index.js.map",
  "dist/ai/fs/index.d.ts.map",
  "dist/themes/index.js",
  "dist/themes/index.d.ts",
  "dist/themes/themes.css",
  "dist/themes/tailwind.css",
  "dist/chat/index.js",
  "dist/chat/index.d.ts",
  "dist/chat/server/index.js",
  "dist/chat/server/index.d.ts",
  "dist/system/index.js",
  "dist/system/index.d.ts",
  "dist/system/index.js.map",
  "dist/system/index.d.ts.map",
  "dist/system/server/index.js",
  "dist/system/server/index.d.ts",
  "dist/system/server/index.js.map",
  "dist/system/server/index.d.ts.map",
  "dist/system/native/index.js",
  "dist/system/native/index.d.ts",
  "dist/system/native/index.js.map",
  "dist/system/native/index.d.ts.map",
  "dist/eval/index.js",
  "dist/eval/index.d.ts",
  "dist/eval/index.js.map",
  "dist/eval/index.d.ts.map",
  "dist/eval/server/index.js",
  "dist/eval/server/index.d.ts",
  "dist/eval/server/index.js.map",
  "dist/eval/server/index.d.ts.map",
  "dist/eval/fs/index.js",
  "dist/eval/fs/index.d.ts",
  "dist/eval/fs/index.js.map",
  "dist/eval/fs/index.d.ts.map",
  "dist/rpc/index.js",
  "dist/rpc/index.d.ts",
  "dist/rpc/index.js.map",
  "dist/rpc/index.d.ts.map",
  "dist/rpc/server/index.js",
  "dist/rpc/server/index.d.ts",
  "dist/rpc/server/index.js.map",
  "dist/rpc/server/index.d.ts.map",
  "dist/ui/index.jsx",
  "dist/ui/index.js",
  "dist/ui/index.d.ts",
  "dist/ui/tailwind.css",
  "dist/skills/index.js",
  "dist/skills/index.d.ts",
  ...SKILL_FILES,
  "README.md",
  "LICENSE",
  "package.json",
];

const FORBIDDEN_PREFIXES = [
  "src/",
  "tests/",
  "docs/",
  "scripts/",
  "coverage/",
  ".github/",
  ".git/",
];

const ALLOWED_DIST_EXTENSIONS = [".d.ts.map", ".js.map", ".d.ts", ".js"];

const ALLOWED_STATIC_DIST_FILES = new Set([
  "dist/themes/themes.css",
  "dist/themes/tailwind.css",
  "dist/ui/index.jsx",
  "dist/ui/index.jsx.map",
  "dist/ui/index.js",
  "dist/ui/index.js.map",
  "dist/ui/tailwind.css",
]);

// `@pelen/kit/ui` ships as one bundle (above); per-module files are declarations only.
const UI_DIST_PREFIX = "ui/";
const UI_ALLOWED_DIST_EXTENSIONS = [".d.ts.map", ".d.ts"];

const UI_PEER_SPECIFIER = /^(?:solid-js|@kobalte)(?:\/|$)/;
const RPC_OPTIONAL_PEER_SPECIFIER = /^(?:@trpc|zod)(?:\/|$)/;
const TRPC_SERVER_SPECIFIER = /^@trpc\/server(?:\/|$)/;
// The RPC client must not reach `*/server`, `ai`, `node:*` or any Host Entry Point (derived from the manifest).
const HOST_IMPORT_GUARD = hostImportGuard();
const unionPattern = (...patterns) =>
  new RegExp(patterns.map((pattern) => `(?:${pattern.source})`).join("|"));
const RPC_CLIENT_JS_FORBIDDEN_SPECIFIER = unionPattern(
  /^(?:node:|(?:@trpc\/server|openai|@pelen\/kit\/ai|@pelen\/kit\/(?:chat|system|eval|rpc)\/server)(?:\/|$))/,
  HOST_IMPORT_GUARD.specifier,
);
const RPC_CLIENT_DTS_FORBIDDEN_SPECIFIER = unionPattern(
  /^(?:node:|(?:openai|@pelen\/kit\/ai|@pelen\/kit\/(?:chat|system|eval|rpc)\/server)(?:\/|$))/,
  HOST_IMPORT_GUARD.specifier,
);
const RPC_CLIENT_FORBIDDEN_REL = unionPattern(
  /^(?:ai|chat\/server|system\/server|eval\/server|rpc\/server)(?:\/|$)/,
  HOST_IMPORT_GUARD.relative,
);

function extractModuleSpecifierEntries(fileName, content) {
  const source = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
  const entries = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const typeOnly =
        Boolean(clause?.isTypeOnly) ||
        (clause?.name === undefined &&
          clause?.namedBindings !== undefined &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((element) => element.isTypeOnly));
      entries.push({ specifier: node.moduleSpecifier.text, typeOnly });
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const typeOnly =
        Boolean(node.isTypeOnly) ||
        (node.exportClause !== undefined &&
          ts.isNamedExports(node.exportClause) &&
          node.exportClause.elements.length > 0 &&
          node.exportClause.elements.every((element) => element.isTypeOnly));
      entries.push({ specifier: node.moduleSpecifier.text, typeOnly });
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
    ) {
      entries.push({ specifier: node.arguments[0].text, typeOnly: false });
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      entries.push({ specifier: node.argument.literal.text, typeOnly: true });
    }
    if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
      entries.push({ specifier: node.expression.text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return entries;
}

function extractModuleSpecifiers(fileName, content) {
  return extractModuleSpecifierEntries(fileName, content).map((entry) => entry.specifier);
}

async function collectSrcModules(dir, prefix = "", modules = new Set()) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectSrcModules(join(dir, entry.name), rel, modules);
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      modules.add(rel.replace(/\.tsx?$/, ""));
    }
  }
  return modules;
}

function isValidDistPath(filePath, srcModules) {
  const normalized = filePath.replace(/\\/g, "/");
  if (!normalized.startsWith("dist/")) {
    return false;
  }
  if (ALLOWED_STATIC_DIST_FILES.has(normalized)) {
    return true;
  }
  const relPath = normalized.slice("dist/".length);
  const allowedExtensions = relPath.startsWith(UI_DIST_PREFIX)
    ? UI_ALLOWED_DIST_EXTENSIONS
    : ALLOWED_DIST_EXTENSIONS;
  const ext = allowedExtensions.find((suffix) => relPath.endsWith(suffix));
  if (!ext) {
    return false;
  }
  const moduleStem = relPath.slice(0, -ext.length);
  return srcModules.has(moduleStem);
}

async function collectDistCodeFiles(dir, files = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectDistCodeFiles(full, files);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".js") || entry.name.endsWith(".jsx") || entry.name.endsWith(".d.ts"))
    ) {
      files.push(full);
    }
  }
  return files;
}

async function verifyDistBoundaries() {
  const distDir = join(repoRoot, "dist");
  const uiPeerOffenders = [];
  const rpcPeerOffenders = [];
  const rpcClientOffenders = [];

  for (const file of await collectDistCodeFiles(distDir)) {
    const rel = relative(distDir, file).replace(/\\/g, "/");
    const content = await readFile(file, "utf8");
    const entries = extractModuleSpecifierEntries(file, content);

    if (!rel.startsWith("ui/")) {
      for (const { specifier } of entries) {
        if (UI_PEER_SPECIFIER.test(specifier)) {
          uiPeerOffenders.push(`dist/${rel} -> ${specifier}`);
        }
      }
    }

    if (!rel.startsWith("rpc/")) {
      for (const { specifier } of entries) {
        if (RPC_OPTIONAL_PEER_SPECIFIER.test(specifier)) {
          rpcPeerOffenders.push(`dist/${rel} -> ${specifier}`);
        }
      }
    } else if (!rel.startsWith("rpc/server/")) {
      const isDts = rel.endsWith(".d.ts");
      const forbiddenSpecifier = isDts
        ? RPC_CLIENT_DTS_FORBIDDEN_SPECIFIER
        : RPC_CLIENT_JS_FORBIDDEN_SPECIFIER;
      for (const { specifier, typeOnly } of entries) {
        if (
          forbiddenSpecifier.test(specifier) ||
          (isDts && TRPC_SERVER_SPECIFIER.test(specifier) && !typeOnly)
        ) {
          rpcClientOffenders.push(`dist/${rel} -> ${specifier}`);
        } else if (specifier.startsWith(".")) {
          const targetRel = relative(distDir, resolve(dirname(file), specifier)).replace(
            /\\/g,
            "/",
          );
          if (RPC_CLIENT_FORBIDDEN_REL.test(targetRel)) {
            rpcClientOffenders.push(`dist/${rel} -> ${specifier}`);
          }
        }
      }
    }
  }

  if (uiPeerOffenders.length > 0) {
    throw new Error(`Non-UI Entry Points import Optional UI Peers: ${uiPeerOffenders.join(", ")}`);
  }
  if (rpcPeerOffenders.length > 0) {
    throw new Error(
      `Non-RPC dist files must not reference @trpc or zod: ${rpcPeerOffenders.join(", ")}`,
    );
  }
  if (rpcClientOffenders.length > 0) {
    throw new Error(
      `dist/rpc client files contain forbidden server/node/openai imports: ${rpcClientOffenders.join(", ")}`,
    );
  }

  for (const bundle of ["dist/ui/index.jsx", "dist/ui/index.js"]) {
    const source = await readFile(join(repoRoot, bundle), "utf8");
    const specifiers = extractModuleSpecifiers(bundle, source);
    const relativeSpecifiers = specifiers.filter((spec) => spec.startsWith("."));
    if (relativeSpecifiers.length > 0) {
      throw new Error(`${bundle} must not contain relative imports: ${relativeSpecifiers.join(", ")}`);
    }
    for (const externalEntry of ["@pelen/kit/themes", "@pelen/kit/chat", "@pelen/kit/system", "@pelen/kit/eval"]) {
      if (!specifiers.includes(externalEntry)) {
        throw new Error(`${bundle} must externalize "${externalEntry}"`);
      }
    }
    const forbiddenRpcPeers = specifiers.filter((spec) => RPC_OPTIONAL_PEER_SPECIFIER.test(spec));
    if (forbiddenRpcPeers.length > 0) {
      throw new Error(`${bundle} must not reference @trpc or zod: ${forbiddenRpcPeers.join(", ")}`);
    }
  }

  console.log(
    "Verified dist/ boundaries (AST-checked .js/.jsx/.d.ts: no UI peers outside dist/ui, externalized @pelen/kit/themes+chat+system+eval, @trpc/zod confined to dist/rpc, clean dist/rpc client JS+d.ts).",
  );

  await verifyWebDistGraphs();
}

/**
 * Walks every `web` Entry Point's dist JS and .d.ts import graph (following
 * relative imports and `@pelen/kit/*` self-references) and fails on Node
 * built-ins, runtime-prefixed specifiers, unresolved or unreadable imports,
 * and `/// <reference types="node" />`.
 */
async function verifyWebDistGraphs() {
  const pkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8"));
  const stopPackages = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ];
  const webEntries = ENTRY_POINTS.filter((candidate) => candidate.runtime === "web");
  const graphOffenders = [];
  for (const entry of webEntries) {
    for (const mode of ["js", "dts"]) {
      const conditions = mode === "dts" ? ["types"] : ["import", "default"];
      const result = walkImportGraph({
        entries: [pathToFileURL(join(repoRoot, distEntryFile(entry, mode))).href],
        readText: (url) => readFileSync(fileURLToPath(url), "utf8"),
        resolveBare: (specifier) => {
          if (specifier !== pkg.name && !specifier.startsWith(`${pkg.name}/`)) return undefined;
          const subpath = specifier === pkg.name ? "." : `./${specifier.slice(pkg.name.length + 1)}`;
          const target = resolveExportTarget(pkg.exports, subpath, conditions);
          return target === undefined ? undefined : pathToFileURL(join(repoRoot, target)).href;
        },
        builtins: builtinModules,
        stopPackages,
        dts: mode === "dts",
      });
      for (const violation of result.violations) {
        const from = violation.from.startsWith("file:")
          ? relative(repoRoot, fileURLToPath(violation.from)).replace(/\\/g, "/")
          : violation.from;
        graphOffenders.push(
          `${entry.specifier} (${mode}): ${from} -> ${violation.specifier} [${violation.reason}]`,
        );
      }
    }
  }
  if (graphOffenders.length > 0) {
    throw new Error(`web Entry Points reach host built-ins:\n${graphOffenders.join("\n")}`);
  }
  console.log(
    `Verified dist import graphs of ${webEntries.length} web Entry Points (JS + d.ts): no node:/built-in imports or node type references.`,
  );
}

function isForbiddenPath(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  if (FORBIDDEN_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return true;
  }
  const segments = normalized.split("/");
  for (const segment of segments) {
    if (segment === ".env" || segment.startsWith(".env.") || segment === "auth.json") {
      return true;
    }
  }
  if (normalized.endsWith(".tgz") || /\.(?:test|spec)\.[cm]?[jt]s$/.test(normalized)) {
    return true;
  }
  return false;
}

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: options.env ?? process.env,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });

  if (result.error) {
    throw new Error(`Failed to execute ${command} ${args.join(" ")}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = result.stderr ? `\n${result.stderr.trim()}` : "";
    const stdout = result.stdout ? `\n${result.stdout.trim()}` : "";
    throw new Error(
      `Command failed (exit ${result.status}): ${command} ${args.join(" ")}${stdout}${stderr}`,
    );
  }
  return result;
}

function resolveNpmCommand() {
  const npmExecPath = process.env.npm_execpath;
  if (
    npmExecPath &&
    /(?:^|[\\/])npm(?:-cli)?\.[cm]?js$/i.test(npmExecPath) &&
    existsSync(npmExecPath)
  ) {
    return { command: process.execPath, prefixArgs: [npmExecPath] };
  }
  const bundledNpmCli = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (existsSync(bundledNpmCli)) {
    return { command: process.execPath, prefixArgs: [bundledNpmCli] };
  }
  if (process.platform === "win32") {
    throw new Error(
      "Could not locate npm-cli.js for shell-free execution on Windows; run via `npm run verify:package`.",
    );
  }
  return { command: "npm", prefixArgs: [] };
}

function runNpm(args, options = {}) {
  const { command, prefixArgs } = resolveNpmCommand();
  return runCommand(command, [...prefixArgs, ...args], options);
}

function parsePackOutput(stdout) {
  const parsed = JSON.parse(stdout.trim());
  // npm <= 11 emits an array; npm 12 keys the same pack entries by package name.
  const entries = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? Object.values(parsed)
      : [];
  if (entries.length !== 1 || !entries[0]?.filename || !Array.isArray(entries[0].files)) {
    throw new Error(`Expected exactly 1 pack entry, received ${JSON.stringify(parsed)}`);
  }
  return entries[0];
}

function hasBinary(name) {
  const probe = spawnSync(name, ["--version"], {
    stdio: "ignore",
  });
  return !probe.error && probe.status === 0;
}

function runConsumerScript(consumerDir, packageName, binRelPath, args) {
  const scriptPath = join(consumerDir, "node_modules", packageName, binRelPath);
  if (!existsSync(scriptPath)) {
    throw new Error(`Expected consumer CLI script at ${scriptPath}`);
  }
  return runCommand(process.execPath, [scriptPath, ...args], { cwd: consumerDir });
}

const SERVER_SMOKE_SOURCE = `import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  pelen,
  custom,
  memoryCooldownStore,
  PelenError,
  PELEN_VERSION,
  PELEN_USER_AGENT,
} from "@pelen/kit";
import {
  pelen as pelenAi,
  PelenError as PelenAiError,
} from "@pelen/kit/ai";
import {
  CHAT_PROTOCOL_VERSION,
  encodeSSE,
  initialChatState,
  reduceChat,
  scriptedReply,
  scriptedTransport,
  streamChat,
} from "@pelen/kit/chat";
import {
  createAiSettingsService,
  createChatEngine,
  createChatHandler,
  createChatSessionsHandler,
  createSSEResponse,
  memorySessionStore,
  toChatError,
} from "@pelen/kit/chat/server";
import { formatBytesPerSec, formatGib } from "@pelen/kit/system";
import {
  createSystemHandler,
  createSystemSSEHandler,
  createSystemSampler,
} from "@pelen/kit/system/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";
import {
  computeRunMetrics,
  safeArtifactUrl,
  wilsonInterval95,
} from "@pelen/kit/eval";
import {
  createDefaultScorerRegistry,
  createEvalCopilotAgent,
  createEvalEngine,
  createEvalHandler,
  createFunctionTarget,
  memoryEvalStore,
} from "@pelen/kit/eval/server";
import {
  createEvalTrpcRouter,
  createPelenFetchHandler,
  createPelenRouter,
  createSystemTrpcRouter,
  zodChatTool,
} from "@pelen/kit/rpc/server";
import { THEME_INLINE_SCRIPT, THEMES } from "@pelen/kit/themes";
import { PELEN_SKILLS, getSkill, listSkills } from "@pelen/kit/skills";

if (typeof pelen !== "function") {
  throw new Error("pelen export must be a function");
}
if (pelen !== pelenAi || PelenError !== PelenAiError) {
  throw new Error("Root @pelen/kit entry must re-export @pelen/kit/ai symbols");
}
if (!encodeSSE({ type: "aborted" }).endsWith("\\n\\n")) {
  throw new Error("encodeSSE frame must end with double newline");
}
if (reduceChat(initialChatState(), { type: "reset" }).messages.length !== 0) {
  throw new Error("reduceChat reset must return empty messages");
}
const sseSmoke = createSSEResponse({
  heartbeatMs: 0,
  onStream: (w) => {
    w.send({ type: "aborted" });
  },
});
if (!(sseSmoke instanceof Response)) {
  throw new Error("createSSEResponse must return a Response instance");
}
if (!(await sseSmoke.text()).includes('"type":"aborted"')) {
  throw new Error("createSSEResponse body must contain aborted event");
}
if (typeof THEME_INLINE_SCRIPT !== "string" || THEME_INLINE_SCRIPT.length >= 800) {
  throw new Error(\`THEME_INLINE_SCRIPT must be under 800 chars (got \${THEME_INLINE_SCRIPT.length})\`);
}
if (THEMES.length !== 18) {
  throw new Error(\`@pelen/kit/themes must export 18 themes (got \${THEMES.length})\`);
}
const themesCss = readFileSync(new URL(import.meta.resolve("@pelen/kit/themes/themes.css")), "utf8");
for (const theme of THEMES) {
  if (!themesCss.includes(\`[data-theme="\${theme.id}"]\`)) {
    throw new Error(\`dist/themes/themes.css is missing [data-theme="\${theme.id}"]\`);
  }
}
if (
  PELEN_SKILLS.length !== 6 ||
  listSkills().length !== 6 ||
  getSkill("pelen-ui")?.name !== "pelen-ui" ||
  getSkill("pelen-eval")?.name !== "pelen-eval"
) {
  throw new Error("Installed package @pelen/kit/skills smoke failed");
}

const router = pelen()
  .use(custom({
    id: "smoke",
    defaultModel: "fake",
    transport: {
      async complete({ route }) {
        return {
          route,
          text: "pelen-ok",
          toolCalls: [],
          finishReason: "stop",
        };
      },
      async *stream({ route }) {
        yield { type: "start", route };
        yield { type: "text-delta", text: "pelen-ok" };
        yield { type: "finish", route, reason: "stop" };
      },
    },
  }))
  .cooldowns(memoryCooldownStore())
  .build();

const result = await router.complete({
  messages: [{ role: "user", content: "test" }],
});

if (result.text !== "pelen-ok") {
  throw new Error("Installed package completion failed");
}

const events = [];
for await (const event of router.stream({
  messages: [{ role: "user", content: "test" }],
})) {
  events.push(event.type);
}

if (events.join(",") !== "start,text-delta,finish") {
  throw new Error("Installed package stream failed");
}

const authError = new PelenError("auth");
if (authError.toJSON().code !== "auth" || !(authError instanceof PelenError)) {
  throw new Error("Installed package error export failed");
}

if (PELEN_USER_AGENT !== \`Pelen/\${PELEN_VERSION}\`) {
  throw new Error("Installed package version constants mismatch");
}

if (CHAT_PROTOCOL_VERSION !== 1) {
  throw new Error("Installed package @pelen/kit/chat protocol version mismatch");
}
let chatState = initialChatState();
const chatTransport = scriptedTransport({ script: scriptedReply("hello", { chunkSize: 5 }), speed: 0 });
for await (const chatEvent of streamChat(
  { message: { content: "hi" } },
  { transport: chatTransport, signal: new AbortController().signal },
)) {
  chatState = reduceChat(chatState, chatEvent);
}
if (chatState.messages.length !== 1 || chatState.status !== "idle") {
  throw new Error("Installed package @pelen/kit/chat stream smoke failed");
}

const sessionStore = memorySessionStore();
const chatEngine = createChatEngine({ router, store: sessionStore });
const chatSessionsHandler = createChatSessionsHandler({
  store: sessionStore,
  basePath: "/api/chat/sessions",
});
const aiSettingsService = createAiSettingsService({
  router,
  getOverride: () => null,
  setOverride: () => {},
});
const aiSettingsSnapshot = await aiSettingsService.get(undefined);
if (aiSettingsSnapshot.effective?.provider !== "smoke") {
  throw new Error("Installed package createAiSettingsService smoke failed");
}
const sessionsResp = await chatSessionsHandler(new Request("http://localhost/api/chat/sessions"));
if (sessionsResp.status !== 200) {
  throw new Error("Installed package createChatSessionsHandler smoke failed");
}
if (typeof chatEngine.streamTurn !== "function") {
  throw new Error("Installed package createChatEngine smoke failed");
}

const chatHandler = createChatHandler({ router, store: sessionStore, heartbeatMs: 0 });
const chatResponse = await chatHandler(
  new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: { content: "hi" } }),
  }),
);
const chatBody = await chatResponse.text();
if (
  chatResponse.status !== 200 ||
  chatResponse.headers.get("x-pelen-chat") !== "1" ||
  !chatBody.includes('"type":"delta","text":"pelen-ok"') ||
  !chatBody.includes('"type":"done"')
) {
  throw new Error("Installed package @pelen/kit/chat/server handler smoke failed");
}
if (toChatError(new Error("secret")).code !== "internal") {
  throw new Error("Installed package @pelen/kit/chat/server error map smoke failed");
}

if (!formatGib(1024 ** 3).includes("1.0") || !formatBytesPerSec(1024 ** 2).includes("MB/s")) {
  throw new Error("Installed package @pelen/kit/system formatters smoke failed");
}

const mockSnapshot = {
  timestamp: 1700000000000,
  platform: "linux",
  uptimeSec: 3600,
  cpu: { usagePercent: 25, cores: [20, 30], loadAvg: [0.5, 0.4, 0.3], model: "Mock CPU" },
  memory: {
    totalBytes: 16 * 1024 ** 3,
    usedBytes: 8 * 1024 ** 3,
    freeBytes: 8 * 1024 ** 3,
    cachedBytes: 1024 ** 3,
    swapTotalBytes: 0,
    swapUsedBytes: 0,
  },
  gpus: [],
  disks: [{ mount: "/", totalBytes: 100 * 1024 ** 3, usedBytes: 40 * 1024 ** 3, availableBytes: 60 * 1024 ** 3 }],
};
const sampler = createSystemSampler({
  probe: {
    async sample() {
      return mockSnapshot;
    },
  },
  minIntervalMs: 0,
});
const systemHandler = createSystemHandler({ sampler });
const sysRes = await systemHandler(new Request("http://localhost/api/system"));
const sysJson = await sysRes.json();
if (sysRes.status !== 200 || sysJson.cpu?.usagePercent !== 25) {
  throw new Error("Installed package @pelen/kit/system/server handler smoke failed");
}
const sysSseHandler = createSystemSSEHandler({ sampler, intervalMs: 50, heartbeatMs: 0 });
const sysAbort = new AbortController();
const sysSseRes = await sysSseHandler(
  new Request("http://localhost/api/system/stream", { signal: sysAbort.signal }),
);
const sysReader = sysSseRes.body?.getReader();
if (!sysReader) {
  throw new Error("Installed package @pelen/kit/system/server SSE body missing");
}
const firstChunk = await sysReader.read();
sysAbort.abort();
await sysReader.cancel();
if (!new TextDecoder().decode(firstChunk.value).includes('"usagePercent":25')) {
  throw new Error("Installed package @pelen/kit/system/server SSE smoke failed");
}
let probelessThrew = false;
try {
  createSystemSampler({});
} catch (err) {
  probelessThrew = err instanceof TypeError && String(err.message).includes("@pelen/kit/system/native");
}
if (!probelessThrew) {
  throw new Error("Installed package createSystemSampler must require a probe");
}
const nativeSnapshot = await createNativeSystemSampler({
  minIntervalMs: 0,
  enableGpu: false,
  deps: { platform: "win32" },
}).sample();
if (nativeSnapshot.platform !== "win32" || !(nativeSnapshot.memory.totalBytes > 0)) {
  throw new Error("Installed package @pelen/kit/system/native sampler smoke failed");
}

const echoTool = zodChatTool({
  name: "echo",
  description: "Echo text",
  input: z.object({ text: z.string() }),
  execute: ({ text }) => ({ echoed: text }),
});
if (echoTool.name !== "echo" || echoTool.parameters.type !== "object") {
  throw new Error("Installed package zodChatTool smoke failed");
}

const evalStore = memoryEvalStore();
const evalEngine = createEvalEngine({
  store: evalStore,
  router,
  scorerRegistry: createDefaultScorerRegistry({ router }),
  targets: [
    createFunctionTarget({
      id: "echo-target",
      name: "Echo Target",
      execute: (c) => ({ text: c.input.prompt ?? "", latencyMs: 12 }),
    }),
  ],
});
const evalDs = await evalEngine.createDataset({ name: "Smoke Dataset", tags: ["smoke"] });
await evalEngine.upsertCases(evalDs.id, [
  { externalId: "c1", input: { prompt: "hello" }, expected: { text: "hello" } },
]);
const evalCopilot = createEvalCopilotAgent({ engine: evalEngine });
if (evalCopilot.tools.length < 5) {
  throw new Error("Installed package createEvalCopilotAgent smoke failed");
}
const evalHandler = createEvalHandler({ engine: evalEngine, basePath: "/api/eval" });
const evalRes = await evalHandler(new Request("http://localhost/api/eval/datasets"));
const evalJson = await evalRes.json();
if (evalRes.status !== 200 || !Array.isArray(evalJson) || evalJson.length !== 1) {
  throw new Error("Installed package @pelen/kit/eval/server handler smoke failed");
}
if (
  safeArtifactUrl("javascript:alert(1)") !== null ||
  safeArtifactUrl("https://example.com/a.png") === null ||
  wilsonInterval95(9, 10).upper <= 0.9 ||
  computeRunMetrics([]).totalCases !== 0
) {
  throw new Error("Installed package @pelen/kit/eval helpers smoke failed");
}

const trpcRouter = createPelenRouter({
  system: createSystemTrpcRouter({ sampler }),
  eval: createEvalTrpcRouter({ engine: evalEngine }),
});
const trpcHandler = createPelenFetchHandler({
  router: trpcRouter,
  endpoint: "/api/trpc",
});
const trpcRes = await trpcHandler(new Request("http://localhost/api/trpc/system.snapshot"));
const trpcJson = await trpcRes.json();
if (
  trpcRes.status !== 200 ||
  trpcRes.headers.get("cache-control") !== "no-store" ||
  trpcJson?.result?.data?.cpu?.usagePercent !== 25
) {
  throw new Error("Installed package @pelen/kit/rpc/server fetch handler smoke failed");
}
const trpcEvalRes = await trpcHandler(new Request("http://localhost/api/trpc/eval.listDatasets"));
const trpcEvalJson = await trpcEvalRes.json();
if (
  trpcEvalRes.status !== 200 ||
  !Array.isArray(trpcEvalJson?.result?.data) ||
  trpcEvalJson.result.data[0]?.id !== evalDs.id
) {
  throw new Error("Installed package @pelen/kit/rpc/server eval router smoke failed");
}
`;

const SERVER_TYPECHECK_SOURCE = `import { z } from "zod";
import {
  anthropic,
  createRouter,
  custom,
  defineAgent,
  defineTool,
  lmstudio,
  memoryCooldownStore,
  memoryUsageLedger,
  ModelNotAllowedError,
  openai,
  openaiCompatible,
  opencodeGo,
  parseRateLimitHeaders,
  pelen,
  PelenError,
  RoutesExhaustedError,
} from "@pelen/kit";
import type {
  BudgetPolicy,
  Catalog,
  Completion,
  PelenErrorOptions,
  Router,
  RouterStatus,
  StreamEvent,
  StructuredCompletion,
  UsageLedger,
} from "@pelen/kit";
import { pelen as pelenFromAi, PelenError as PelenErrorFromAi } from "@pelen/kit/ai";
import type { CredentialSource, Router as AiRouter } from "@pelen/kit/ai";
import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";
import type { FileCooldownStoreOptions } from "@pelen/kit/ai/fs";
import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  createSSEParser,
  encodeSSE,
  initialChatState,
  isChatEvent,
  messageText,
  parseChatEvent,
  reduceChat,
  safeMediaUrl,
  scriptedReply,
  scriptedTransport,
  sseTransport,
  streamChat,
  tokenizeCode,
} from "@pelen/kit/chat";
import type {
  AiSettingsSnapshot,
  ChatEvent,
  ChatRequest,
  ChatState,
  ChatTransport,
  MediaPart,
  SSEMessage,
  UiMessage,
} from "@pelen/kit/chat";
import {
  createAiSettingsHandler,
  createAiSettingsService,
  createChatEngine,
  createChatHandler,
  createChatSessionsHandler,
  createHonoChatRoute,
  createSSEResponse,
  memorySessionStore,
} from "@pelen/kit/chat/server";
import type {
  AiSettingsService,
  ChatEngine,
  ChatSessionStore,
  ChatTool,
  SafeChatError,
} from "@pelen/kit/chat/server";
import { formatBytesPerSec, formatGib, createTelemetryHistory } from "@pelen/kit/system";
import type { SystemSnapshot } from "@pelen/kit/system";
import {
  createSystemHandler,
  createSystemSampler,
  createSystemSSEHandler,
} from "@pelen/kit/system/server";
import type { SystemProbe, SystemSampler } from "@pelen/kit/system/server";
import { createNativeSystemProbe, createNativeSystemSampler } from "@pelen/kit/system/native";
import type { CreateNativeSystemSamplerOptions, NativeSystemProbeDeps } from "@pelen/kit/system/native";
import {
  compareRuns,
  computeConcordance,
  computeRunMetrics,
  createEvalClient,
  safeArtifactUrl,
  wilsonInterval95,
} from "@pelen/kit/eval";
import type { EvalClient, EvalDataset, EvalRun } from "@pelen/kit/eval";
import {
  createDefaultScorerRegistry,
  createEvalCopilotAgent,
  createEvalEngine,
  createEvalHandler,
  createFunctionTarget,
  memoryEvalStore,
} from "@pelen/kit/eval/server";
import type { EvalEngine, EvalStore, EvalTarget } from "@pelen/kit/eval/server";
import { fileEvalStore } from "@pelen/kit/eval/fs";
import type { FileEvalStoreOptions } from "@pelen/kit/eval/fs";
import {
  createAiSettingsTrpcRouter,
  createChatTrpcRouter,
  createEvalTrpcRouter,
  createHonoTrpcRoute,
  createPelenFetchHandler,
  createPelenRouter,
  createSystemTrpcRouter,
  zodChatTool,
} from "@pelen/kit/rpc/server";
import {
  PALETTES,
  SYNTAX_TOKENS,
  THEME_INLINE_SCRIPT,
  THEMES,
  themeInlineScript,
} from "@pelen/kit/themes";
import type { ThemeGroup, ThemeId, ThemeMeta, ThemePreference, ThemeState } from "@pelen/kit/themes";
import { PELEN_SKILLS, getSkill, listSkills } from "@pelen/kit/skills";
import type { PelenSkill, SkillName } from "@pelen/kit/skills";

const storeOptions: FileCooldownStoreOptions = { lockTimeoutMs: 1_000 };
const goCredential: CredentialSource = openCodeAuthFile({ path: "/tmp/pelen-auth.json" });
void goCredential;
const errorOptions: PelenErrorOptions = { status: 429, retryAfterMs: 1_000 };
const err: PelenError = new PelenError("rate_limited", errorOptions);
const denied: ModelNotAllowedError = new ModelNotAllowedError({ provider: "openai", model: "x" });
const exhausted: RoutesExhaustedError = new RoutesExhaustedError([]);
const ledger: UsageLedger = memoryUsageLedger();
const budget: BudgetPolicy = { providerCapsUsd: { openai: 10 }, totalCapUsd: 25, mode: "warn" };
const rateLimits = parseRateLimitHeaders(new Headers());
const typedTool = defineTool({
  name: "ping",
  input: {
    safeParse(raw: unknown) {
      return typeof raw === "object" && raw !== null
        ? { success: true as const, data: raw as Record<string, unknown> }
        : { success: false as const, error: new Error("bad") };
    },
  },
  jsonSchema: { type: "object" },
  execute: () => ({ ok: true }),
});
const agent = defineAgent({ name: "helper", systemPrompt: "Be concise.", tools: [typedTool] });
void err;
void denied;
void exhausted;
void PelenErrorFromAi;
void ledger;
void budget;
void rateLimits;
void agent;

const router: Router = pelen()
  .use(opencodeGo({ defaultModel: "gpt-6-luna" }))
  .use(openai({ defaultModel: "gpt-6.2-sol" }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(lmstudio({ defaultModel: "local-model" }))
  .use(openaiCompatible({ id: "compat", baseURL: "http://127.0.0.1:8000/v1", defaultModel: "m" }))
  .use(
    custom({
      id: "smoke",
      defaultModel: "fake",
      transport: {
        async complete({ route }): Promise<Completion> {
          return { route, text: "ok", toolCalls: [], finishReason: "stop" };
        },
        async *stream({ route }): AsyncIterable<StreamEvent> {
          yield { type: "start", route };
          yield { type: "finish", route, reason: "stop" };
        },
      },
    }),
  )
  .fallback("smoke", "opencode-go", "openai", "anthropic")
  .cooldowns(fileCooldownStore(storeOptions))
  .timeout(5_000)
  .build();

const aiRouter: AiRouter = pelenFromAi({
  providers: [openai({ defaultModel: "gpt-6.2-sol" })],
  cooldowns: memoryCooldownStore(),
});
void aiRouter;

const declarative: Router = createRouter({
  providers: [openai({ defaultModel: "gpt-6.2-sol" })],
  cooldowns: memoryCooldownStore(),
});

async function checkTypes(): Promise<void> {
  const completion: Completion = await router.complete({
    messages: [{ role: "user", content: "hello" }],
  });
  const structured: StructuredCompletion<{ ok: boolean }> = await declarative.completeObject({
    messages: [{ role: "user", content: "hello" }],
    schema: {
      name: "ok",
      jsonSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
      validate: (value) => value as { ok: boolean },
    },
  });
  const catalog: Catalog = await router.listModels();
  const status: RouterStatus = await router.status();
  void completion;
  void structured;
  void catalog;
  void status;
  const chatReq: ChatRequest = { message: { content: "hi" } };
  const chatTransport: ChatTransport = sseTransport({ url: "/api/chat" });
  const scripted: ChatTransport = scriptedTransport({ script: scriptedReply("ok") });
  const parser = createSSEParser();
  const sseMsg: SSEMessage[] = parser.push(encodeSSE({ type: "aborted" }));
  const parsed: ChatEvent | null = sseMsg[0] ? parseChatEvent(sseMsg[0].data) : null;
  let chatState: ChatState = initialChatState();
  if (parsed && isChatEvent(parsed)) {
    chatState = reduceChat(chatState, parsed);
  }
  const msg: UiMessage | undefined = chatState.messages[0];
  const txt: string = msg ? messageText(msg) : "";
  const media: MediaPart = { type: "media", kind: "image", url: safeMediaUrl("https://example.com/a.png") ?? "" };
  const tokens = tokenizeCode("const x = 1;", "ts");
  const snap: AiSettingsSnapshot | null = null;
  void CHAT_PROTOCOL_HEADER;
  void CHAT_PROTOCOL_VERSION;
  void chatReq;
  void chatTransport;
  void scripted;
  void streamChat;
  void txt;
  void media;
  void tokens;
  void snap;
}

void checkTypes;

const chatStore: ChatSessionStore<string> = memorySessionStore<string>({ principal: (user) => user });
const chatTool: ChatTool<string> = {
  name: "echo",
  description: "Echo input",
  parameters: { type: "object" },
  execute: (args) => args,
};
const chatEngine: ChatEngine<string> = createChatEngine({
  router,
  store: chatStore,
  tools: [chatTool],
});
const chatSessionsHandler: (req: Request) => Promise<Response> = createChatSessionsHandler({
  store: chatStore,
  authorize: () => "user",
});
const aiSettingsService: AiSettingsService<string> = createAiSettingsService({
  router,
  getOverride: () => null,
  setOverride: () => {},
});
const chatHandler: (req: Request) => Promise<Response> = createChatHandler({
  router,
  store: chatStore,
  authorize: () => "user",
  tools: [chatTool],
});
const aiSettingsHandler: (req: Request) => Promise<Response> = createAiSettingsHandler({
  router,
  getOverride: () => null,
  setOverride: () => {},
});
const sseResp: Response = createSSEResponse({
  onStream: (writer) => writer.send({ type: "aborted" }),
});
const honoRoute = createHonoChatRoute({ router });
const safeErr: SafeChatError = { code: "internal", message: "x", retryable: false };

const nativeDeps: NativeSystemProbeDeps = { platform: "linux" };
const nativeProbe: SystemProbe = createNativeSystemProbe(nativeDeps);
const sampler: SystemSampler = createSystemSampler({ probe: nativeProbe });
const nativeSamplerOptions: CreateNativeSystemSamplerOptions = { minIntervalMs: 1_000 };
const nativeSampler: SystemSampler = createNativeSystemSampler(nativeSamplerOptions);
void nativeSampler;
// @ts-expect-error createSystemSampler requires a probe (#87).
const probelessSampler: SystemSampler = createSystemSampler({ minIntervalMs: 1_000 });
void probelessSampler;
const systemHandler: (req: Request) => Promise<Response> = createSystemHandler({ sampler });
const systemSseHandler: (req: Request) => Promise<Response> = createSystemSSEHandler({ sampler });
const history = createTelemetryHistory(30);
const sysSnapCheck = (s: SystemSnapshot): string =>
  \`\${formatGib(s.memory.usedBytes)} \${formatBytesPerSec(1024)}\`;

const evalStoreTyped: EvalStore = memoryEvalStore();
const evalFileStoreOptions: FileEvalStoreOptions = { dir: "/tmp/pelen-eval-typecheck" };
const evalFileStore: EvalStore = fileEvalStore(evalFileStoreOptions);
const evalTargetTyped: EvalTarget = createFunctionTarget({
  id: "typed-target",
  name: "Typed Target",
  execute: () => ({ text: "ok" }),
});
const evalEngineTyped: EvalEngine = createEvalEngine({
  store: evalStoreTyped,
  router,
  scorerRegistry: createDefaultScorerRegistry({ router }),
  targets: [evalTargetTyped],
});
const evalHttpHandler: (req: Request) => Promise<Response> = createEvalHandler({
  engine: evalEngineTyped,
});
const evalCopilotTyped = createEvalCopilotAgent({ engine: evalEngineTyped });
const evalClientTyped: EvalClient = createEvalClient({ baseUrl: "/api/eval" });
const evalMetricsTyped = computeRunMetrics([]);
const evalCiTyped = wilsonInterval95(8, 10);
const evalArtifactSafe: string | null = safeArtifactUrl("https://example.com/a.png");
const evalDatasetCheck: EvalDataset | null = null;
const evalRunCheck: EvalRun | null = null;
void evalFileStore;
void evalHttpHandler;
void evalCopilotTyped;
void evalClientTyped;
void evalMetricsTyped;
void evalCiTyped;
void evalArtifactSafe;
void evalDatasetCheck;
void evalRunCheck;
void compareRuns;
void computeConcordance;

const zTool = zodChatTool({
  name: "z_echo",
  input: z.object({ q: z.string() }),
  execute: ({ q }) => q,
});
const trpcRouter = createPelenRouter({
  chat: createChatTrpcRouter({ engine: createChatEngine({ router }) }),
  aiSettings: createAiSettingsTrpcRouter({
    service: createAiSettingsService({ router, getOverride: () => null, setOverride: () => {} }),
  }),
  system: createSystemTrpcRouter({ sampler }),
  eval: createEvalTrpcRouter({ engine: evalEngineTyped }),
});
const trpcFetch = createPelenFetchHandler({ router: trpcRouter });
const trpcHono = createHonoTrpcRoute({ router: trpcRouter });

const themeId: ThemeId = "gallery";
const themeGroup: ThemeGroup = "editorial";
const themePref: ThemePreference = "system";
const themeState: ThemeState = { preference: themePref, resolved: themeId };
const themeMeta: readonly ThemeMeta[] = THEMES;
const inlineScript: string = themeInlineScript({ defaultPreference: themePref });
const skillName: SkillName = "pelen-eval";
const skillEntry: PelenSkill | undefined = getSkill(skillName);
const skillMeta = listSkills();
void PALETTES;
void SYNTAX_TOKENS;
void THEME_INLINE_SCRIPT;
void themeGroup;
void themeState;
void themeMeta;
void inlineScript;
void PELEN_SKILLS;
void skillEntry;
void skillMeta;
void chatEngine;
void chatSessionsHandler;
void aiSettingsService;
void chatHandler;
void aiSettingsHandler;
void sseResp;
void honoRoute;
void safeErr;
void systemHandler;
void systemSseHandler;
void history;
void sysSnapCheck;
void zTool;
void trpcFetch;
void trpcHono;
`;

const REACT_COMPONENT_SOURCE = `import type { ReactElement } from "react";
import { safeMediaUrl, tokenizeCode, type ChatEvent } from "@pelen/kit/chat";
import {
  computeRunMetrics,
  createEvalClient,
  safeArtifactUrl,
  wilsonInterval95,
  type EvalClient,
} from "@pelen/kit/eval";
import {
  ChatRequestSchema,
  EvalDatasetInputSchema,
  createPelenClient,
  trpcChatTransport,
  trpcEvalClient,
  type ChatTrpcClientLike,
  type EvalTrpcClientLike,
} from "@pelen/kit/rpc";
import { formatBytesPerSec, formatGib } from "@pelen/kit/system";
import { PALETTES, THEMES } from "@pelen/kit/themes";

const rpcClient = createPelenClient({ url: "/api/trpc" });
const chatClient: ChatTrpcClientLike = {
  chat: {
    send: {
      mutate: async () => (async function* () {})(),
    },
  },
};
const transport = trpcChatTransport(chatClient);
const adaptEvalRpcClient = (evalClient: EvalTrpcClientLike): EvalClient =>
  trpcEvalClient(evalClient);
const httpEvalClient: EvalClient = createEvalClient({ baseUrl: "/api/eval" });
const evalMetrics = computeRunMetrics([]);
const evalCi = wilsonInterval95(9, 10);
const evalArtifact = safeArtifactUrl("https://example.com/clip.mp4");
const validDatasetInput = EvalDatasetInputSchema.safeParse({ name: "Smoke", tags: ["smoke"] });
void rpcClient;
void transport;
void adaptEvalRpcClient;
void httpEvalClient;
void evalMetrics;
void evalCi;
void evalArtifact;
void validDatasetInput;

export function ThemeStatus(props: { event?: ChatEvent }): ReactElement {
  const tokens = tokenizeCode("const ok = true;", "ts");
  const validReq = ChatRequestSchema.safeParse({ message: { content: "hi" } });
  const img = safeMediaUrl("https://example.com/art.png");
  return (
    <section
      data-themes={THEMES.map((theme) => theme.id).join(",")}
      data-gallery={PALETTES.gallery.colors.background}
      data-mem={formatGib(1024 ** 3)}
      data-io={formatBytesPerSec(1024 ** 2)}
      data-tokens={tokens.length}
      data-valid={String(validReq.success)}
      data-img={img ?? ""}
    >
      <span>{props.event?.type ?? "idle"}</span>
    </section>
  );
}
`;

const REACT_SMOKE_SOURCE = `import { safeMediaUrl, tokenizeCode } from "@pelen/kit/chat";
import {
  computeRunMetrics,
  createEvalClient,
  safeArtifactUrl,
  wilsonInterval95,
} from "@pelen/kit/eval";
import {
  ChatRequestSchema,
  EvalDatasetInputSchema,
  createPelenClient,
  trpcChatTransport,
  trpcEvalClient,
} from "@pelen/kit/rpc";
import { formatBytesPerSec, formatGib } from "@pelen/kit/system";
import { PALETTES, THEMES } from "@pelen/kit/themes";

if (THEMES.length !== 18 || !PALETTES.gallery?.colors?.background) {
  throw new Error("React/plain consumer @pelen/kit/themes smoke failed");
}
const tokens = tokenizeCode("const x = 42;", "ts");
if (!tokens.some((t) => t.type === "keyword" && t.value === "const")) {
  throw new Error("React/plain consumer tokenizeCode smoke failed");
}
if (safeMediaUrl("javascript:alert(1)") !== null || safeMediaUrl("https://example.com/a.png") === null) {
  throw new Error("React/plain consumer safeMediaUrl smoke failed");
}
if (!formatGib(2 * 1024 ** 3).includes("2.0") || !formatBytesPerSec(1024 ** 2).includes("MB/s")) {
  throw new Error("React/plain consumer @pelen/kit/system smoke failed");
}
if (
  safeArtifactUrl("javascript:alert(1)") !== null ||
  safeArtifactUrl("https://example.com/clip.mp4") === null ||
  wilsonInterval95(9, 10).upper <= 0.9 ||
  computeRunMetrics([]).totalCases !== 0 ||
  typeof createEvalClient({ baseUrl: "/api/eval" }).listDatasets !== "function"
) {
  throw new Error("React/plain consumer @pelen/kit/eval smoke failed");
}
const parsedReq = ChatRequestSchema.safeParse({ message: { content: "hello" } });
if (!parsedReq.success) {
  throw new Error("React/plain consumer ChatRequestSchema smoke failed");
}
if (!EvalDatasetInputSchema.safeParse({ name: "React Suite", tags: ["react"] }).success) {
  throw new Error("React/plain consumer EvalDatasetInputSchema smoke failed");
}
const client = createPelenClient({ url: "http://localhost/api/trpc" });
const transport = trpcChatTransport(client);
const evalRpcClient = trpcEvalClient(client.eval);
if (typeof transport !== "function" || typeof evalRpcClient.listDatasets !== "function") {
  throw new Error("React/plain consumer @pelen/kit/rpc client smoke failed");
}
`;

const SOLID_APP_SOURCE = `import type { JSX } from "solid-js";
import { scriptedReply, scriptedTransport, type AiSettingsSnapshot } from "@pelen/kit/chat";
import { createEvalClient, safeArtifactUrl } from "@pelen/kit/eval";
import type { SystemSnapshot } from "@pelen/kit/system";
import {
  AiSettingsPanel,
  AppShell,
  BarChart,
  ChatPanel,
  ChatSidebar,
  CodeBlock,
  CompareBar,
  CpuCard,
  DataTable,
  DiffView,
  EvalLab,
  ICON_CATALOG,
  MetricCard,
  ProgressBar,
  SequenceCard,
  SystemStatusStrip,
  VideoPlayer,
  createEvalLab,
  createPelenChat,
  createSystemTelemetry,
} from "@pelen/kit/ui";

const snapshot: AiSettingsSnapshot = {
  source: "defaults",
  effective: { provider: "openai", model: "gpt-6.2-sol" },
  override: null,
  ladder: ["openai"],
  providers: [{ id: "openai", state: "ready", ladderIndex: 0 }],
  catalog: [{ provider: "openai", model: "gpt-6.2-sol", capabilities: ["tools"] }],
  quickPicks: [],
  updatedAt: "2026-12-06T00:00:00.000Z",
};

const sysSnapshot: SystemSnapshot = {
  timestamp: 1700000000000,
  platform: "linux",
  uptimeSec: 3600,
  cpu: { usagePercent: 32, cores: [28, 36], loadAvg: [0.6, 0.5, 0.4], model: "Consumer CPU" },
  memory: {
    totalBytes: 16 * 1024 ** 3,
    usedBytes: 6 * 1024 ** 3,
    freeBytes: 10 * 1024 ** 3,
    cachedBytes: 1024 ** 3,
    swapTotalBytes: 0,
    swapUsedBytes: 0,
  },
  gpus: [],
  disks: [{ mount: "/", totalBytes: 256 * 1024 ** 3, usedBytes: 64 * 1024 ** 3, availableBytes: 192 * 1024 ** 3 }],
};

export function App(): JSX.Element {
  const chat = createPelenChat({
    transport: scriptedTransport({ script: () => scriptedReply("ok") }),
  });
  const telemetry = createSystemTelemetry({
    client: { snapshot: async () => sysSnapshot },
    paused: true,
  });
  const evalClient = createEvalClient({ baseUrl: "/api/eval" });
  const evalController = createEvalLab({ client: evalClient });
  const safeVideo = safeArtifactUrl("/demo-clip.mp4") ?? "/demo-clip.mp4";

  return (
    <AppShell
      brand={<span>pelen ({ICON_CATALOG.length})</span>}
      nav={[{ label: "Home", href: "/" }]}
      currentPath="/"
    >
      <SystemStatusStrip snapshot={sysSnapshot} telemetry={telemetry} />
      <CpuCard snapshot={sysSnapshot} />
      <MetricCard label="Pass Rate" value="94.2%" delta="+4.1%" deltaTone="positive" trend={[88, 90, 94.2]} />
      <ProgressBar label="Progress" value={18} max={20} showValue />
      <BarChart data={[{ id: "s1", label: "Schema", value: 98 }]} maxValue={100} />
      <VideoPlayer src={safeVideo} title="Clip" fps={24} durationSec={4} muted />
      <DiffView before="v1" after="v2" mode="split" />
      <CompareBar label="Pass Rate" delta={0.041} maxAbsDelta={0.2} />
      <EvalLab controller={evalController} />
      <CodeBlock code="const ready = true;" language="ts" filename="example.ts" />
      <DataTable
        rows={[{ id: "1", name: "gallery", group: "editorial" }]}
        getRowId={(row) => row.id}
        columns={[
          { key: "name", header: "Theme", accessor: (row) => row.name },
          { key: "group", header: "Group", accessor: (row) => row.group },
        ]}
      />
      <SequenceCard
        snapshot={{
          title: "Verify",
          status: "ok",
          steps: [{ id: "build", label: "Build", tone: "ok" }],
        }}
      />
      <ChatPanel chat={chat} />
      <AiSettingsPanel snapshot={snapshot} />
      <ChatSidebar open onClose={() => {}}>
        <ChatPanel chat={chat} variant="drawer" />
      </ChatSidebar>
    </AppShell>
  );
}
`;

const SOLID_MAIN_SOURCE = `import "./styles.css";
import { render } from "solid-js/web";
import { App } from "./app";

const root = document.getElementById("root");
if (root) {
  render(() => <App />, root);
}
`;

const SOLID_STYLES_SOURCE = `@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
@source "./";
`;

const SOLID_VITE_CONFIG_SOURCE = `import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

export default defineConfig({
  plugins: [solid(), tailwindcss()],
});
`;

const SOLID_INDEX_HTML_SOURCE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>pelen solid consumer</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

const BARE_SERVER_SMOKE_SOURCE = `import { pelen, custom, memoryCooldownStore } from "@pelen/kit";
import { pelen as pelenAi } from "@pelen/kit/ai";
import { THEMES, THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { encodeSSE, initialChatState, reduceChat } from "@pelen/kit/chat";
import {
  createAiSettingsService,
  createChatEngine,
  createChatHandler,
  memorySessionStore,
} from "@pelen/kit/chat/server";
import { formatBytesPerSec, formatGib } from "@pelen/kit/system";
import { createSystemHandler, createSystemSampler } from "@pelen/kit/system/server";
import { computeRunMetrics, safeArtifactUrl, wilsonInterval95 } from "@pelen/kit/eval";
import {
  createDefaultScorerRegistry,
  createEvalCopilotAgent,
  createEvalEngine,
  createEvalHandler,
  createFunctionTarget,
  memoryEvalStore,
} from "@pelen/kit/eval/server";
import { PELEN_SKILLS, getSkill, listSkills } from "@pelen/kit/skills";

if (pelen !== pelenAi) {
  throw new Error("Bare consumer: root @pelen/kit must match @pelen/kit/ai");
}
if (THEMES.length !== 18 || typeof THEME_INLINE_SCRIPT !== "string") {
  throw new Error("Bare consumer: @pelen/kit/themes check failed");
}
if (!encodeSSE({ type: "aborted" }).endsWith("\\n\\n")) {
  throw new Error("Bare consumer: @pelen/kit/chat encodeSSE failed");
}
if (reduceChat(initialChatState(), { type: "reset" }).messages.length !== 0) {
  throw new Error("Bare consumer: @pelen/kit/chat reduceChat failed");
}
if (!formatGib(1024 ** 3).includes("1.0") || !formatBytesPerSec(1024 ** 2).includes("MB/s")) {
  throw new Error("Bare consumer: @pelen/kit/system formatters failed");
}
if (
  PELEN_SKILLS.length !== 6 ||
  listSkills().length !== 6 ||
  getSkill("pelen")?.name !== "pelen" ||
  getSkill("pelen-eval")?.name !== "pelen-eval"
) {
  throw new Error("Bare consumer: @pelen/kit/skills check failed");
}

const router = pelen()
  .use(
    custom({
      id: "bare",
      defaultModel: "fake",
      transport: {
        async complete({ route }) {
          return { route, text: "bare-ok", toolCalls: [], finishReason: "stop" };
        },
        async *stream({ route }) {
          yield { type: "start", route };
          yield { type: "text-delta", text: "bare-ok" };
          yield { type: "finish", route, reason: "stop" };
        },
      },
    }),
  )
  .cooldowns(memoryCooldownStore())
  .build();

const completion = await router.complete({ messages: [{ role: "user", content: "hi" }] });
if (completion.text !== "bare-ok") {
  throw new Error("Bare consumer: router.complete failed");
}

const store = memorySessionStore();
const engine = createChatEngine({ router, store });
if (typeof engine.streamTurn !== "function") {
  throw new Error("Bare consumer: createChatEngine failed");
}
const aiSettings = await createAiSettingsService({
  router,
  getOverride: () => null,
  setOverride: () => {},
}).get(undefined);
if (aiSettings.effective?.provider !== "bare") {
  throw new Error("Bare consumer: createAiSettingsService failed");
}
const chatHandler = createChatHandler({ router, store, heartbeatMs: 0 });
const chatRes = await chatHandler(
  new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: { content: "hi" } }),
  }),
);
const chatBody = await chatRes.text();
if (chatRes.status !== 200 || !chatBody.includes('"text":"bare-ok"')) {
  throw new Error("Bare consumer: createChatHandler failed");
}

const sampler = createSystemSampler({
  probe: {
    async sample() {
      return {
        timestamp: 1700000000000,
        platform: "linux",
        uptimeSec: 60,
        cpu: { usagePercent: 10, cores: [10], loadAvg: [0.1, 0.1, 0.1] },
        memory: {
          totalBytes: 8 * 1024 ** 3,
          usedBytes: 4 * 1024 ** 3,
          freeBytes: 4 * 1024 ** 3,
          cachedBytes: 0,
          swapTotalBytes: 0,
          swapUsedBytes: 0,
        },
        gpus: [],
        disks: [],
      };
    },
  },
  minIntervalMs: 0,
});
const sysHandler = createSystemHandler({ sampler });
const sysRes = await sysHandler(new Request("http://localhost/api/system"));
const sysJson = await sysRes.json();
if (sysRes.status !== 200 || sysJson.cpu?.usagePercent !== 10) {
  throw new Error("Bare consumer: createSystemHandler failed");
}

if (
  safeArtifactUrl("javascript:alert(1)") !== null ||
  safeArtifactUrl("https://example.com/a.png") === null ||
  wilsonInterval95(9, 10).upper <= 0.9 ||
  computeRunMetrics([]).totalCases !== 0
) {
  throw new Error("Bare consumer: @pelen/kit/eval helpers failed");
}
const evalEngine = createEvalEngine({
  store: memoryEvalStore(),
  router,
  scorerRegistry: createDefaultScorerRegistry({ router }),
  targets: [
    createFunctionTarget({
      id: "bare-target",
      name: "Bare Target",
      execute: () => ({ text: "bare-ok", latencyMs: 5 }),
    }),
  ],
});
const bareDs = await evalEngine.createDataset({ name: "Bare Suite", tags: ["bare"] });
const bareCopilot = createEvalCopilotAgent({ engine: evalEngine });
const bareEvalHandler = createEvalHandler({ engine: evalEngine, basePath: "/api/eval" });
const bareEvalRes = await bareEvalHandler(new Request("http://localhost/api/eval/datasets"));
const bareEvalJson = await bareEvalRes.json();
if (
  bareEvalRes.status !== 200 ||
  !Array.isArray(bareEvalJson) ||
  bareEvalJson[0]?.id !== bareDs.id ||
  bareCopilot.tools.length < 5
) {
  throw new Error("Bare consumer: @pelen/kit/eval/server smoke failed");
}
`;

async function verifyBareServerConsumer(consumerDir, tarballPath, pkg, selection) {
  await writeFile(
    join(consumerDir, "package.json"),
    `${JSON.stringify(
      {
        name: "pelen-bare-consumer",
        private: true,
        type: "module",
        dependencies: {
          "@pelen/kit": `file:${tarballPath}`,
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  runNpm(["install", "--no-audit", "--no-fund"], {
    cwd: consumerDir,
  });

  const forbiddenPeers = new Set([...Object.keys(pkg.peerDependencies ?? {}), "@kobalte", "@trpc"]);
  for (const forbiddenPeer of forbiddenPeers) {
    if (existsSync(join(consumerDir, "node_modules", forbiddenPeer))) {
      throw new Error(`Bare pelen-only consumer unexpectedly installed optional peer ${forbiddenPeer}`);
    }
  }

  await writeFile(join(consumerDir, "bare-smoke.mjs"), BARE_SERVER_SMOKE_SOURCE, "utf8");
  runCommand(process.execPath, ["bare-smoke.mjs"], { cwd: consumerDir });
  console.log("Bare pelen-only consumer: zero optional peers installed and Node ESM smoke passed.");

  if (selection.selected.includes("bun")) {
    runCommand("bun", ["bare-smoke.mjs"], { cwd: consumerDir });
    console.log("Bare pelen-only consumer: Bun ESM smoke passed.");
  }
}

async function verifyServerConsumer(consumerDir, tarballPath, pkg, selection) {
  await writeFile(
    join(consumerDir, "package.json"),
    `${JSON.stringify(
      {
        name: "pelen-server-consumer",
        private: true,
        type: "module",
        dependencies: {
          "@pelen/kit": `file:${tarballPath}`,
          zod: pkg.devDependencies.zod,
          "@trpc/server": pkg.devDependencies["@trpc/server"],
        },
        devDependencies: {
          typescript: pkg.devDependencies.typescript,
          "@types/node": pkg.devDependencies["@types/node"],
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  runNpm(["install", "--no-audit", "--no-fund"], {
    cwd: consumerDir,
  });

  for (const forbiddenPeer of ["solid-js", "@kobalte", "@trpc/client"]) {
    if (existsSync(join(consumerDir, "node_modules", forbiddenPeer))) {
      throw new Error(`Server-only consumer unexpectedly installed ${forbiddenPeer}`);
    }
  }

  await writeFile(join(consumerDir, "smoke.mjs"), SERVER_SMOKE_SOURCE, "utf8");
  await writeFile(join(consumerDir, "index.ts"), SERVER_TYPECHECK_SOURCE, "utf8");

  runCommand(process.execPath, ["smoke.mjs"], { cwd: consumerDir });
  console.log("Server-only consumer: Node ESM smoke test passed.");

  if (selection.selected.includes("bun")) {
    runCommand("bun", ["smoke.mjs"], { cwd: consumerDir });
    console.log("Server-only consumer: Bun ESM smoke test passed.");
  }

  runConsumerScript(consumerDir, "typescript", "bin/tsc", [
    "--ignoreConfig",
    "--noEmit",
    "--target",
    "esnext",
    "--module",
    "nodenext",
    "--moduleResolution",
    "nodenext",
    "--types",
    "node",
    "--strict",
    "--skipLibCheck",
    "false",
    "index.ts",
  ]);
  console.log("Server-only consumer: strict TypeScript check (--skipLibCheck false) passed.");
}

async function verifyReactConsumer(consumerDir, tarballPath, pkg) {
  await writeFile(
    join(consumerDir, "package.json"),
    `${JSON.stringify(
      {
        name: "pelen-react-consumer",
        private: true,
        type: "module",
        dependencies: {
          "@pelen/kit": `file:${tarballPath}`,
          zod: pkg.devDependencies.zod,
          "@trpc/client": pkg.devDependencies["@trpc/client"],
        },
        devDependencies: {
          "@types/react": "^19.0.0",
          typescript: pkg.devDependencies.typescript,
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  runNpm(["install", "--no-audit", "--no-fund"], {
    cwd: consumerDir,
  });

  for (const forbiddenPeer of ["solid-js", "@kobalte"]) {
    if (existsSync(join(consumerDir, "node_modules", forbiddenPeer))) {
      throw new Error(`React/plain consumer unexpectedly installed ${forbiddenPeer}`);
    }
  }

  await writeFile(join(consumerDir, "component.tsx"), REACT_COMPONENT_SOURCE, "utf8");
  await writeFile(join(consumerDir, "smoke.mjs"), REACT_SMOKE_SOURCE, "utf8");

  runConsumerScript(consumerDir, "typescript", "bin/tsc", [
    "--ignoreConfig",
    "--noEmit",
    "--target",
    "esnext",
    "--jsx",
    "react-jsx",
    "--module",
    "nodenext",
    "--moduleResolution",
    "nodenext",
    "--strict",
    "component.tsx",
  ]);

  runCommand(process.execPath, ["smoke.mjs"], { cwd: consumerDir });

  const cssCheckScript = `
    import { existsSync } from "node:fs";
    import { fileURLToPath } from "node:url";
    for (const specifier of [
      "@pelen/kit/themes/themes.css",
      "@pelen/kit/themes/tailwind.css",
      "@pelen/kit/ui/tailwind.css",
    ]) {
      const resolved = fileURLToPath(import.meta.resolve(specifier));
      if (!existsSync(resolved)) {
        throw new Error(\`Resolved CSS file does not exist for \${specifier}: \${resolved}\`);
      }
    }
  `;
  runCommand(process.execPath, ["--input-type=module", "-e", cssCheckScript], {
    cwd: consumerDir,
  });
  console.log("React/plain consumer: JSX typecheck, ESM smoke, CSS resolution, and zero-solid/kobalte check passed.");
}

async function verifySolidConsumer(consumerDir, tarballPath, pkg) {
  await writeFile(
    join(consumerDir, "package.json"),
    `${JSON.stringify(
      {
        name: "pelen-solid-consumer",
        private: true,
        type: "module",
        dependencies: {
          "@pelen/kit": `file:${tarballPath}`,
          "solid-js": pkg.devDependencies["solid-js"],
          "@kobalte/core": pkg.devDependencies["@kobalte/core"],
          clsx: pkg.devDependencies.clsx,
          "tailwind-merge": pkg.devDependencies["tailwind-merge"],
          "class-variance-authority": pkg.devDependencies["class-variance-authority"],
        },
        devDependencies: {
          vite: pkg.devDependencies.vite,
          "vite-plugin-solid": pkg.devDependencies["vite-plugin-solid"],
          tailwindcss: pkg.devDependencies.tailwindcss,
          "@tailwindcss/vite": pkg.devDependencies["@tailwindcss/vite"],
          typescript: pkg.devDependencies.typescript,
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  runNpm(["install", "--no-audit", "--no-fund"], {
    cwd: consumerDir,
  });

  for (const forbiddenPeer of ["zod", "@trpc"]) {
    if (existsSync(join(consumerDir, "node_modules", forbiddenPeer))) {
      throw new Error(`Solid consumer unexpectedly installed ${forbiddenPeer}`);
    }
  }

  await mkdir(join(consumerDir, "src"), { recursive: true });
  await writeFile(join(consumerDir, "index.html"), SOLID_INDEX_HTML_SOURCE, "utf8");
  await writeFile(join(consumerDir, "vite.config.ts"), SOLID_VITE_CONFIG_SOURCE, "utf8");
  await writeFile(
    join(consumerDir, "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          lib: ["ES2022", "DOM", "DOM.Iterable"],
          types: ["vite/client"],
          jsx: "preserve",
          jsxImportSource: "solid-js",
          strict: true,
          skipLibCheck: true,
          noEmit: true,
        },
        include: ["src"],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  await writeFile(join(consumerDir, "src", "styles.css"), SOLID_STYLES_SOURCE, "utf8");
  await writeFile(join(consumerDir, "src", "app.tsx"), SOLID_APP_SOURCE, "utf8");
  await writeFile(join(consumerDir, "src", "main.tsx"), SOLID_MAIN_SOURCE, "utf8");

  runConsumerScript(consumerDir, "vite", "bin/vite.js", ["build"]);

  const assetsDir = join(consumerDir, "dist", "assets");
  const assetFiles = await readdir(assetsDir);
  const cssFiles = assetFiles.filter((file) => file.endsWith(".css"));
  if (cssFiles.length === 0) {
    throw new Error("Solid + Tailwind v4 consumer emitted no CSS files in dist/assets/");
  }
  const combinedCss = (
    await Promise.all(cssFiles.map((file) => readFile(join(assetsDir, file), "utf8")))
  ).join("\n");

  for (const requiredToken of [".bg-card", ".w-60", "--chart-0", "--syn-keyword"]) {
    if (!combinedCss.includes(requiredToken)) {
      throw new Error(
        `Solid + Tailwind v4 consumer CSS is missing expected token/utility: ${requiredToken}`,
      );
    }
  }

  const solidResolve = runCommand(
    process.execPath,
    ["--conditions=solid", "--input-type=module", "-e", "console.log(import.meta.resolve('@pelen/kit/ui'))"],
    { cwd: consumerDir, capture: true },
  );
  const resolvedUi = solidResolve.stdout.trim();
  if (!resolvedUi.endsWith("/dist/ui/index.jsx")) {
    throw new Error(`Expected solid condition to resolve @pelen/kit/ui to /dist/ui/index.jsx, got: ${resolvedUi}`);
  }

  runConsumerScript(consumerDir, "typescript", "bin/tsc", ["--noEmit", "-p", "tsconfig.json"]);
  console.log("Solid + Tailwind v4 consumer: Vite build, CSS utilities, solid export condition, and tsc passed.");
}

async function verifySiteBuild() {
  runNpm(["run", "site:build"], {
    cwd: repoRoot,
    env: { ...process.env, PELEN_BASE: "/", PELEN_SITE_URL: "https://pelen.dev/" },
  });

  const expectedSiteFiles = [
    "site/dist/index.html",
    "site/dist/_headers",
    "site/dist/robots.txt",
    "site/dist/sitemap.xml",
    "site/dist/llms.txt",
    "site/dist/llms-full.txt",
    "site/dist/404.html",
    "site/dist/getting-started.html",
    "site/dist/eval.html",
    "site/dist/components/chat-sidebar.html",
    "site/dist/components/eval-lab.html",
    "site/dist/components.html",
    "site/dist/skills.html",
    ...SKILL_NAMES.map((name) => `site/dist/skills/${name}.md`),
    "site/dist/skills/pelen-skills.md",
  ];

  for (const relPath of expectedSiteFiles) {
    const absPath = join(repoRoot, relPath);
    if (!existsSync(absPath)) {
      throw new Error(`Site build is missing expected output file: ${relPath}`);
    }
  }

  // Cloudflare Pages only serves `<route>/index.html` at `/<route>/` (308 from the slashless URL),
  // so route copies must be flat `<route>.html` files that match canonical/sitemap URLs.
  for (const relPath of [
    "site/dist/getting-started/index.html",
    "site/dist/components/index.html",
    "site/dist/components/chat-sidebar/index.html",
    "site/dist/skills/index.html",
  ]) {
    if (existsSync(join(repoRoot, relPath))) {
      throw new Error(`Site build must not emit directory route copy ${relPath}; use flat <route>.html`);
    }
  }

  const llmsTxt = await readFile(join(repoRoot, "site/dist/llms.txt"), "utf8");
  if (!llmsTxt.includes("https://pelen.dev/")) {
    throw new Error("site/dist/llms.txt must reference https://pelen.dev/");
  }

  const indexHtml = await readFile(join(repoRoot, "site/dist/index.html"), "utf8");
  if (!indexHtml.includes("/assets/") || indexHtml.includes("/pelen/assets/")) {
    throw new Error("site/dist/index.html must reference /assets/ (not /pelen/assets/)");
  }
  if (!indexHtml.includes("https://pelen.dev/")) {
    throw new Error("site/dist/index.html must reference https://pelen.dev/");
  }

  const gettingStartedHtml = await readFile(
    join(repoRoot, "site/dist/getting-started.html"),
    "utf8",
  );
  if (
    !gettingStartedHtml.includes(
      '<link rel="canonical" href="https://pelen.dev/getting-started" />',
    ) ||
    !gettingStartedHtml.includes(
      '<meta property="og:url" content="https://pelen.dev/getting-started" />',
    )
  ) {
    throw new Error(
      "site/dist/getting-started.html must include route-specific canonical and og:url metadata",
    );
  }

  const notFoundHtml = await readFile(join(repoRoot, "site/dist/404.html"), "utf8");
  if (
    !notFoundHtml.includes("noindex") ||
    notFoundHtml.includes('rel="canonical"') ||
    notFoundHtml.includes('property="og:url"')
  ) {
    throw new Error(
      'site/dist/404.html must include noindex and omit rel="canonical" and property="og:url"',
    );
  }

  const headers = await readFile(join(repoRoot, "site/dist/_headers"), "utf8");
  for (const requiredHeader of [
    "X-Content-Type-Options: nosniff",
    "Cache-Control: public, max-age=0, must-revalidate",
    "! Cache-Control",
    "Cache-Control: public, max-age=31536000, immutable",
    "/*.md",
  ]) {
    if (!headers.includes(requiredHeader)) {
      throw new Error(`site/dist/_headers is missing expected rule/header: ${requiredHeader}`);
    }
  }

  const robotsTxt = await readFile(join(repoRoot, "site/dist/robots.txt"), "utf8");
  if (!robotsTxt.includes("Sitemap: https://pelen.dev/sitemap.xml")) {
    throw new Error("site/dist/robots.txt must reference Sitemap: https://pelen.dev/sitemap.xml");
  }

  const sitemapXml = await readFile(join(repoRoot, "site/dist/sitemap.xml"), "utf8");
  if (
    !sitemapXml.includes("<loc>https://pelen.dev/</loc>") ||
    !sitemapXml.includes("<loc>https://pelen.dev/getting-started</loc>")
  ) {
    throw new Error("site/dist/sitemap.xml must include root and /getting-started <loc> entries");
  }

  console.log(`Site build check passed (${expectedSiteFiles.length} expected artifacts verified).`);
}

/**
 * Dedicated tarball consumer per selected Runtime, keyed by `RuntimeName`
 * (`(consumerDir, tarballPath, pkg) => Promise<void>`); filled by the Bun,
 * Deno and edge consumer tasks.
 */
const RUNTIME_CONSUMERS = {};

/**
 * esbuild condition sets for the edge consumer: Cloudflare Workers (`workerd`)
 * and Vercel Edge (`edge-light`). Each bundle must resolve with no built-ins.
 */
const EDGE_CONDITION_SETS = [
  ["workerd", ["workerd", "worker", "browser", "import", "default"]],
  ["edge-light", ["edge-light", "browser", "import", "default"]],
];
/** The only globals the edge vm context exposes (Web-standard, Workers-like). */
const WEB_GLOBAL_NAMES = [
  "Request", "Response", "Headers", "ReadableStream", "WritableStream", "TransformStream", "TextEncoder", "TextDecoder",
  "TextEncoderStream", "TextDecoderStream", "URL", "URLSearchParams", "AbortController", "AbortSignal", "Blob", "FormData",
  "File", "Event", "EventTarget", "DOMException", "crypto", "console", "setTimeout", "clearTimeout", "setInterval",
  "clearInterval", "queueMicrotask", "structuredClone", "atob", "btoa", "performance",
  // Same-realm typed arrays so Web streams/encoders and bundled code agree on instanceof checks.
  "ArrayBuffer", "Uint8Array", "DataView",
];
/** Node-only globals that must be absent from the edge vm context. */
const NODE_ONLY_GLOBALS = ["process", "Buffer", "require", "global", "setImmediate", "module", "__dirname"];
/** Packages a Runtime consumer installs besides the tarball (optional RPC peers + `openai`). */
const CONSUMER_STOP_PACKAGES = ["openai", "zod", "@trpc/server", "@trpc/client"];

/**
 * Creates a `node:vm` context exposing only `WEB_GLOBAL_NAMES` plus a `fetch`
 * that throws (the smoke must never touch the network).
 *
 * @throws {Error} When any `NODE_ONLY_GLOBALS` name is reachable in the context.
 */
function createWebGlobalsContext() {
  const sandbox = Object.fromEntries(WEB_GLOBAL_NAMES.map((name) => [name, globalThis[name]]));
  sandbox.fetch = async () => {
    throw new Error("edge smoke: unexpected network fetch");
  };
  const context = vm.createContext(sandbox);
  for (const name of NODE_ONLY_GLOBALS) {
    if (vm.runInContext(`typeof ${name}`, context) !== "undefined") {
      throw new Error(`Edge vm context leaks ${name}`);
    }
  }
  return context;
}

/**
 * Public specifiers of every web Entry Point a Runtime consumer imports, from
 * the Entry Point Manifest: all `web` rows except `./ui` (SolidJS/Kobalte
 * peers, verified by the Solid consumer).
 */
function webConsumerSpecifiers() {
  return ENTRY_POINTS.filter((entry) => entry.runtime === "web" && entry.srcDir !== "ui").map(publicSpecifier);
}

/** Writes a Runtime consumer `package.json` depending on the tarball and the optional RPC peers. */
async function writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, name) {
  const dependencies = { "@pelen/kit": `file:${tarballPath}` };
  for (const peer of CONSUMER_STOP_PACKAGES) {
    if (peer === "openai") continue; // hard dependency of @pelen/kit, installed transitively
    const range = pkg.devDependencies?.[peer];
    if (range === undefined) throw new Error(`Runtime consumer: package.json devDependencies has no ${peer}`);
    dependencies[peer] = range;
  }
  await writeFile(
    join(consumerDir, "package.json"),
    `${JSON.stringify({ name, private: true, type: "module", dependencies }, null, 2)}\n`,
    "utf8",
  );
}

/** Copies consumer harness files, the import-graph walker and the Node-leak canary package. */
async function copyConsumerFiles(consumerDir, names) {
  for (const name of names) await cp(join(repoRoot, "scripts/consumers", name), join(consumerDir, name));
  await cp(join(repoRoot, "scripts/lib/import-graph.mjs"), join(consumerDir, "import-graph.mjs"));
  await cp(join(repoRoot, "tests/fixtures/node-leak"), join(consumerDir, "canary"), { recursive: true });
}

/**
 * Edge Runtime consumer: installs the packed tarball, proves esbuild
 * `platform: "neutral"` rejects a Node-leaking canary, then bundles
 * `edge-worker.mjs` per `EDGE_CONDITION_SETS` and runs it in a
 * Web-globals-only vm context (smoke + chat SSE round-trip).
 */
async function verifyEdgeConsumer(consumerDir, tarballPath, pkg) {
  await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-edge-consumer");
  runNpm(["install", "--no-audit", "--no-fund"], { cwd: consumerDir });
  await copyConsumerFiles(consumerDir, ["canary.mjs", "runtime-smoke.mjs", "edge-worker.mjs"]);
  const expectedSpecifiers = webConsumerSpecifiers();
  const workerSpecifiers = new Set(
    extractModuleSpecifiers("edge-worker.mjs", await readFile(join(consumerDir, "edge-worker.mjs"), "utf8")).filter(
      (specifier) => specifier === "@pelen/kit" || specifier.startsWith("@pelen/kit/"),
    ),
  );
  const missingSpecifiers = expectedSpecifiers.filter((specifier) => !workerSpecifiers.has(specifier));
  const extraSpecifiers = [...workerSpecifiers].filter((specifier) => !expectedSpecifiers.includes(specifier));
  if (missingSpecifiers.length > 0 || extraSpecifiers.length > 0) {
    throw new Error(
      `Edge worker must import exactly the manifest's web Entry Points except ./ui (missing: ${
        missingSpecifiers.join(", ") || "none"
      }; unexpected: ${extraSpecifiers.join(", ") || "none"})`,
    );
  }
  const esbuild = await import("esbuild");
  const bundle = (entry, conditions) =>
    esbuild.build({
      entryPoints: [join(consumerDir, entry)],
      absWorkingDir: consumerDir,
      bundle: true,
      platform: "neutral",
      format: "iife",
      globalName: "__pelenWorker",
      mainFields: ["module", "main"],
      conditions,
      target: "es2022",
      write: false,
      logLevel: "silent",
    });

  let canaryError = "";
  try {
    await bundle("canary/index.js", EDGE_CONDITION_SETS[0][1]);
  } catch (error) {
    canaryError = String(error?.message ?? error);
  }
  if (!canaryError.includes('Could not resolve "node:fs"')) {
    throw new Error("Edge canary: esbuild bundled a node:fs import under platform neutral");
  }

  const leakContext = createWebGlobalsContext();
  let leakThrew = false;
  try {
    vm.runInContext("process.env", leakContext);
  } catch {
    leakThrew = true;
  }
  if (!leakThrew) throw new Error("Edge canary: vm context exposed process");

  for (const [label, conditions] of EDGE_CONDITION_SETS) {
    let result;
    try {
      result = await bundle("edge-worker.mjs", conditions);
    } catch (error) {
      throw new Error(`Edge ${label}: neutral bundle failed: ${String(error?.message ?? error)}`, {
        cause: error,
      });
    }
    const context = createWebGlobalsContext();
    new vm.Script(result.outputFiles[0].text, { filename: `edge-worker.${label}.js` }).runInContext(context);
    const worker = context.__pelenWorker?.default;
    if (typeof worker?.fetch !== "function") throw new Error(`Edge ${label}: bundle has no default fetch export`);
    const env = { OPENAI_API_KEY: CANARY_KEY };
    const smoke = await worker.fetch(new Request("https://edge.test/smoke"), env);
    const smokeText = await smoke.text();
    if (smoke.status !== 200 || !smokeText.includes('"ok":true') || smokeText.includes(CANARY_KEY)) {
      throw new Error(`Edge ${label}: smoke failed (${smoke.status}) ${smokeText.slice(0, 200)}`);
    }
    const { modules } = JSON.parse(smokeText);
    if (modules !== expectedSpecifiers.length) {
      throw new Error(
        `Edge ${label}: worker loaded ${modules} non-empty Entry Points, expected ${expectedSpecifiers.length} (${expectedSpecifiers.join(", ")})`,
      );
    }
    const chatResponse = await worker.fetch(
      new Request("https://edge.test/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: { content: "hi" } }),
      }),
      env,
    );
    const chatText = await chatResponse.text();
    if (chatResponse.status !== 200 || !chatText.includes('"text":"smoke-ok"') || chatText.includes(CANARY_KEY)) {
      throw new Error(`Edge ${label}: chat round-trip failed (${chatResponse.status})`);
    }
    console.log(
      `Edge consumer (${label}): neutral bundle resolved with no built-ins and ran in a Web-globals-only vm context (${smokeText}).`,
    );
  }
}
RUNTIME_CONSUMERS.edge = verifyEdgeConsumer;

/** Absolute path of the `bun` binary (resolved by Bun itself, so PATH stubs cannot shadow it). */
function resolveBunPath() {
  const result = runCommand("bun", ["-e", "console.log(process.execPath)"], { capture: true });
  const bunPath = result.stdout.trim();
  if (bunPath === "") throw new Error("Bun consumer: could not resolve the bun executable path");
  return bunPath;
}

/**
 * Bun-only Runtime consumer: installs the packed tarball with `bun install`
 * and runs `bun-consumer.mjs` under Bun with a `node` stub first on PATH that
 * exits 97, so any accidental Node use fails the run. The consumer walks every
 * web Entry Point's import graph (canary must be caught), round-trips the
 * smoke chat handler through `Bun.serve` on an ephemeral 127.0.0.1 port and
 * runs the shared Web-standard smoke checks.
 */
async function verifyBunConsumer(consumerDir, tarballPath, pkg) {
  await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-bun-consumer");
  const bunPath = resolveBunPath();
  let env = process.env;
  if (process.platform === "win32") {
    console.log("Bun consumer: skipping the failing node stub on win32 (CI runs Linux).");
  } else {
    const stubDir = join(consumerDir, ".node-stub");
    await mkdir(stubDir, { recursive: true });
    await writeFile(
      join(stubDir, "node"),
      "#!/bin/sh\necho 'node must not run in the Bun-only consumer' >&2\nexit 97\n",
      { mode: 0o755 },
    );
    env = { ...process.env, PATH: `${stubDir}${delimiter}${process.env.PATH ?? ""}` };
  }
  runCommand(bunPath, ["install", "--no-progress"], { cwd: consumerDir, env });
  await copyConsumerFiles(consumerDir, ["canary.mjs", "runtime-smoke.mjs", "bun-consumer.mjs"]);
  await writeFile(join(consumerDir, "entries.json"), JSON.stringify(webConsumerSpecifiers()), "utf8");
  runCommand(bunPath, ["bun-consumer.mjs"], { cwd: consumerDir, env });
}
RUNTIME_CONSUMERS.bun = verifyBunConsumer;

async function main() {
  const pkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8"));
  const depNames = Object.keys(pkg.dependencies ?? {});
  if (depNames.length !== 1 || depNames[0] !== "openai") {
    throw new Error(
      `Expected package.json dependencies to be strictly ["openai"], received ${JSON.stringify(depNames)}`,
    );
  }
  for (const peer of Object.keys(pkg.peerDependencies ?? {})) {
    if (pkg.peerDependenciesMeta?.[peer]?.optional !== true) {
      throw new Error(
        `Expected peerDependency "${peer}" to have peerDependenciesMeta["${peer}"].optional === true`,
      );
    }
  }
  const expectedTarball = `pelen-kit-${pkg.version}.tgz`;
  const tempDirs = [];
  const createTempDir = async (prefix) => {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  const selection = resolveRuntimeSelection(
    runtimeFlags,
    (runtime) => runtime === "edge" || hasBinary(runtime),
  );
  console.log(
    `Runtime consumers: ${selection.selected.join(", ") || "none"}${
      selection.skipped.length > 0
        ? ` (skipped, binary missing: ${selection.skipped.join(", ")})`
        : ""
    }`,
  );

  try {
    await verifyDistBoundaries();

    const packDir = await createTempDir("pelen-verify-pack-");
    const packResult = runNpm(
      ["pack", "--json", "--pack-destination", packDir],
      { cwd: repoRoot, capture: true },
    );
    const packInfo = parsePackOutput(packResult.stdout);
    if (packInfo.filename !== expectedTarball) {
      throw new Error(`Expected tarball ${expectedTarball}, received ${packInfo.filename}`);
    }
    const tarballPath = join(packDir, packInfo.filename);
    const packedPaths = (packInfo.files ?? []).map((entry) => entry.path);

    for (const required of REQUIRED_FILES) {
      if (!packedPaths.includes(required)) {
        throw new Error(`Packed tarball is missing required file: ${required}`);
      }
    }

    const forbidden = packedPaths.filter(isForbiddenPath);
    if (forbidden.length > 0) {
      throw new Error(`Packed tarball includes forbidden files: ${forbidden.join(", ")}`);
    }

    const srcModules = await collectSrcModules(join(repoRoot, "src"));
    const unexpectedDistFiles = packedPaths.filter(
      (filePath) =>
        filePath.replace(/\\/g, "/").startsWith("dist/") &&
        !isValidDistPath(filePath, srcModules),
    );
    if (unexpectedDistFiles.length > 0) {
      throw new Error(
        `Packed tarball includes unexpected dist/ artifacts: ${unexpectedDistFiles.join(", ")}`,
      );
    }

    const unexpectedSkillFiles = packedPaths.filter((filePath) => {
      const normalized = filePath.replace(/\\/g, "/");
      return normalized.startsWith("skills/") && !ALLOWED_SKILL_FILES.has(normalized);
    });
    if (unexpectedSkillFiles.length > 0) {
      throw new Error(
        `Packed tarball includes unexpected skills/ files: ${unexpectedSkillFiles.join(", ")}`,
      );
    }

    console.log(
      `Verified tarball ${packInfo.filename} (${packedPaths.length} files, ${packInfo.size} bytes).`,
    );

    if (!selection.runtimeOnly) {
      const bareDir = await createTempDir("pelen-verify-bare-");
      await verifyBareServerConsumer(bareDir, tarballPath, pkg, selection);

      const serverDir = await createTempDir("pelen-verify-server-");
      await verifyServerConsumer(serverDir, tarballPath, pkg, selection);

      const reactDir = await createTempDir("pelen-verify-react-");
      await verifyReactConsumer(reactDir, tarballPath, pkg);

      const solidDir = await createTempDir("pelen-verify-solid-");
      await verifySolidConsumer(solidDir, tarballPath, pkg);

      await verifySiteBuild();
    }

    for (const runtime of selection.selected) {
      const verify = RUNTIME_CONSUMERS[runtime];
      // A missing consumer may only be reported (deno until its consumer lands);
      // under --require-runtimes it fails instead of passing silently.
      if (checkRuntimeConsumer(runtime, verify !== undefined, runtimeFlags) === "unimplemented") {
        console.log(`${runtime} consumer not implemented yet`);
        continue;
      }
      await verify(await createTempDir(`pelen-verify-${runtime}-`), tarballPath, pkg);
    }
  } finally {
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  }
}

await main();
