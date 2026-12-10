import { Buffer } from "node:buffer";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

const SKILL_NAMES = [
  "pelen",
  "pelen-themes",
  "pelen-ai",
  "pelen-chat",
  "pelen-ui",
  "pelen-eval",
  "pelen-testing",
];

const MAX_SKILL_BYTES = 12_000;
const RELATIVE_SRC_IMPORT_RE = /from ["'](\.\.\/)+src\//;
const HEADING_RE = /^# /m;
const FRONTMATTER_LINE_RE = /^([a-zA-Z0-9_-]+):[ ]+(.+)$/;
const ALLOWED_FRONTMATTER_KEYS = new Set(["name", "description"]);
const YAML_PLAIN_FORBIDDEN_START = new Set([
  "|",
  ">",
  "[",
  "]",
  "{",
  "}",
  "&",
  "*",
  "!",
  "%",
  "@",
  "`",
  ",",
  "?",
  "#",
]);
const HEX4_RE = /^[0-9a-fA-F]{4}$/;

function fail(message) {
  console.error(`build-skills: ${message}`);
  process.exit(1);
}

function isAllowedYamlChar(cp) {
  return (
    (cp >= 0x20 && cp <= 0x7e) ||
    (cp >= 0xa0 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

function hasDisallowedYamlChar(value) {
  for (let i = 0; i < value.length; ) {
    const cp = value.codePointAt(i);
    if (cp === undefined || !isAllowedYamlChar(cp)) {
      return true;
    }
    i += cp > 0xffff ? 2 : 1;
  }
  return false;
}

function parseDoubleQuotedScalar(raw, relPath, key) {
  let out = "";
  for (let i = 1; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "\\") {
      if (i + 1 >= raw.length) {
        throw new Error(`${relPath}: incomplete escape in frontmatter key ${JSON.stringify(key)}`);
      }
      const next = raw[i + 1];
      if (next === '"' || next === "\\" || next === "/" || next === " ") {
        out += next;
        i += 1;
      } else if (next === "u") {
        const hex = raw.slice(i + 2, i + 6);
        if (!HEX4_RE.test(hex)) {
          throw new Error(`${relPath}: invalid unicode escape in frontmatter key ${JSON.stringify(key)}`);
        }
        const code = Number.parseInt(hex, 16);
        if (code >= 0xd800 && code <= 0xdfff) {
          throw new Error(`${relPath}: invalid surrogate escape in frontmatter key ${JSON.stringify(key)}`);
        }
        out += String.fromCharCode(code);
        i += 5;
      } else {
        throw new Error(`${relPath}: unsupported escape "\\${next}" in frontmatter key ${JSON.stringify(key)}`);
      }
      continue;
    }
    if (ch === '"') {
      if (i !== raw.length - 1) {
        throw new Error(`${relPath}: unexpected trailing content after quoted scalar for key ${JSON.stringify(key)}`);
      }
      return out;
    }
    out += ch;
  }
  throw new Error(`${relPath}: unclosed double-quoted scalar for frontmatter key ${JSON.stringify(key)}`);
}

function parseSingleQuotedScalar(raw, relPath, key) {
  let out = "";
  for (let i = 1; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "'") {
      if (raw[i + 1] === "'") {
        out += "'";
        i += 1;
        continue;
      }
      if (i !== raw.length - 1) {
        throw new Error(`${relPath}: unexpected trailing content after quoted scalar for key ${JSON.stringify(key)}`);
      }
      return out;
    }
    out += ch;
  }
  throw new Error(`${relPath}: unclosed single-quoted scalar for frontmatter key ${JSON.stringify(key)}`);
}

function parseYamlScalar(rawValue, relPath, key) {
  const trimmed = rawValue.trimEnd();
  if (!trimmed) {
    throw new Error(`${relPath}: empty frontmatter value for key ${JSON.stringify(key)}`);
  }

  let parsed;
  if (trimmed[0] === '"') {
    parsed = parseDoubleQuotedScalar(trimmed, relPath, key);
  } else if (trimmed[0] === "'") {
    parsed = parseSingleQuotedScalar(trimmed, relPath, key);
  } else {
    if (
      YAML_PLAIN_FORBIDDEN_START.has(trimmed[0]) ||
      trimmed === "-" ||
      trimmed.startsWith("- ") ||
      trimmed === ":" ||
      trimmed.startsWith(": ")
    ) {
      throw new Error(`${relPath}: unsupported YAML scalar syntax for key ${JSON.stringify(key)}`);
    }
    if (trimmed.includes(": ") || trimmed.endsWith(":") || trimmed.includes(" #")) {
      throw new Error(`${relPath}: ambiguous unquoted YAML scalar for key ${JSON.stringify(key)}`);
    }
    parsed = trimmed;
  }

  if (!parsed || hasDisallowedYamlChar(parsed)) {
    throw new Error(`${relPath}: invalid frontmatter value for key ${JSON.stringify(key)}`);
  }
  return parsed;
}

export function parseAndValidateSkill(expectedName, relPath, content) {
  if (content.includes("\r")) {
    throw new Error(`${relPath}: must use LF line endings`);
  }
  const byteLength = Buffer.byteLength(content, "utf8");
  if (byteLength >= MAX_SKILL_BYTES) {
    throw new Error(`${relPath}: size ${byteLength} bytes exceeds limit of ${MAX_SKILL_BYTES} bytes`);
  }
  if (RELATIVE_SRC_IMPORT_RE.test(content)) {
    throw new Error(`${relPath}: contains forbidden relative src/ import`);
  }

  if (!content.startsWith("---\n")) {
    throw new Error(`${relPath}: must start with LF frontmatter delimiter "---\\n"`);
  }

  const closingIdx = content.indexOf("\n---\n", 4);
  if (closingIdx === -1) {
    throw new Error(`${relPath}: missing closing frontmatter delimiter "\\n---\\n"`);
  }

  const frontmatter = content.slice(4, closingIdx);
  const body = content.slice(closingIdx + 5);
  const fields = new Map();

  for (const line of frontmatter.split("\n")) {
    if (hasDisallowedYamlChar(line)) {
      throw new Error(`${relPath}: frontmatter contains forbidden non-printable character`);
    }
    const match = FRONTMATTER_LINE_RE.exec(line);
    if (!match) {
      throw new Error(`${relPath}: invalid frontmatter line ${JSON.stringify(line)}`);
    }
    const [, key, rawValue] = match;
    if (!ALLOWED_FRONTMATTER_KEYS.has(key)) {
      throw new Error(`${relPath}: unexpected frontmatter key ${JSON.stringify(key)}`);
    }
    if (fields.has(key)) {
      throw new Error(`${relPath}: duplicate frontmatter key ${JSON.stringify(key)}`);
    }
    fields.set(key, parseYamlScalar(rawValue, relPath, key));
  }

  const name = fields.get("name");
  const description = fields.get("description");
  if (name !== expectedName) {
    throw new Error(`${relPath}: frontmatter name ${JSON.stringify(name)} does not match ${JSON.stringify(expectedName)}`);
  }
  if (!description || !description.startsWith("Use when")) {
    throw new Error(`${relPath}: description must start with "Use when"`);
  }
  if (description.length < 20 || description.length > 1024) {
    throw new Error(`${relPath}: description length ${description.length} must be between 20 and 1024 characters`);
  }
  if (!HEADING_RE.test(body)) {
    throw new Error(`${relPath}: body must contain a level-1 markdown heading ("# ")`);
  }

  return {
    name,
    description,
    path: relPath,
    content,
  };
}

function renderDataModule(skills) {
  const entries = skills.map(
    (skill) =>
      `  {\n` +
      `    name: ${JSON.stringify(skill.name)},\n` +
      `    description: ${JSON.stringify(skill.description)},\n` +
      `    path: ${JSON.stringify(skill.path)},\n` +
      `    content: ${JSON.stringify(skill.content)},\n` +
      `  },`,
  );
  return (
    `// Generated by scripts/build-skills.mjs. Do not edit.\n` +
    `export const SKILL_SOURCES = [\n` +
    `${entries.join("\n")}\n` +
    `] as const;\n`
  );
}

function main() {
  const args = process.argv.slice(2);
  const isWrite = args.length === 1 && args[0] === "--write";
  const isCheck = args.length === 1 && args[0] === "--check";

  if (!isWrite && !isCheck) {
    fail("usage: node scripts/build-skills.mjs <--write|--check>");
  }

  const skills = SKILL_NAMES.map((name) => {
    const relPath = `skills/${name}/SKILL.md`;
    const absPath = resolve(repoRoot, relPath);
    let content;
    try {
      content = readFileSync(absPath, "utf8");
    } catch (err) {
      fail(`failed to read ${relPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      return parseAndValidateSkill(name, relPath, content);
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

  const outFile = resolve(repoRoot, "src/skills/data.ts");
  const rendered = renderDataModule(skills);

  if (isCheck) {
    let existing;
    try {
      existing = readFileSync(outFile, "utf8");
    } catch {
      fail("src/skills/data.ts is missing. Run `npm run skills:write` to generate it.");
    }
    if (existing !== rendered) {
      fail("src/skills/data.ts is out of date with skills/*/SKILL.md. Run `npm run skills:write`.");
    }
  } else {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, rendered, "utf8");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
