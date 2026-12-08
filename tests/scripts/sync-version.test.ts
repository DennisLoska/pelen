import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scriptPath = resolve(repoRoot, "scripts/sync-version.mjs");
const scriptUrl = pathToFileURL(scriptPath).href;

interface SyncVersionModule {
  extractPelenVersion: (source: string) => string;
  replacePelenVersion: (source: string, version: string) => string;
  syncVersion: (options: {
    packageJsonPath: string;
    targetPath: string;
    check?: boolean;
  }) => {
    version: string;
    previousVersion: string;
    changed: boolean;
    inSync: boolean;
  };
}

async function loadSyncVersionModule(): Promise<SyncVersionModule> {
  return (await import(scriptUrl)) as SyncVersionModule;
}

function makeTempFixture(pkgVersion: string, codeVersion: string): {
  dir: string;
  packageJsonPath: string;
  targetPath: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "pelen-sync-version-"));
  const packageJsonPath = join(dir, "package.json");
  const targetPath = join(dir, "src/ai/providers/opencode-go.ts");

  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(
    packageJsonPath,
    JSON.stringify({ name: "pelen", version: pkgVersion }, null, 2) + "\n",
    "utf8",
  );
  writeFileSync(
    targetPath,
    [
      "/** Pelen release identified to OpenCode Go; keep in sync with package.json. */",
      `export const PELEN_VERSION = "${codeVersion}";`,
      "export const PELEN_USER_AGENT = `Pelen/${PELEN_VERSION}`;",
      "",
    ].join("\n"),
    "utf8",
  );

  return {
    dir,
    packageJsonPath,
    targetPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

describe("scripts/sync-version.mjs", () => {
  it("extracts and replaces PELEN_VERSION cleanly without altering surrounding code", async () => {
    const { extractPelenVersion, replacePelenVersion } = await loadSyncVersionModule();
    const original = [
      'export const OTHER = "keep";',
      'export const PELEN_VERSION = "0.2.0";',
      "export const PELEN_USER_AGENT = `Pelen/${PELEN_VERSION}`;",
      "",
    ].join("\n");

    expect(extractPelenVersion(original)).toBe("0.2.0");

    const updated = replacePelenVersion(original, "0.1.0");
    expect(updated).toContain('export const PELEN_VERSION = "0.1.0";');
    expect(updated).toContain('export const OTHER = "keep";');
    expect(updated).toContain("export const PELEN_USER_AGENT = `Pelen/${PELEN_VERSION}`;");

    expect(() => extractPelenVersion('export const OTHER = "keep";\n')).toThrow(/PELEN_VERSION/);
    expect(() => replacePelenVersion('export const OTHER = "keep";\n', "0.1.0")).toThrow(
      /PELEN_VERSION/,
    );
  });

  it("checks matching and mismatched versions via exported syncVersion helper", async () => {
    const { syncVersion } = await loadSyncVersionModule();

    const matching = makeTempFixture("0.1.0", "0.1.0");
    try {
      const result = syncVersion({
        packageJsonPath: matching.packageJsonPath,
        targetPath: matching.targetPath,
        check: true,
      });
      expect(result).toEqual({
        version: "0.1.0",
        previousVersion: "0.1.0",
        changed: false,
        inSync: true,
      });
    } finally {
      matching.cleanup();
    }

    const mismatched = makeTempFixture("0.1.0", "0.2.0");
    try {
      const before = readFileSync(mismatched.targetPath, "utf8");
      const result = syncVersion({
        packageJsonPath: mismatched.packageJsonPath,
        targetPath: mismatched.targetPath,
        check: true,
      });
      expect(result).toEqual({
        version: "0.1.0",
        previousVersion: "0.2.0",
        changed: false,
        inSync: false,
      });
      expect(readFileSync(mismatched.targetPath, "utf8")).toBe(before);
    } finally {
      mismatched.cleanup();
    }
  });

  it("writes updated PELEN_VERSION and rejects invalid SemVer", async () => {
    const { syncVersion } = await loadSyncVersionModule();

    const fixture = makeTempFixture("0.1.0-rc.1", "0.2.0");
    try {
      const first = syncVersion({
        packageJsonPath: fixture.packageJsonPath,
        targetPath: fixture.targetPath,
        check: false,
      });
      expect(first).toEqual({
        version: "0.1.0-rc.1",
        previousVersion: "0.2.0",
        changed: true,
        inSync: true,
      });
      expect(readFileSync(fixture.targetPath, "utf8")).toContain(
        'export const PELEN_VERSION = "0.1.0-rc.1";',
      );

      const second = syncVersion({
        packageJsonPath: fixture.packageJsonPath,
        targetPath: fixture.targetPath,
        check: false,
      });
      expect(second).toEqual({
        version: "0.1.0-rc.1",
        previousVersion: "0.1.0-rc.1",
        changed: false,
        inSync: true,
      });
    } finally {
      fixture.cleanup();
    }

    const invalid = makeTempFixture("not-semver", "0.2.0");
    try {
      expect(() =>
        syncVersion({
          packageJsonPath: invalid.packageJsonPath,
          targetPath: invalid.targetPath,
          check: true,
        }),
      ).toThrow(/SemVer/i);
    } finally {
      invalid.cleanup();
    }
  });

  it("supports CLI --check, --write, and default write mode on temp copies and repo root", () => {
    const mismatched = makeTempFixture("0.1.0", "0.2.0");
    try {
      const checkFail = spawnSync(
        process.execPath,
        [scriptPath, "--check", "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(checkFail.status).toBe(1);
      expect(checkFail.stderr).toContain("0.2.0");
      expect(checkFail.stderr).toContain("0.1.0");
      expect(readFileSync(mismatched.targetPath, "utf8")).toContain(
        'export const PELEN_VERSION = "0.2.0";',
      );

      const writeDefault = spawnSync(
        process.execPath,
        [scriptPath, "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(writeDefault.status).toBe(0);
      expect(readFileSync(mismatched.targetPath, "utf8")).toContain(
        'export const PELEN_VERSION = "0.1.0";',
      );

      const checkPass = spawnSync(
        process.execPath,
        [scriptPath, "--check", "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(checkPass.status).toBe(0);

      writeFileSync(
        mismatched.packageJsonPath,
        JSON.stringify({ name: "pelen", version: "0.3.0" }, null, 2) + "\n",
        "utf8",
      );
      const writeExplicit = spawnSync(
        process.execPath,
        [scriptPath, "--write", "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(writeExplicit.status).toBe(0);
      expect(readFileSync(mismatched.targetPath, "utf8")).toContain(
        'export const PELEN_VERSION = "0.3.0";',
      );
    } finally {
      mismatched.cleanup();
    }

    const badArg = spawnSync(process.execPath, [scriptPath, "--unknown"], {
      encoding: "utf8",
    });
    expect(badArg.status).toBe(1);
    expect(badArg.stderr).toContain("usage:");

    const repoCheck = spawnSync(process.execPath, [scriptPath, "--check"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(repoCheck.status).toBe(0);
  });
});
