import { mkdirSync, writeFileSync } from "node:fs";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fileCooldownStore } from "../../src/ai/index.js";
import type { Cooldown } from "../../src/ai/types.js";

let cacheHome: string;
let previousXdgCacheHome: string | undefined;

function cooldown(key: string, until: number): Cooldown {
  return { key, provider: "opencode-go", until, reason: "rate_limited" };
}

async function seed(path: string, entries: readonly Cooldown[]): Promise<void> {
  const store = fileCooldownStore({ path });
  for (const entry of entries) await store.set(entry);
}

beforeEach(async () => {
  cacheHome = await mkdtemp(join(tmpdir(), "pelen-cd-"));
  previousXdgCacheHome = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cacheHome;
});

afterEach(async () => {
  if (previousXdgCacheHome === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = previousXdgCacheHome;
  await rm(cacheHome, { recursive: true, force: true });
});

describe("legacy kerf cooldown migration", () => {
  it("reads legacy kerf cooldowns read-only when the pelen file is missing", async () => {
    const legacyPath = join(cacheHome, "kerf", "cooldowns.json");
    const legacy = cooldown("legacy", Date.now() + 10 * 60_000);
    await seed(legacyPath, [legacy]);
    const originalBytes = await readFile(legacyPath);

    const listed = await fileCooldownStore().list();

    expect(listed).toEqual([legacy]);
    await expect(access(join(cacheHome, "pelen", "cooldowns.json"))).rejects.toThrow();
    expect(await readFile(legacyPath)).toEqual(originalBytes);
  });

  it("writes only to the pelen path", async () => {
    const legacyPath = join(cacheHome, "kerf", "cooldowns.json");
    const legacy = cooldown("legacy", Date.now() + 10 * 60_000);
    const added = cooldown("new", Date.now() + 20 * 60_000);
    await seed(legacyPath, [legacy]);
    const originalBytes = await readFile(legacyPath);

    const store = fileCooldownStore();
    await store.set(added);

    await access(join(cacheHome, "pelen", "cooldowns.json"));
    expect(await store.list()).toEqual(expect.arrayContaining([legacy, added]));
    expect(await readFile(legacyPath)).toEqual(originalBytes);
  });

  it("ignores legacy file once the pelen file exists", async () => {
    const pelen = cooldown("pelen", Date.now() + 10 * 60_000);
    const legacy = cooldown("legacy", Date.now() + 10 * 60_000);
    await seed(join(cacheHome, "pelen", "cooldowns.json"), [pelen]);
    await seed(join(cacheHome, "kerf", "cooldowns.json"), [legacy]);

    await expect(fileCooldownStore().list()).resolves.toEqual([pelen]);
  });

  it("explicit path never consults legacy", async () => {
    const legacy = cooldown("legacy", Date.now() + 10 * 60_000);
    await seed(join(cacheHome, "kerf", "cooldowns.json"), [legacy]);

    await expect(fileCooldownStore({ path: join(cacheHome, "custom.json") }).list()).resolves.toEqual([]);
  });

  it("expired legacy entries are ignored", async () => {
    const legacyDir = join(cacheHome, "kerf");
    const legacyPath = join(legacyDir, "cooldowns.json");
    mkdirSync(legacyDir, { recursive: true });
    writeFileSync(
      legacyPath,
      JSON.stringify({
        version: 1,
        cooldowns: [cooldown("expired", Date.now() - 60_000)],
      }),
      "utf8",
    );

    await expect(fileCooldownStore().list()).resolves.toEqual([]);

    const active = cooldown("active", Date.now() + 10 * 60_000);
    writeFileSync(
      legacyPath,
      JSON.stringify({
        version: 1,
        cooldowns: [cooldown("expired", Date.now() - 60_000), active],
      }),
      "utf8",
    );

    await expect(fileCooldownStore().list()).resolves.toEqual([active]);
  });

  it("propagates non-ENOENT errors from legacy path while ignoring corrupt JSON", async () => {
    const legacyDir = join(cacheHome, "kerf");
    const legacyPath = join(legacyDir, "cooldowns.json");
    mkdirSync(legacyDir, { recursive: true });
    writeFileSync(legacyPath, "{not valid json", "utf8");

    await expect(fileCooldownStore().list()).resolves.toEqual([]);

    await rm(legacyPath, { force: true });
    mkdirSync(legacyPath, { recursive: true });

    await expect(fileCooldownStore().list()).rejects.toMatchObject({ code: "EISDIR" });
  });
});
