import { chmod, lstat, mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withFileLock } from "../../../src/ai/fs/cooldowns/lock.js";

/** Runs once, right after the next `lstat`, to simulate a file swapped between check and read. */
const race = vi.hoisted(() => ({ afterLstat: undefined as (() => Promise<void>) | undefined }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const racingLstat = async (...args: Parameters<typeof actual.lstat>) => {
    const stats = await actual.lstat(...args);
    const swap = race.afterLstat;
    race.afterLstat = undefined;
    await swap?.();
    return stats;
  };
  return { ...actual, lstat: racingLstat };
});

describe("withFileLock release", () => {
  let directory: string;
  let path: string;
  let lockPath: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "pelen-lock-release-"));
    path = join(directory, "state.json");
    lockPath = `${path}.lock`;
  });
  afterEach(async () => {
    race.afterLstat = undefined;
    await rm(directory, { recursive: true, force: true });
  });

  it("removes its own lock and returns the result", async () => {
    await expect(withFileLock(path, 100, async () => "done")).resolves.toBe("done");
    await expect(lstat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("stays silent when the lock is already gone", async () => {
    await expect(withFileLock(path, 100, async () => unlink(lockPath))).resolves.toBeUndefined();
  });

  it("keeps a lock file with the same token but another identity", async () => {
    await withFileLock(path, 100, async () => {
      const payload = await readFile(lockPath, "utf8");
      // Create the copy first, so it cannot reuse the inode of the original.
      await writeFile(`${lockPath}.copy`, payload);
      await rename(`${lockPath}.copy`, lockPath);
    });
    expect((await lstat(lockPath)).isFile()).toBe(true);
  });

  it("keeps the same file when it now holds another token", async () => {
    const foreign = JSON.stringify({ pid: process.pid, token: "foreign" });
    await withFileLock(path, 100, async () => writeFile(lockPath, foreign));
    await expect(readFile(lockPath, "utf8")).resolves.toBe(foreign);
  });

  it.skipIf(process.platform === "win32")("never follows or unlinks a symlink at the lock path", async () => {
    const moved = join(directory, "moved.lock");
    await withFileLock(path, 100, async () => {
      await rename(lockPath, moved);
      await symlink(moved, lockPath);
    });
    expect((await lstat(lockPath)).isSymbolicLink()).toBe(true);
    expect((await lstat(moved)).isFile()).toBe(true);
  });

  it.skipIf(process.platform === "win32")("does not follow a symlink swapped in after the file check", async () => {
    const moved = join(directory, "moved.lock");
    await withFileLock(path, 100, async () => {
      race.afterLstat = async () => {
        await rename(lockPath, moved);
        await symlink(moved, lockPath);
      };
    });
    expect((await lstat(lockPath)).isSymbolicLink()).toBe(true);
    expect((await lstat(moved)).isFile()).toBe(true);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("reports a lock that it cannot read", async () => {
    await expect(withFileLock(path, 100, async () => chmod(lockPath, 0o000))).rejects.toMatchObject({ code: "EACCES" });
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("ignores a foreign lock that it cannot read", async () => {
    const result = withFileLock(path, 100, async () => {
      await writeFile(`${lockPath}.foreign`, "{}", { mode: 0o000 });
      await rename(`${lockPath}.foreign`, lockPath);
      return "done";
    });
    await expect(result).resolves.toBe("done");
    expect((await lstat(lockPath)).isFile()).toBe(true);
  });
});
