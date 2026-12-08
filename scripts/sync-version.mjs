import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = resolve(__dirname, "..");

export const SEMVER_RE =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

const PELEN_VERSION_RE = /^(export const PELEN_VERSION = )"([^"]+)";$/gm;

function fail(message) {
  console.error(`sync-version: ${message}`);
  process.exit(1);
}

export function extractPelenVersion(source) {
  const matches = [...source.matchAll(PELEN_VERSION_RE)];
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly one PELEN_VERSION declaration, found ${matches.length}.`,
    );
  }
  return matches[0][2];
}

export function replacePelenVersion(source, version) {
  if (typeof version !== "string" || !SEMVER_RE.test(version)) {
    throw new Error(`Invalid SemVer version: ${JSON.stringify(version)}`);
  }
  extractPelenVersion(source);
  return source.replace(PELEN_VERSION_RE, (_, prefix) => `${prefix}${JSON.stringify(version)};`);
}

export function syncVersion({ packageJsonPath, targetPath, check = false }) {
  const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const version = pkg?.version;
  if (typeof version !== "string" || !SEMVER_RE.test(version)) {
    throw new Error(
      `Invalid SemVer "version" in ${packageJsonPath}: ${JSON.stringify(version)}`,
    );
  }

  const source = readFileSync(targetPath, "utf8");
  const previousVersion = extractPelenVersion(source);

  if (previousVersion === version) {
    return {
      version,
      previousVersion,
      changed: false,
      inSync: true,
    };
  }

  if (check) {
    return {
      version,
      previousVersion,
      changed: false,
      inSync: false,
    };
  }

  const updated = replacePelenVersion(source, version);
  writeFileSync(targetPath, updated, "utf8");
  return {
    version,
    previousVersion,
    changed: true,
    inSync: true,
  };
}

function parseArgs(argv) {
  let mode = null;
  let root = defaultRepoRoot;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      if (mode === "write") {
        throw new Error("usage: node scripts/sync-version.mjs [--check | --write] [--root <dir>]");
      }
      mode = "check";
    } else if (arg === "--write") {
      if (mode === "check") {
        throw new Error("usage: node scripts/sync-version.mjs [--check | --write] [--root <dir>]");
      }
      mode = "write";
    } else if (arg === "--root") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("usage: node scripts/sync-version.mjs [--check | --write] [--root <dir>]");
      }
      root = resolve(value);
      i += 1;
    } else {
      throw new Error("usage: node scripts/sync-version.mjs [--check | --write] [--root <dir>]");
    }
  }

  return {
    check: mode === "check",
    root,
  };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }

  const packageJsonPath = resolve(options.root, "package.json");
  const targetPath = resolve(options.root, "src/ai/providers/opencode-go.ts");

  let result;
  try {
    result = syncVersion({
      packageJsonPath,
      targetPath,
      check: options.check,
    });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }

  if (options.check && !result.inSync) {
    fail(
      `PELEN_VERSION (${result.previousVersion}) in src/ai/providers/opencode-go.ts does not match package.json (${result.version}). Run \`node scripts/sync-version.mjs\`.`,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
