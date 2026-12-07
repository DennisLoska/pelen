import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const runBun = process.argv.includes("--bun");

const SKILL_FILES = [
  "skills/pelen/SKILL.md",
  "skills/pelen-themes/SKILL.md",
  "skills/pelen-ai/SKILL.md",
  "skills/pelen-chat/SKILL.md",
  "skills/pelen-ui/SKILL.md",
];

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
  "dist/themes/index.js",
  "dist/themes/index.d.ts",
  "dist/themes/themes.css",
  "dist/themes/tailwind.css",
  "dist/chat/index.js",
  "dist/chat/index.d.ts",
  "dist/chat/server/index.js",
  "dist/chat/server/index.d.ts",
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

// `pelen/ui` ships as one bundle (above); per-module files are declarations only.
const UI_DIST_PREFIX = "ui/";
const UI_ALLOWED_DIST_EXTENSIONS = [".d.ts.map", ".d.ts"];

// Entry Points that must stay free of Optional UI Peers.
const NON_UI_DIST_DIRS = ["ai", "themes", "chat"];
const UI_PEER_IMPORT = /["'](?:solid-js|@kobalte\/core)(?:\/[^"']*)?["']/;
const UI_PEER_SPECIFIER = /^(?:solid-js|@kobalte)(?:\/|$)/;

function extractModuleSpecifiers(fileName, content) {
  const source = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
  const specifiers = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
    ) {
      specifiers.push(node.arguments[0].text);
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    }
    if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
      specifiers.push(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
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

async function collectJsFiles(dir, files = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectJsFiles(full, files);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push(full);
    }
  }
  return files;
}

async function collectJsAndDtsFiles(dir, files = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectJsAndDtsFiles(full, files);
    } else if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".d.ts"))) {
      files.push(full);
    }
  }
  return files;
}

async function verifyDistBoundaries() {
  const distDir = join(repoRoot, "dist");
  const offenders = [];
  for (const sub of NON_UI_DIST_DIRS) {
    for (const file of await collectJsFiles(join(distDir, sub))) {
      if (UI_PEER_IMPORT.test(await readFile(file, "utf8"))) {
        offenders.push(file.slice(repoRoot.length + 1));
      }
    }
  }
  for (const file of await collectJsAndDtsFiles(join(distDir, "skills"))) {
    const content = await readFile(file, "utf8");
    if (extractModuleSpecifiers(file, content).some((specifier) => UI_PEER_SPECIFIER.test(specifier))) {
      offenders.push(file.slice(repoRoot.length + 1));
    }
  }
  const rootEntry = join(distDir, "index.js");
  if (UI_PEER_IMPORT.test(await readFile(rootEntry, "utf8"))) {
    offenders.push("dist/index.js");
  }
  if (offenders.length > 0) {
    throw new Error(`Non-UI Entry Points import Optional UI Peers: ${offenders.join(", ")}`);
  }

  for (const bundle of ["dist/ui/index.jsx", "dist/ui/index.js"]) {
    const source = await readFile(join(repoRoot, bundle), "utf8");
    if (/from\s*["']\.\.?\//.test(source) || /import\(\s*["']\.\.?\//.test(source)) {
      throw new Error(`${bundle} must not contain relative imports`);
    }
    if (!/from\s*["']pelen\/themes["']/.test(source)) {
      throw new Error(`${bundle} must import the shared "pelen/themes" runtime`);
    }
  }
  console.log("Verified dist/ boundaries (no UI peers outside dist/ui, shared pelen/themes runtime).");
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
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    shell: process.platform === "win32" && (command === "npm" || command === "bun"),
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

const SMOKE_SOURCE = `import {
  pelen,
  custom,
  memoryCooldownStore,
  PelenError,
  KerfError,
  PELEN_VERSION,
  PELEN_USER_AGENT,
} from "pelen";
import {
  pelen as pelenAi,
  PelenError as PelenAiError,
} from "pelen/ai";
import {
  CHAT_PROTOCOL_VERSION,
  initialChatState,
  reduceChat,
  scriptedReply,
  scriptedTransport,
  streamChat,
} from "pelen/chat";
import {
  createChatHandler,
  createSSEResponse,
  memorySessionStore,
  toChatError,
} from "pelen/chat/server";
import { PELEN_SKILLS, getSkill, listSkills } from "pelen/skills";

if (pelen !== pelenAi || PelenError !== PelenAiError) {
  throw new Error("Root pelen entry must re-export pelen/ai symbols");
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
if (authError.toJSON().code !== "auth" || !(authError instanceof KerfError)) {
  throw new Error("Installed package error export failed");
}

if (PELEN_USER_AGENT !== \`Pelen/\${PELEN_VERSION}\`) {
  throw new Error("Installed package version constants mismatch");
}

if (CHAT_PROTOCOL_VERSION !== 1) {
  throw new Error("Installed package pelen/chat protocol version mismatch");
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
  throw new Error("Installed package pelen/chat stream smoke failed");
}

const chatHandler = createChatHandler({ router, store: memorySessionStore(), heartbeatMs: 0 });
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
  throw new Error("Installed package pelen/chat/server handler smoke failed");
}
if (toChatError(new Error("secret")).code !== "internal") {
  throw new Error("Installed package pelen/chat/server error map smoke failed");
}
const sseResponse = createSSEResponse({ heartbeatMs: 0, onStream(w) { w.send({ type: "aborted" }); w.close(); } });
if (!(await sseResponse.text()).includes('"type":"aborted"')) {
  throw new Error("Installed package pelen/chat/server SSE smoke failed");
}
if (
  PELEN_SKILLS.length !== 5 ||
  listSkills().length !== 5 ||
  getSkill("pelen-ui")?.name !== "pelen-ui"
) {
  throw new Error("Installed package pelen/skills smoke failed");
}
`;

const TYPECHECK_SOURCE = `import {
  anthropic,
  createRouter,
  custom,
  fileCooldownStore,
  kerf,
  KerfError,
  lmstudio,
  memoryCooldownStore,
  ModelNotAllowedError,
  openai,
  openaiCompatible,
  opencodeGo,
  pelen,
  PelenError,
  RoutesExhaustedError,
} from "pelen";
import type {
  Catalog,
  Completion,
  FileCooldownStoreOptions,
  KerfErrorOptions,
  PelenErrorOptions,
  Router,
  RouterStatus,
  StreamEvent,
  StructuredCompletion,
} from "pelen";
import { pelen as pelenFromAi, PelenError as PelenErrorFromAi } from "pelen/ai";
import type { Router as AiRouter } from "pelen/ai";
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
  scriptedReply,
  scriptedTransport,
  sseTransport,
  streamChat,
} from "pelen/chat";
import type {
  AiSettingsSnapshot,
  ChatEvent,
  ChatRequest,
  ChatState,
  ChatTransport,
  SSEMessage,
  UiMessage,
} from "pelen/chat";
import { createChatHandler, createHonoChatRoute, memorySessionStore } from "pelen/chat/server";
import type { ChatSessionStore, ChatTool, SafeChatError } from "pelen/chat/server";
import { PELEN_SKILLS, getSkill, listSkills } from "pelen/skills";
import type { PelenSkill, SkillName } from "pelen/skills";

const storeOptions: FileCooldownStoreOptions = { lockTimeoutMs: 1_000 };
const errorOptions: PelenErrorOptions = { status: 429, retryAfterMs: 1_000 };
const legacyErrorOptions: KerfErrorOptions = errorOptions;
const err: PelenError = new PelenError("rate_limited", errorOptions);
const legacyErr: KerfError = new KerfError("rate_limited", legacyErrorOptions);
const denied: ModelNotAllowedError = new ModelNotAllowedError({ provider: "openai", model: "x" });
const exhausted: RoutesExhaustedError = new RoutesExhaustedError([]);
void err;
void legacyErr;
void denied;
void exhausted;
void kerf;
void PelenErrorFromAi;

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
  const snap: AiSettingsSnapshot | null = null;
  void CHAT_PROTOCOL_HEADER;
  void CHAT_PROTOCOL_VERSION;
  void chatReq;
  void chatTransport;
  void scripted;
  void streamChat;
  void txt;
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
const chatHandler: (req: Request) => Promise<Response> = createChatHandler({
  router,
  store: chatStore,
  authorize: () => "user",
  tools: [chatTool],
});
const honoRoute = createHonoChatRoute({ router });
const safeErr: SafeChatError = { code: "internal", message: "x", retryable: false };
const skillName: SkillName = "pelen-ui";
const skillEntry: PelenSkill | undefined = getSkill(skillName);
const skillMeta = listSkills();
void PELEN_SKILLS;
void skillEntry;
void skillMeta;
void chatHandler;
void honoRoute;
void safeErr;
`;

async function main() {
  const pkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8"));
  const expectedTarball = `pelen-${pkg.version}.tgz`;
  const workDir = await mkdtemp(join(tmpdir(), "pelen-verify-"));
  const packDir = join(workDir, "pack");
  const consumerDir = join(workDir, "consumer");

  try {
    await verifyDistBoundaries();
    await mkdir(packDir, { recursive: true });
    await mkdir(consumerDir, { recursive: true });

    const packResult = runCommand(
      "npm",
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

    await writeFile(
      join(consumerDir, "package.json"),
      `${JSON.stringify(
        {
          name: "pelen-smoke-consumer",
          private: true,
          type: "module",
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    runCommand(
      "npm",
      ["install", "--no-audit", "--no-fund", "--prefer-offline", tarballPath],
      { cwd: consumerDir },
    );

    await writeFile(join(consumerDir, "smoke.mjs"), SMOKE_SOURCE, "utf8");
    await writeFile(join(consumerDir, "typecheck.ts"), TYPECHECK_SOURCE, "utf8");
    await writeFile(
      join(consumerDir, "tsconfig.json"),
      `${JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            lib: ["ES2022", "DOM", "DOM.Iterable"],
            strict: true,
            noUncheckedIndexedAccess: true,
            verbatimModuleSyntax: true,
            skipLibCheck: true,
            noEmit: true,
          },
          include: ["typecheck.ts"],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    runCommand(process.execPath, ["smoke.mjs"], { cwd: consumerDir });
    console.log("Node ESM installed-package smoke test passed.");

    const tscBin = resolve(repoRoot, "node_modules", "typescript", "bin", "tsc");
    runCommand(process.execPath, [tscBin, "--noEmit", "-p", join(consumerDir, "tsconfig.json")], {
      cwd: consumerDir,
    });
    console.log("External TypeScript consumer declaration check passed.");

    if (runBun) {
      runCommand("bun", ["smoke.mjs"], { cwd: consumerDir });
      console.log("Bun ESM installed-package smoke test passed.");
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

await main();
