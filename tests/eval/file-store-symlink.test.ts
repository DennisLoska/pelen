import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fileEvalStore } from "../../src/eval/fs/index.js";
import type { EvalDataset } from "../../src/eval/index.js";

const dataset = (id: string): EvalDataset => ({
  id,
  name: `Dataset ${id}`,
  revision: 1,
  createdAt: "2026-12-29T12:00:00.000Z",
  updatedAt: "2026-12-29T12:00:00.000Z",
});
const REFUSED = { name: "EvalEngineError", code: "internal", message: "Eval store record must be a regular file." };

describe.skipIf(process.platform === "win32")("fileEvalStore record files", () => {
  let base: string;
  let dir: string;
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "pelen-eval-symlink-"));
    dir = join(base, "store");
    await mkdir(join(dir, "datasets"), { recursive: true });
  });
  afterEach(async () => {
    vi.doUnmock("node:fs");
    vi.doUnmock("node:fs/promises");
    vi.resetModules();
    await rm(base, { recursive: true, force: true });
  });

  it("refuses a symlinked record without touching its target", async () => {
    const outside = join(base, "outside.json");
    const content = JSON.stringify(dataset("linked"));
    await writeFile(outside, content);
    await symlink(outside, join(dir, "datasets", "linked.json"));
    await symlink(outside, join(dir, "datasets", "linked.cases.json"));

    const store = fileEvalStore({ dir });
    await expect(store.getDataset("linked")).rejects.toMatchObject(REFUSED);
    await expect(store.listDatasets()).rejects.toMatchObject(REFUSED);
    await expect(store.upsertCases("linked", [{ input: { prompt: "p" } }])).rejects.toMatchObject(REFUSED);
    await expect(readFile(outside, "utf8")).resolves.toBe(content);
  });

  it("refuses a dangling symlink instead of reporting a missing record", async () => {
    await symlink(join(base, "nowhere.json"), join(dir, "datasets", "dangling.json"));
    await expect(fileEvalStore({ dir }).getDataset("dangling")).rejects.toMatchObject(REFUSED);
  });

  it("ignores hidden files such as editor locks when it lists and deletes", async () => {
    await mkdir(join(dir, "runs"));
    for (const folder of ["datasets", "runs"]) {
      await symlink("user@host.1234:5678", join(dir, folder, ".#ds.json"));
    }
    const store = fileEvalStore({ dir });
    await store.saveDataset(dataset("ds"));
    await expect(store.listDatasets()).resolves.toEqual([dataset("ds")]);
    await expect(store.listRuns()).resolves.toEqual([]);
    await expect(store.deleteDataset("ds")).resolves.toBeUndefined();
  });

  it("refuses a directory, and a FIFO without blocking on it", async () => {
    await mkdir(join(dir, "datasets", "folder.json"));
    execFileSync("mkfifo", [join(dir, "datasets", "pipe.json")]);
    const store = fileEvalStore({ dir });
    await expect(store.getDataset("folder")).rejects.toMatchObject(REFUSED);
    await expect(store.getDataset("pipe")).rejects.toMatchObject(REFUSED);
  });

  it("returns null for a missing record", async () => {
    await expect(fileEvalStore({ dir }).getDataset("missing")).resolves.toBeNull();
    await expect(fileEvalStore({ dir: join(base, "absent") }).getDataset("missing")).resolves.toBeNull();
  });

  it("keeps working when the store directory or a directory in it is a symlink", async () => {
    const rootLink = join(base, "root-link");
    await symlink(dir, rootLink);
    const runs = join(base, "runs-elsewhere");
    await mkdir(runs);
    await symlink(runs, join(dir, "runs"));

    const store = fileEvalStore({ dir: rootLink });
    await store.saveDataset(dataset("ds"));
    await expect(store.getDataset("ds")).resolves.toEqual(dataset("ds"));
    await writeFile(join(runs, "r.results.json"), "[]");
    await expect(store.listCaseResults("r")).resolves.toEqual([]);
  });

  it("still refuses symlinks on platforms without O_NOFOLLOW", async () => {
    vi.resetModules();
    vi.doMock("node:fs", async (importOriginal) => {
      const actual = await importOriginal<typeof import("node:fs")>();
      return { ...actual, constants: { ...actual.constants, O_NOFOLLOW: undefined } };
    });
    /** Runs once, right after the next `lstat`, to swap a record between check and open. */
    let afterLstat: (() => Promise<void>) | undefined;
    vi.doMock("node:fs/promises", async (importOriginal) => {
      const actual = await importOriginal<typeof import("node:fs/promises")>();
      const racingLstat = async (...args: Parameters<typeof actual.lstat>) => {
        const stats = await actual.lstat(...args);
        const swap = afterLstat;
        afterLstat = undefined;
        await swap?.();
        return stats;
      };
      return { ...actual, lstat: racingLstat };
    });
    const { fileEvalStore: storeWithoutFlag } = await import("../../src/eval/fs/file-store.js");
    await writeFile(join(base, "outside.json"), JSON.stringify(dataset("linked")));
    await symlink(join(base, "outside.json"), join(dir, "datasets", "linked.json"));
    await mkdir(join(dir, "datasets", "folder.json"));

    const store = storeWithoutFlag({ dir });
    await expect(store.getDataset("folder")).rejects.toMatchObject(REFUSED);
    await expect(store.getDataset("linked")).rejects.toMatchObject(REFUSED);
    await expect(store.getDataset("missing")).resolves.toBeNull();
    await store.saveDataset(dataset("ds"));
    await expect(store.getDataset("ds")).resolves.toEqual(dataset("ds"));

    // A save that lands between check and open is no reason to refuse the record.
    const record = join(dir, "datasets", "ds.json");
    const saved = { ...dataset("ds"), name: "Saved meanwhile" };
    afterLstat = async () => {
      await writeFile(`${record}.new`, JSON.stringify(saved));
      await rename(`${record}.new`, record);
    };
    await expect(store.getDataset("ds")).resolves.toEqual(saved);

    afterLstat = async () => {
      await unlink(record);
      await symlink(join(base, "outside.json"), record);
    };
    await expect(store.getDataset("ds")).rejects.toMatchObject(REFUSED);
  });
});
