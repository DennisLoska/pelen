#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const scriptPath = fileURLToPath(import.meta.url);
const defaultRepoRoot = resolve(dirname(scriptPath), "..");

// Avoid matching the "sk-" inside words such as "task-breakdown".
export const KEY_SHAPES = [
  { name: "anthropic", pattern: /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{16,}/ },
  { name: "openai", pattern: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/ },
  { name: "google", pattern: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{20,}/ },
  { name: "github", pattern: /(?<![A-Za-z0-9_-])ghp_[A-Za-z0-9]{20,}/ },
  { name: "githubPat", pattern: /(?<![A-Za-z0-9_-])github_pat_[A-Za-z0-9_]{20,}/ },
  { name: "privateKey", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export const PACKAGE_FORBIDDEN_PREFIXES = [
  "demo/", "site/", "src/", "tests/", "docs/", "scripts/", "templates/", "coverage/", ".github/", ".git/",
];

const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH(?!OR))/i;
const DATABASE = /(?:\.db|\.sqlite[^/]*|-wal|-shm|-journal)$/i;
const TEST_FILE = /\.(?:test|spec)\.[^/]+$/;
const DEMO_STATE = /^demo\/(?:data|attachments|\.verify)\//;
/** Belongs on the Media Branch. Binary files on a code branch stay in every clone. */
const VERIFICATION_MEDIA = /^pr-media\/|\.webm$/i;
const SENTINEL_PATH = "demo/shared/sentinel.ts";
const SENTINEL_FORMAT = /^pelen-demo-sentinel-[0-9a-f]{12}$/;
const toPosix = (file) => file.replaceAll("\\", "/");
const keyShape = (text) => KEY_SHAPES.find(({ pattern }) => pattern.test(text));

function violation(rule, file, message) {
  return { rule, file: keyShape(file) ? "[redacted path]" : file, message };
}

function* walk(root, shouldIgnore = () => false, directory = "") {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const file = directory ? directory + "/" + entry.name : entry.name;
    if (entry.isDirectory()) {
      if (!shouldIgnore(file, entry.name)) yield* walk(root, shouldIgnore, file);
    } else if (entry.isFile()) {
      yield file;
    }
  }
}

const isBinary = (bytes) => bytes.subarray(0, 8000).includes(0);

function readText(path) {
  // A tracked path may have been deleted locally or may point outside the checkout.
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return null;
  const bytes = readFileSync(path);
  return isBinary(bytes) ? null : bytes.toString("utf8");
}

function readManifest(path) {
  const text = readText(path);
  try {
    const pkg = JSON.parse(text);
    return pkg && typeof pkg === "object" && !Array.isArray(pkg) ? pkg : null;
  } catch {
    return null;
  }
}

export function listRepoFiles(repoRoot) {
  if (!existsSync(join(repoRoot, ".git"))) {
    // Root-relative paths only: nested src/generated/ or src/dist/ directories hold real sources.
    const ignore = new Set([
      ".git", "node_modules", "dist", "coverage",
      "demo/node_modules", "demo/dist", "site/dist", "site/generated",
    ]);
    return { tracked: null, candidates: [...walk(repoRoot, (file) => ignore.has(file))] };
  }

  // Include new, unignored files in local source checks, but apply G1 only to the index.
  function gitFiles(...args) {
    return execFileSync("git", ["ls-files", "-z", ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    }).split("\0").filter(Boolean);
  }
  const tracked = gitFiles();
  return { tracked, candidates: [...tracked, ...gitFiles("--others", "--exclude-standard")] };
}

function sensitivePath(file, allowExample) {
  return DATABASE.test(file) || file.split("/").some((part) =>
    part === "auth.json" || (/^\.env(?:\.|$)/.test(part) && !(allowExample && part === ".env.example")),
  );
}

export function checkTrackedSecrets(trackedFiles) {
  return trackedFiles.map(toPosix).flatMap((file) => {
    if (sensitivePath(file, true) || DEMO_STATE.test(file)) {
      return [violation("G1", file, "Do not track credentials, databases or demo runtime state.")];
    }
    return VERIFICATION_MEDIA.test(file)
      ? [violation("G1", file, "Publish Verification Media with npm run verify:publish-media instead of tracking it.")]
      : [];
  });
}

export function checkEnvExamples(repoRoot, files) {
  const violations = [];
  for (const file of files.map(toPosix)) {
    if (!/(?:^|\/|\.)env\.example$/.test(file)) continue;
    const text = readText(join(repoRoot, file));
    if (text === null) continue;
    text.split(/\r?\n/).forEach((line, index) => {
      const match = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=(.*)$/.exec(line);
      if (!match || !SECRET_NAME.test(match[1])) return;
      const value = match[2].trim();
      if (!/^(?:''|"")?\s*(?:#.*)?$/.test(value)) {
        violations.push(violation("G2", file + ":" + (index + 1), "Leave credential values empty."));
      }
    });
  }
  return violations;
}

const TEST_DEPENDENCY =
  /^(?:vitest|vitest-axe|jest|mocha|ava|uvu|tap|playwright|cypress|jsdom|happy-dom)$|^(?:jasmine|karma|puppeteer)(?:-|$)|^@(?:playwright|vitest|jest)\/|testing-library/i;

export function checkDemoZeroTests(repoRoot) {
  const violations = [];
  const root = join(repoRoot, "demo");
  const topLevelIgnored = new Set(["node_modules", "dist", "data", ".verify", "attachments"]);
  if (existsSync(root)) {
    for (const file of walk(root, (rel) => topLevelIgnored.has(rel))) {
      if (TEST_FILE.test(file) || /(?:^|\/)(?:tests|__tests__|e2e)\//.test(file) ||
          /(?:^|\/)(?:vitest|jest|playwright)\.config\.[^/]+$/.test(file)) {
        violations.push(violation("G3", "demo/" + file, "Keep tests and test runner configs outside demo/."));
      }
    }
  }
  const pkg = readManifest(join(root, "package.json"));
  if (pkg) {
    const fields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
    const testScript = Object.keys(pkg.scripts ?? {}).some((name) => /^(?:pre|post)?test/.test(name));
    const testDep = fields.some((field) => Object.keys(pkg[field] ?? {}).some((name) => TEST_DEPENDENCY.test(name)));
    if (testScript || testDep) {
      violations.push(violation("G3", "demo/package.json", "Remove test scripts and testing dependencies."));
    }
  }
  return violations;
}

function unsafePublishEntry(entry) {
  if (typeof entry !== "string") return true;
  if (entry.startsWith("!")) return false;
  const parts = toPosix(entry).replace(/^(?:\.\/)+/, "").split("/");
  const [first] = parts;
  return !first || first === "demo" || first === "site" || first.startsWith(".") ||
    /[*?[{(]/.test(first) || parts.includes("..");
}

function sentinelLiteral(repoRoot) {
  const text = readText(join(repoRoot, SENTINEL_PATH)) ?? "";
  return /^\s*export\s+const\s+DEMO_SENTINEL\s*=\s*(["'])([\w-]{16,})\1\s*;?\s*$/m.exec(text)?.[2];
}

export function readDemoSentinel(repoRoot = defaultRepoRoot) {
  const value = sentinelLiteral(repoRoot);
  if (!SENTINEL_FORMAT.test(value)) throw new Error("Missing or malformed Demo Sentinel in " + SENTINEL_PATH);
  return value;
}

export function checkNpmExclusion(repoRoot) {
  const violations = [];
  const pkg = readManifest(join(repoRoot, "package.json"));
  if (!Array.isArray(pkg?.files) || pkg.files.some(unsafePublishEntry)) {
    violations.push(violation("G4", "package.json", "Use a scoped files allowlist excluding demo/, site/ and dotfiles."));
  }
  const demo = readManifest(join(repoRoot, "demo/package.json"));
  if (demo?.private !== true || "publishConfig" in demo || "bin" in demo) {
    violations.push(violation("G4", "demo/package.json", "Keep demo private without publishConfig or bin."));
  }

  // Static checks accept namespaced markers. The release scanner requires the exact Pelen format.
  const marker = sentinelLiteral(repoRoot);
  if (!marker || !/^[\w-]+-demo-sentinel-[0-9a-f]+$/.test(marker) ||
      (marker.startsWith("pelen-") && !SENTINEL_FORMAT.test(marker))) {
    violations.push(violation("G4", SENTINEL_PATH, "Export a valid Demo Sentinel literal."));
  }
  const sentinelImport = /\bimport\s*\{[^}]*\bDEMO_SENTINEL\b[^}]*\}\s*from\s*["'][^"']*\/sentinel(?:\.[jt]s)?["']/;
  for (const file of ["demo/server/app.ts", "demo/src/main.tsx"]) {
    const source = readText(join(repoRoot, file)) ?? "";
    if (!sentinelImport.test(source) || !/\bDEMO_SENTINEL\b/.test(source.replace(sentinelImport, ""))) {
      violations.push(violation("G4", file, "Import and use DEMO_SENTINEL in this entry point."));
    }
  }
  return violations;
}

function* clientSources(repoRoot, files) {
  for (const file of files.map(toPosix)) {
    if (!/^(?:demo|site)\//.test(file)) continue;
    if (DEMO_STATE.test(file) || sensitivePath(file, true)) continue;
    const text = readText(join(repoRoot, file));
    if (text !== null) yield { file, text };
  }
}

export function checkSourceSecrets(repoRoot, files) {
  const violations = [];
  for (const { file, text } of clientSources(repoRoot, files)) {
    const shape = keyShape(text);
    if (shape) violations.push(violation("G5", file, "Possible credential of type " + shape.name + "."));
  }
  return violations;
}

// G6 reads Vite configs as text. Checks run on the raw source so nothing can be erased before it is
// inspected. GAP lets a comment sit between two tokens without hiding the pair.
const GAP = String.raw`(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*(?:\n|$))*`;
const QUOTE = String.raw`["'\x60]`;
const configProp = (name) => new RegExp(
  String.raw`(?<![A-Za-z0-9_$"'])(?:(["'])${name}\1|${name})${GAP}:` +
  String.raw`|[{,]${GAP}${name}${GAP}[,}]|\[${GAP}${QUOTE}${name}${QUOTE}${GAP}\]` +
  String.raw`|\.${GAP}${name}${GAP}(?:\?\?|\|\||&&)?=(?!=)`,
);
const ENV_PREFIX_PROP = configProp("envPrefix");
const DEFINE_PROP = configProp("define");
const DEFINE_KEY = new RegExp(String.raw`(?<![A-Za-z0-9_$"'])(?:(["'])define\1|define)${GAP}:${GAP}`, "g");
const DEFINE_INDIRECT = new RegExp(
  String.raw`[{,]${GAP}define${GAP}[,}]|\[${GAP}${QUOTE}define${QUOTE}${GAP}\]` +
  String.raw`|\.${GAP}define${GAP}(?:\?\?|\|\||&&)?=(?!=)`,
);
const DQ_STRING = String.raw`"((?:\\.|[^"\\\r\n])*)"`;
const SQ_STRING = String.raw`'((?:\\.|[^'\\\r\n])*)'`;
const DEFINE_ENTRY_KEY = new RegExp(
  String.raw`(?:^|[,{])${GAP}(?:` +
    String.raw`(?:${DQ_STRING}|${SQ_STRING})${GAP}:` +
    String.raw`|get(?![\w$])${GAP}(?:${DQ_STRING}|${SQ_STRING}|([\w$.-]+))${GAP}\(` +
    String.raw`|([\w$.-]+)${GAP}(?::|(?=[,}]|$))` +
  String.raw`)`,
  "g",
);
const PROPERTY_READ =
  String.raw`${GAP}(?:\??\.${GAP}([A-Za-z_$][\w$]*)|(?:\?\.${GAP})?\[${GAP}${QUOTE}([^"'\x60\r\n$\\]+)${QUOTE}${GAP}\])`;
const PROCESS_ENV_READ = new RegExp(
  String.raw`(?<![\w$])process${GAP}(?:\??\.${GAP}env(?![\w$])|(?:\?\.${GAP})?\[${GAP}${QUOTE}env${QUOTE}${GAP}\])` +
  `(?:${PROPERTY_READ})?`,
  "g",
);
const ENV_ACCESS_AHEAD = String.raw`${GAP}(?:\??\.${GAP}[A-Za-z_$]|(?:\?\.${GAP})?\[)`;
const ENV_PROPERTY_READ = new RegExp(
  String.raw`(?<![\w$])env${GAP}(?:` +
    String.raw`(?:\?\.${GAP})?\[(?:${GAP}(["'\x60])([^"'\x60\r\n$\\]+)\1${GAP}\])?` +
    String.raw`|\??\.${GAP}([A-Za-z_$][\w$]*)` +
  String.raw`)`,
  "g",
);
const BARE_ENV_READ = new RegExp(
  String.raw`(?:` +
    String.raw`(?:(?<=\.\.\.)|(?<![.\w$-]))env` +
    String.raw`|(?<![\w$])(?:Bun|import${GAP}\.${GAP}meta)${GAP}\??\.${GAP}env` +
  String.raw`)(?![\w$-])(?!${ENV_ACCESS_AHEAD})`,
);
// A quoted "process.env" key names a replacement target. It does not read the environment.
const PROCESS_ENV_KEY = /(["'])(?:[\w$]+\.)*process\.env\1(?=\s*:)/g;

// String and template bodies are scanned too, so quotes around "${process.env.X}" hide nothing.
function hasUnsafeEnvRead(block) {
  const text = block.replace(PROCESS_ENV_KEY, "");
  for (const [, dotted, quoted] of text.matchAll(PROCESS_ENV_READ)) {
    const prop = dotted ?? quoted;
    if (!prop || SECRET_NAME.test(prop)) return true;
  }
  if (BARE_ENV_READ.test(text)) return true;
  for (const [, , quoted, dotted] of text.matchAll(ENV_PROPERTY_READ)) {
    const prop = dotted ?? quoted;
    if (!prop || SECRET_NAME.test(prop)) return true;
  }
  return false;
}

const blank = (text) => text.replace(/[^\r\n]/g, " ");
const LEX_COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y;
const LEX_STRING = /"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?/y;
const LEX_REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[\w$]*/y;
const LEX_NUMBER =
  /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*|\.(?!\d))?(?:[eE][+-]?\d[\d_]*)?|\.\d[\d_]*(?:[eE][+-]?\d[\d_]*)?)n?/y;
const LEX_WORD = /[\w$]+/y;
const LEX_OP = /\.\.\.|\+\+|--/y;
const REGEX_PREFIX_WORD = /^(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;
const CONTROL_PAREN_WORD = /^(?:if|while|for|with)$/;
const ENTRY_SKIP = /(?:\s|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))+/y;
const ENTRY_MODIFIER = /(?:(?:get|set|async)(?![\w$])|\*)/y;

function templateEnd(source, index) {
  for (index++; index < source.length; index++) {
    if (source[index] === "\\") index++;
    else if (source[index] === "\x60") return index + 1;
    else if (source.startsWith("${", index)) index = lexJs(source, index + 2, true).end - 1;
  }
  return source.length;
}

// Small JavaScript lexer. It tells regex literals such as /\/*$/, /[/*]/ and /^https?:\/\// from comments.
// A nested run lexes one template interpolation and stops after its closing brace.
function lexJs(source, start = 0, nested = false) {
  const tokens = [];
  let index = start;
  let depth = 0;
  let regexAllowed = true;
  let prevCode = "";
  let controlParen = false;
  let sawNewline = false;
  const parenRegex = [];
  const match = (pattern) => {
    pattern.lastIndex = index;
    return pattern.exec(source)?.[0];
  };
  while (index < source.length) {
    let kind = "code";
    let text;
    let num;
    let word;
    if ((text = match(LEX_COMMENT))) {
      kind = "comment";
    } else if ((text = match(LEX_STRING)) || (regexAllowed && (text = match(LEX_REGEX)))) {
      kind = "literal";
    } else if (source[index] === "\x60") {
      kind = "literal";
      text = source.slice(index, templateEnd(source, index));
    } else if ((num = match(LEX_NUMBER))) {
      text = num;
    } else if ((word = match(LEX_WORD))) {
      text = word;
    } else {
      text = match(LEX_OP) ?? source[index];
    }
    tokens.push({ kind, text });
    index += text.length;
    // A slash after a value divides. Anywhere else (including after `if (...)`) it opens a regex literal.
    if (kind === "comment") {
      if (/[\r\n]/.test(text)) sawNewline = true;
    } else if (kind === "literal") {
      regexAllowed = false;
      controlParen = false;
      prevCode = "literal";
      sawNewline = false;
    } else if (num) {
      regexAllowed = false;
      controlParen = false;
      prevCode = "number";
      sawNewline = false;
    } else if (word) {
      regexAllowed = prevCode !== "." && REGEX_PREFIX_WORD.test(word);
      controlParen =
        (prevCode !== "." && CONTROL_PAREN_WORD.test(word)) || (controlParen && word === "await");
      prevCode = word;
      sawNewline = false;
    } else if (/\S/.test(text)) {
      if (text === "(") parenRegex.push(controlParen);
      controlParen = false;
      if (text === ")") {
        regexAllowed = parenRegex.pop() ?? false;
      } else if (text === "]") {
        regexAllowed = false;
      } else if (text === "++" || text === "--" || text === "!") {
        // Postfix `++`/`--` and TypeScript non-null `!` stay in value position on the same line.
        regexAllowed = regexAllowed || sawNewline;
      } else {
        regexAllowed = true;
      }
      prevCode = text;
      sawNewline = false;
      if (text === "{") depth++;
      if (text === "}" && depth-- === 0 && nested) break;
    } else if (/[\r\n]/.test(text)) {
      sawNewline = true;
    }
  }
  return { tokens, end: index };
}

// Same-length views of a config: `code` keeps what G6 reads, `shape` keeps only the structure.
function lexedViews(source) {
  let code = "";
  let shape = "";
  for (const { kind, text } of lexJs(source).tokens) {
    code += kind === "comment" ? blank(text) : text;
    shape += kind === "code" ? text : blank(text);
  }
  return { code, shape };
}

// Non-regex structural shape: blanks comments, strings and template text (preserving `${...}`).
function scanRawShape(source, start = 0, nested = false) {
  let shape = "";
  let index = start;
  let depth = 0;
  const match = (pattern) => {
    pattern.lastIndex = index;
    return pattern.exec(source)?.[0];
  };
  while (index < source.length) {
    let text;
    if ((text = match(LEX_COMMENT)) || (text = match(LEX_STRING))) {
      shape += blank(text);
      index += text.length;
    } else if (source[index] === "\x60") {
      shape += " ";
      index++;
      while (index < source.length) {
        const ch = source[index];
        if (ch === "\\") {
          const esc = source.slice(index, index + 2);
          shape += blank(esc);
          index += esc.length;
        } else if (ch === "\x60") {
          shape += " ";
          index++;
          break;
        } else if (source.startsWith("${", index)) {
          shape += "${";
          const inner = scanRawShape(source, index + 2, true);
          shape += inner.shape;
          index = inner.end;
        } else {
          shape += ch === "\r" || ch === "\n" ? ch : " ";
          index++;
        }
      }
    } else {
      const ch = source[index++];
      shape += ch;
      if (ch === "{") depth++;
      else if (ch === "}" && depth-- === 0 && nested) break;
    }
  }
  return { shape, end: index };
}

const rawBlockShape = (source) => scanRawShape(source).shape;

// Computed keys and spreads at the top level of a define object cannot be checked statically.
function hasDynamicEntry(shape) {
  let depth = 0;
  let entryStart = true;
  for (let index = 0; index < shape.length;) {
    ENTRY_SKIP.lastIndex = index;
    const skipped = ENTRY_SKIP.exec(shape);
    if (skipped) {
      index += skipped[0].length;
      continue;
    }
    if (entryStart) {
      ENTRY_MODIFIER.lastIndex = index;
      const modifier = ENTRY_MODIFIER.exec(shape);
      if (modifier) {
        index += modifier[0].length;
        continue;
      }
      if (shape[index] === "[" || shape[index] === ".") return true;
      entryStart = false;
    }
    const char = shape[index++];
    if ("{[(".includes(char)) depth++;
    else if ("}])".includes(char)) {
      if (--depth < 0) return true;
    } else if (depth === 0 && char === ",") entryStart = true;
  }
  return depth !== 0;
}

// Walk balanced object literals so nested values cannot hide later define entries.
function unsafeDefineBlock(code, start, localShape) {
  let offset = 0;
  let depth = 0;
  do {
    if (localShape[offset] === "{") depth++;
    if (localShape[offset] === "}") depth--;
  } while (depth > 0 && ++offset < localShape.length);
  if (depth !== 0) return true;
  const block = code.slice(start + 1, start + offset);
  const keys = [...block.matchAll(DEFINE_ENTRY_KEY)];
  if (keys.some((entry) => entry.slice(1).some((key) => key && SECRET_NAME.test(key)))) return true;
  const entries = localShape.slice(1, offset);
  return hasDynamicEntry(entries) || hasUnsafeEnvRead(block);
}

function unsafeDefineIn({ code, shape }) {
  if (DEFINE_INDIRECT.test(code)) return true;
  for (const match of code.matchAll(DEFINE_KEY)) {
    const start = match.index + match[0].length;
    if ((shape ?? code)[start] !== "{") return true;
    // Inspect each block with both lexed and non-regex shapes so neither can hide an entry.
    const localCode = code.slice(start);
    const shapes = [
      shape ? shape.slice(start) : lexedViews(localCode).shape,
      rawBlockShape(localCode),
    ];
    if (shapes.some((localShape) => unsafeDefineBlock(code, start, localShape))) return true;
  }
  return false;
}

// The raw text catches whatever the lexer misreads. The lexed text sees through comments and literals.
const unsafeSiteDefine = (source) =>
  [{ code: source, shape: null }, lexedViews(source)].some(unsafeDefineIn);

export function checkClientExposure(repoRoot, files) {
  const violations = [];
  for (const { file, text } of clientSources(repoRoot, files)) {
    if (/VITE_[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)/.test(text)) {
      violations.push(violation("G6", file, "Do not expose secret variables through VITE_."));
    }
    if (!/^(?:demo|site)\/vite\.config\.[cm]?[jt]s$/.test(file)) continue;
    if (ENV_PREFIX_PROP.test(text)) {
      violations.push(violation("G6", file, "Do not override Vite envPrefix."));
    }
    if (file.startsWith("demo/") ? DEFINE_PROP.test(text) : unsafeSiteDefine(text)) {
      violations.push(violation("G6", file, "Unsafe Vite define configuration."));
    }
  }
  return violations;
}

export function checkBundle(bundleDir, { canaries = [], env = process.env } = {}) {
  const secrets = [
    "PELEN_CANARY_SECRET", "pelen-canary-", ...canaries.filter(Boolean),
    ...Object.entries(env)
      .filter(([name, value]) => SECRET_NAME.test(name) && typeof value === "string" && value.length >= 12)
      .map(([, value]) => value),
  ];
  const leaked = (text) => secrets.some((value) => text.includes(value));
  const safePath = (file) => leaked(file) ? "[redacted path]" : toPosix(file);
  // Only the docs site ships prose that names the SQLite modules. Every other bundle fails closed.
  const docsSite = /\/site\/dist$/.test(toPosix(resolve(bundleDir)));
  const violations = [];
  let found = false;
  if (lstatSync(bundleDir, { throwIfNoEntry: false })?.isDirectory()) {
    for (const relative of walk(bundleDir)) {
      found = true;
      const path = join(bundleDir, relative);
      const bytes = readFileSync(path);
      if (isBinary(bytes)) continue;
      const text = bytes.toString("utf8");
      const file = safePath(path);
      if (keyShape(text) || leaked(text)) {
        violations.push(violation("G7", file, "Possible credential or canary in browser output."));
      }
      if ((!docsSite || /\.(?:js|mjs|cjs)$/i.test(relative)) && /(?:node|bun):sqlite/.test(text)) {
        violations.push(violation("G7", file, "Server-only SQLite module in browser output."));
      }
    }
  }
  if (!found) violations.push(violation("G7", safePath(bundleDir), "Bundle directory is missing or empty."));
  return violations;
}

export function runBundleGuardrails(bundleDir, options) {
  const violations = checkBundle(bundleDir, options);
  return { ok: violations.length === 0, violations };
}

export function runStaticGuardrails(repoRoot = defaultRepoRoot) {
  const { tracked, candidates } = listRepoFiles(repoRoot);
  const violations = [
    ...checkTrackedSecrets(tracked ?? []),
    ...checkEnvExamples(repoRoot, candidates),
    ...checkDemoZeroTests(repoRoot),
    ...checkNpmExclusion(repoRoot),
    ...checkSourceSecrets(repoRoot, candidates),
    ...checkClientExposure(repoRoot, candidates),
  ];
  return { ok: violations.length === 0, violations, skipped: tracked === null ? ["G1"] : [] };
}

export function isForbiddenPackagePath(filePath) {
  const file = toPosix(filePath).replace(/^(?:\.\/)+/, "");
  return PACKAGE_FORBIDDEN_PREFIXES.some((prefix) => file.startsWith(prefix)) ||
    sensitivePath(file, false) || file.endsWith(".tgz") || TEST_FILE.test(file);
}

function tarString(bytes) {
  const end = bytes.indexOf(0);
  return bytes.toString("utf8", 0, end === -1 ? bytes.length : end);
}

// PAX record lengths count bytes (including the length and newline), not UTF-16 characters.
function paxPath(data) {
  let path;
  for (let offset = 0; offset < data.length;) {
    const space = data.indexOf(32, offset);
    const length = Number(data.toString("ascii", offset, space));
    const end = offset + length;
    if (space < 0 || !Number.isSafeInteger(length) || end <= space + 1 || end > data.length || data[end - 1] !== 10) {
      throw new Error("Invalid PAX record in package tarball.");
    }
    const field = data.toString("utf8", space + 1, end - 1);
    if (field.startsWith("path=")) path = field.slice(5);
    offset = end;
  }
  return path;
}

export function readTarballEntries(tgz) {
  const tar = gunzipSync(tgz);
  const entries = [];
  let longPath;
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) return entries;
    const octal = tarString(header.subarray(124, 136)).trim();
    if (!/^[0-7]+$/.test(octal)) throw new Error("Invalid package tar entry size.");
    const size = Number.parseInt(octal, 8);
    const start = offset + 512;
    offset = start + Math.ceil(size / 512) * 512;
    if (offset > tar.length) throw new Error("Truncated package tar entry.");
    const data = tar.subarray(start, start + size);
    const type = header.toString("ascii", 156, 157);
    if (type === "x") {
      longPath = paxPath(data) ?? longPath;
    } else if (type === "L") {
      longPath = tarString(data);
    } else {
      if (type === "0" || type === "\0") {
        const name = tarString(header.subarray(0, 100));
        const prefix = tarString(header.subarray(345, 500));
        const path = longPath ?? (prefix ? prefix + "/" + name : name);
        entries.push({ path: path.replace(/^(?:\.\/)?package\//, ""), data });
      }
      longPath = undefined;
    }
  }
  throw new Error("Package tarball is missing its end marker.");
}

export function scanPackedEntries(entries, { sentinel }) {
  const violations = [];
  for (const { path, data } of entries) {
    if (isBinary(data)) continue;
    const text = data.toString("utf8");
    const file = path.includes(sentinel) ? "[redacted path]" : path;
    if (text.includes(sentinel)) violations.push(violation("V2", file, "Demo Sentinel in package content."));
    const shape = keyShape(text);
    if (shape) violations.push(violation("V2", file, "Possible credential of type " + shape.name + "."));
  }
  return violations;
}

function main(args) {
  let bundle;
  const canaries = [];
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === "--require-bundle") continue;
    if (flag !== "--bundle" && flag !== "--canary") return 2;
    const value = args[++index];
    if (!value || value.startsWith("--")) return 2;
    if (flag === "--canary") canaries.push(value);
    else if (bundle) return 2;
    else bundle = value;
  }
  if (args.length && !bundle) return 2;

  const result = bundle ? runBundleGuardrails(bundle, { canaries }) : runStaticGuardrails();
  for (const rule of result.skipped ?? []) console.log(rule + " skipped outside a Git checkout.");
  for (const { rule, file, message } of result.violations) console.error(rule + " " + file + ": " + message);
  if (result.ok) console.log("Guardrails passed.");
  return result.ok ? 0 : 1;
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(scriptPath);
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  try {
    process.exitCode = main(process.argv.slice(2));
    if (process.exitCode === 2) {
      console.error("Usage: node scripts/guardrails.mjs [--require-bundle --bundle <dir> [--canary <value>]...]");
    }
  } catch {
    // Filesystem errors can include sensitive paths. Never forward raw exception text.
    console.error("Guardrails could not read the repository or bundle.");
    process.exitCode = 1;
  }
}
