import { lstat, mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { withFileLock } from "../../../src/ai/fs/cooldowns/lock.js";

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
});
