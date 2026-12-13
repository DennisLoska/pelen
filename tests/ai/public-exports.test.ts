import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import * as root from "../../src/index.js";
import * as ai from "../../src/ai/index.js";
import * as aiFs from "../../src/ai/fs/index.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
};

const legacyBrand = String.fromCharCode(107, 101, 114, 102);
const legacyBrandPattern = new RegExp(legacyBrand, "i");

const STRICT_SEMVER_RE =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

describe("pelen/ai public exports", () => {
  it("exposes canonical pelen symbols with no legacy v0.1 aliases", () => {
    expect(typeof ai.pelen).toBe("function");
    expect(typeof ai.createRouter).toBe("function");
    expect(ai.PELEN_VERSION).toBe(pkg.version);
    expect(pkg.version).toMatch(STRICT_SEMVER_RE);
    expect("0.1.1+build.1").toMatch(STRICT_SEMVER_RE);
    expect("01.2.3").not.toMatch(STRICT_SEMVER_RE);
    expect(pkg.name).toBe("@pelen/kit");
    expect(ai.PELEN_USER_AGENT).toBe(`Pelen/${pkg.version}`);

    const route = { provider: "openai", model: "gpt-6-luna" };
    expect(new ai.ModelNotAllowedError(route)).toBeInstanceOf(ai.PelenError);
    expect(new ai.RoutesExhaustedError([])).toBeInstanceOf(ai.PelenError);

    for (const key of Object.keys(ai)) {
      expect(key).not.toMatch(legacyBrandPattern);
    }
  });

  it("root entry re-exports the full pelen/ai surface", () => {
    expect(Object.keys(root).sort()).toEqual(Object.keys(ai).sort());
    expect(root.pelen).toBe(ai.pelen);
  });

  it("fileCooldownStore ignores legacy v0.1 cache fallback files and only reads/writes pelen/cooldowns.json", async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), "pelen-cache-test-"));
    const prevXdg = process.env.XDG_CACHE_HOME;
    try {
      process.env.XDG_CACHE_HOME = cacheRoot;
      const legacyDir = join(cacheRoot, legacyBrand);
      await mkdir(legacyDir, { recursive: true });
      await writeFile(
        join(legacyDir, "cooldowns.json"),
        JSON.stringify({
          version: 1,
          cooldowns: [
            {
              key: "openai:gpt-5",
              provider: "openai",
              until: Date.now() + 60_000,
              reason: "rate_limited",
            },
          ],
        }),
        "utf8",
      );

      const store = aiFs.fileCooldownStore();
      expect(await store.list()).toEqual([]);
      expect(await store.get("openai:gpt-5")).toBeUndefined();

      const freshEntry = {
        key: "anthropic:claude-haiku-5-5",
        provider: "anthropic",
        until: Date.now() + 60_000,
        reason: "rate_limited" as const,
      };
      await store.set(freshEntry);

      const pelenFileRaw = await readFile(join(cacheRoot, "pelen", "cooldowns.json"), "utf8");
      const pelenSnapshot = JSON.parse(pelenFileRaw) as {
        version: number;
        cooldowns: Array<{ key: string }>;
      };
      expect(pelenSnapshot.cooldowns.map((item) => item.key)).toEqual([
        "anthropic:claude-haiku-5-5",
      ]);
    } finally {
      if (prevXdg === undefined) {
        delete process.env.XDG_CACHE_HOME;
      } else {
        process.env.XDG_CACHE_HOME = prevXdg;
      }
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });
});
