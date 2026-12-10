import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CredentialSourceContext } from "../../../src/ai/env.js";
import { openCodeAuthFile } from "../../../src/ai/fs/index.js";

const fsSpies = vi.hoisted(() => ({ readFile: undefined as unknown as ReturnType<typeof vi.fn> }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  fsSpies.readFile = vi.fn(actual.readFile);
  return { ...actual, readFile: fsSpies.readFile };
});

function context(kind: CredentialSourceContext["kind"]): CredentialSourceContext {
  return { provider: kind, kind, env: undefined };
}

describe("openCodeAuthFile", () => {
  let directory: string;
  let authFile: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "pelen-opencode-auth-"));
    authFile = join(directory, "auth.json");
    await writeFile(authFile, JSON.stringify({ "opencode-go": { key: "go-key" } }), "utf8");
    fsSpies.readFile.mockClear();
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("supplies the key to opencode-go providers", async () => {
    const source = openCodeAuthFile({ path: authFile });

    await expect(source(context("opencode-go"))).resolves.toBe("go-key");
    expect(fsSpies.readFile).toHaveBeenCalledTimes(1);
  });

  it.each(["openai", "anthropic", "openai-compatible", "custom"] as const)(
    "returns undefined for %s providers without reading the file",
    async (kind) => {
      const source = openCodeAuthFile({ path: authFile });

      await expect(source(context(kind))).resolves.toBeUndefined();
      expect(fsSpies.readFile).not.toHaveBeenCalled();
    },
  );

  it("resolves to undefined instead of rejecting when env access is denied", async () => {
    const source = openCodeAuthFile();
    const originalEnv = process.env;
    const denied = new Proxy({} as NodeJS.ProcessEnv, {
      get() {
        throw new Error("PermissionDenied: env access");
      },
      has() {
        throw new Error("PermissionDenied: env access");
      },
    });

    let outcome: PromiseSettledResult<string | undefined>;
    try {
      process.env = denied;
      // Settle while env is denied; assert only after restoring it.
      [outcome] = await Promise.allSettled([Promise.resolve(source(context("opencode-go")))]);
    } finally {
      process.env = originalEnv;
    }
    expect(outcome).toEqual({ status: "fulfilled", value: undefined });
    expect(fsSpies.readFile).not.toHaveBeenCalled();
  });
});
