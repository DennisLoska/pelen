import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scriptPath = resolve(repoRoot, "scripts/sync-version.mjs");
const scriptUrl = pathToFileURL(scriptPath).href;

interface SyncVersionModule {
  SEMVER_RE: RegExp;
  extractPelenVersion: (source: string) => string;
  replacePelenVersion: (source: string, version: string) => string;
  syncVersion: (options: {
    packageJsonPath: string;
    targetPath: string;
    demoLockPath?: string;
    check?: boolean;
  }) => {
    version: string;
    previousVersion: string;
    changed: boolean;
    inSync: boolean;
    demoLockPreviousVersion: string | null;
    demoLockChanged: boolean;
    demoLockInSync: boolean;
  };
}

async function loadSyncVersionModule(): Promise<SyncVersionModule> {
  return (await import(scriptUrl)) as SyncVersionModule;
}

function makeTempFixture(
  pkgVersion: string,
  codeVersion: string,
  demoLockVersion?: string,
  pkgName = "@pelen/kit",
): {
  dir: string;
  packageJsonPath: string;
  targetPath: string;
  demoLockPath: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "pelen-sync-version-"));
  const packageJsonPath = join(dir, "package.json");
  const targetPath = join(dir, "src/ai/providers/opencode-go.ts");
  const demoLockPath = join(dir, "demo/package-lock.json");

  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(
    packageJsonPath,
    JSON.stringify({ name: pkgName, version: pkgVersion }, null, 2) + "\n",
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

  if (demoLockVersion !== undefined) {
    mkdirSync(dirname(demoLockPath), { recursive: true });
    writeFileSync(
      demoLockPath,
      JSON.stringify(
        {
          name: "pelen-demo",
          lockfileVersion: 3,
          requires: true,
          packages: {
            "": {
              name: "pelen-demo",
              dependencies: { [pkgName]: "file:.." },
            },
            "..": {
              name: pkgName,
              version: demoLockVersion,
              license: "MIT",
            },
          },
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
  }

  return {
    dir,
    packageJsonPath,
    targetPath,
    demoLockPath,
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

  it("enforces strict SemVer 2.0.0 validation edge cases", async () => {
    const { SEMVER_RE, syncVersion } = await loadSyncVersionModule();

    expect(SEMVER_RE.test("0.1.0")).toBe(true);
    expect(SEMVER_RE.test("0.1.1+build.1")).toBe(true);
    expect(SEMVER_RE.test("1.2.3-beta.1+exp.sha.5114f85")).toBe(true);
    expect(SEMVER_RE.test("01.2.3")).toBe(false);
    expect(SEMVER_RE.test("1.02.3")).toBe(false);
    expect(SEMVER_RE.test("1.2.3-01")).toBe(false);
    expect(SEMVER_RE.test("v0.1.0")).toBe(false);

    const buildMetaFixture = makeTempFixture("0.1.1+build.1", "0.1.0");
    try {
      const result = syncVersion({
        packageJsonPath: buildMetaFixture.packageJsonPath,
        targetPath: buildMetaFixture.targetPath,
        check: false,
      });
      expect(result.inSync).toBe(true);
      expect(result.changed).toBe(true);
      expect(result.version).toBe("0.1.1+build.1");
    } finally {
      buildMetaFixture.cleanup();
    }

    const leadingZeroFixture = makeTempFixture("01.2.3", "0.1.0");
    try {
      expect(() =>
        syncVersion({
          packageJsonPath: leadingZeroFixture.packageJsonPath,
          targetPath: leadingZeroFixture.targetPath,
          check: true,
        }),
      ).toThrow(/SemVer/i);
    } finally {
      leadingZeroFixture.cleanup();
    }
  });

  it("checks matching and mismatched versions via exported syncVersion helper", async () => {
    const { syncVersion } = await loadSyncVersionModule();

    const matching = makeTempFixture("0.1.0", "0.1.0", "0.1.0");
    try {
      const result = syncVersion({
        packageJsonPath: matching.packageJsonPath,
        targetPath: matching.targetPath,
        demoLockPath: matching.demoLockPath,
        check: true,
      });
      expect(result).toEqual({
        version: "0.1.0",
        previousVersion: "0.1.0",
        changed: false,
        inSync: true,
        demoLockPreviousVersion: "0.1.0",
        demoLockChanged: false,
        demoLockInSync: true,
      });
    } finally {
      matching.cleanup();
    }

    const mismatched = makeTempFixture("0.1.0", "0.2.0", "0.2.0");
    try {
      const beforeCode = readFileSync(mismatched.targetPath, "utf8");
      const beforeLock = readFileSync(mismatched.demoLockPath, "utf8");
      const result = syncVersion({
        packageJsonPath: mismatched.packageJsonPath,
        targetPath: mismatched.targetPath,
        demoLockPath: mismatched.demoLockPath,
        check: true,
      });
      expect(result).toEqual({
        version: "0.1.0",
        previousVersion: "0.2.0",
        changed: false,
        inSync: false,
        demoLockPreviousVersion: "0.2.0",
        demoLockChanged: false,
        demoLockInSync: false,
      });
      expect(readFileSync(mismatched.targetPath, "utf8")).toBe(beforeCode);
      expect(readFileSync(mismatched.demoLockPath, "utf8")).toBe(beforeLock);
    } finally {
      mismatched.cleanup();
    }
  });

  it("checks and syncs demo/package-lock.json preserving 2-space indentation and trailing newline", async () => {
    const { syncVersion } = await loadSyncVersionModule();

    const demoDrifted = makeTempFixture("0.1.0", "0.1.0", "0.2.0");
    try {
      const checkResult = syncVersion({
        packageJsonPath: demoDrifted.packageJsonPath,
        targetPath: demoDrifted.targetPath,
        demoLockPath: demoDrifted.demoLockPath,
        check: true,
      });
      expect(checkResult.inSync).toBe(false);
      expect(checkResult.demoLockInSync).toBe(false);
      expect(checkResult.demoLockPreviousVersion).toBe("0.2.0");

      const writeResult = syncVersion({
        packageJsonPath: demoDrifted.packageJsonPath,
        targetPath: demoDrifted.targetPath,
        demoLockPath: demoDrifted.demoLockPath,
        check: false,
      });
      expect(writeResult).toEqual({
        version: "0.1.0",
        previousVersion: "0.1.0",
        changed: true,
        inSync: true,
        demoLockPreviousVersion: "0.2.0",
        demoLockChanged: true,
        demoLockInSync: true,
      });

      const updatedRaw = readFileSync(demoDrifted.demoLockPath, "utf8");
      expect(updatedRaw.endsWith("\n")).toBe(true);
      expect(updatedRaw).toContain('\n  "packages": {\n');
      const parsed = JSON.parse(updatedRaw) as { packages: Record<string, { version: string }> };
      expect(parsed.packages[".."]?.version).toBe("0.1.0");
      expect(updatedRaw).toBe(JSON.stringify(parsed, null, 2) + "\n");
    } finally {
      demoDrifted.cleanup();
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
        demoLockPreviousVersion: null,
        demoLockChanged: false,
        demoLockInSync: true,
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
        demoLockPreviousVersion: null,
        demoLockChanged: false,
        demoLockInSync: true,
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

  it("supports CLI --check, --write, default write, demo/package-lock.json sync, symlinked invocation, and repo root", () => {
    const mismatched = makeTempFixture("0.1.0", "0.2.0", "0.2.0");
    const symlinkDir = mkdtempSync(join(tmpdir(), "pelen-sync-symlink-"));
    try {
      const checkFail = spawnSync(
        process.execPath,
        [scriptPath, "--check", "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(checkFail.status).toBe(1);
      expect(checkFail.stderr).toContain("0.2.0");
      expect(checkFail.stderr).toContain("0.1.0");
      expect(checkFail.stderr).toContain("demo/package-lock.json");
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
      expect(
        (JSON.parse(readFileSync(mismatched.demoLockPath, "utf8")) as {
          packages: Record<string, { version: string }>;
        }).packages[".."]?.version,
      ).toBe("0.1.0");

      const checkPass = spawnSync(
        process.execPath,
        [scriptPath, "--check", "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(checkPass.status).toBe(0);

      // Symlinked CLI invocation must still run main() via realpathSync check
      const linkedScript = join(symlinkDir, "sync-version-link.mjs");
      symlinkSync(scriptPath, linkedScript);

      writeFileSync(
        mismatched.packageJsonPath,
        JSON.stringify({ name: "@pelen/kit", version: "0.3.0" }, null, 2) + "\n",
        "utf8",
      );
      const symlinkCheckFail = spawnSync(
        process.execPath,
        [linkedScript, "--check", "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(symlinkCheckFail.status).toBe(1);
      expect(symlinkCheckFail.stderr).toContain("0.3.0");

      const writeExplicit = spawnSync(
        process.execPath,
        [linkedScript, "--write", "--root", mismatched.dir],
        { encoding: "utf8" },
      );
      expect(writeExplicit.status).toBe(0);
      expect(readFileSync(mismatched.targetPath, "utf8")).toContain(
        'export const PELEN_VERSION = "0.3.0";',
      );
      expect(
        (JSON.parse(readFileSync(mismatched.demoLockPath, "utf8")) as {
          packages: Record<string, { version: string }>;
        }).packages[".."]?.version,
      ).toBe("0.3.0");
    } finally {
      mismatched.cleanup();
      rmSync(symlinkDir, { recursive: true, force: true });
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

  it("syncs scoped @pelen/kit package metadata in demo/package-lock.json", async () => {
    const { syncVersion } = await loadSyncVersionModule();
    const scoped = makeTempFixture("0.2.0", "0.1.0", "0.1.0", "@pelen/kit");
    try {
      const checkBefore = syncVersion({
        packageJsonPath: scoped.packageJsonPath,
        targetPath: scoped.targetPath,
        demoLockPath: scoped.demoLockPath,
        check: true,
      });
      expect(checkBefore.inSync).toBe(false);
      expect(checkBefore.demoLockInSync).toBe(false);

      const writeAfter = syncVersion({
        packageJsonPath: scoped.packageJsonPath,
        targetPath: scoped.targetPath,
        demoLockPath: scoped.demoLockPath,
        check: false,
      });
      expect(writeAfter.inSync).toBe(true);
      expect(writeAfter.changed).toBe(true);
      expect(writeAfter.demoLockChanged).toBe(true);

      const lock = JSON.parse(readFileSync(scoped.demoLockPath, "utf8")) as {
        packages: Record<string, { name?: string; version?: string; dependencies?: Record<string, string> }>;
      };
      expect(lock.packages[""]?.dependencies?.["@pelen/kit"]).toBe("file:..");
      expect(lock.packages[".."]?.name).toBe("@pelen/kit");
      expect(lock.packages[".."]?.version).toBe("0.2.0");
    } finally {
      scoped.cleanup();
    }

    const repoDemoLock = JSON.parse(
      readFileSync(resolve(repoRoot, "demo/package-lock.json"), "utf8"),
    ) as {
      packages: Record<string, { name?: string; version?: string; dependencies?: Record<string, string> }>;
    };
    expect(repoDemoLock.packages[""]?.dependencies?.["@pelen/kit"]).toBe("file:..");
    expect(repoDemoLock.packages[".."]?.name).toBe("@pelen/kit");
  });
});
