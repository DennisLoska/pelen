import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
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

function syncDemoLockfile(demoLockPath, version, check) {
  if (!demoLockPath || !existsSync(demoLockPath)) {
    return {
      previousVersion: null,
      changed: false,
      inSync: true,
    };
  }

  const lock = JSON.parse(readFileSync(demoLockPath, "utf8"));
  const parentPkg = lock?.packages?.[".."];
  if (!parentPkg || typeof parentPkg !== "object" || typeof parentPkg.version !== "string") {
    throw new Error(`Expected packages[".."].version string in ${demoLockPath}.`);
  }

  const previousVersion = parentPkg.version;
  if (previousVersion === version) {
    return {
      previousVersion,
      changed: false,
      inSync: true,
    };
  }

  if (check) {
    return {
      previousVersion,
      changed: false,
      inSync: false,
    };
  }

  parentPkg.version = version;
  writeFileSync(demoLockPath, JSON.stringify(lock, null, 2) + "\n", "utf8");
  return {
    previousVersion,
    changed: true,
    inSync: true,
  };
}

export function syncVersion({ packageJsonPath, targetPath, demoLockPath, check = false }) {
  const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const version = pkg?.version;
  if (typeof version !== "string" || !SEMVER_RE.test(version)) {
    throw new Error(
      `Invalid SemVer "version" in ${packageJsonPath}: ${JSON.stringify(version)}`,
    );
  }

  const source = readFileSync(targetPath, "utf8");
  const previousVersion = extractPelenVersion(source);
  const codeInSync = previousVersion === version;
  let codeChanged = false;

  if (!codeInSync && !check) {
    const updated = replacePelenVersion(source, version);
    writeFileSync(targetPath, updated, "utf8");
    codeChanged = true;
  }

  const demoLock = syncDemoLockfile(demoLockPath, version, check);

  return {
    version,
    previousVersion,
    changed: codeChanged || demoLock.changed,
    inSync: (codeInSync || codeChanged) && demoLock.inSync,
    demoLockPreviousVersion: demoLock.previousVersion,
    demoLockChanged: demoLock.changed,
    demoLockInSync: demoLock.inSync,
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
  const demoLockPath = resolve(options.root, "demo/package-lock.json");

  let result;
  try {
    result = syncVersion({
      packageJsonPath,
      targetPath,
      demoLockPath,
      check: options.check,
    });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }

  if (options.check && !result.inSync) {
    const drifts = [];
    if (result.previousVersion !== result.version) {
      drifts.push(
        `PELEN_VERSION (${result.previousVersion}) in src/ai/providers/opencode-go.ts`,
      );
    }
    if (!result.demoLockInSync) {
      drifts.push(
        `packages[".."].version (${result.demoLockPreviousVersion}) in demo/package-lock.json`,
      );
    }
    fail(
      `${drifts.join(" and ")} does not match package.json (${result.version}). Run \`node scripts/sync-version.mjs\`.`,
    );
  }
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main();
}
