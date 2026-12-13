import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readDotenvFiles, runtimePreloadsDotenv, syncDotenv } from "../../templates/app/server/dev-env.js";

type Env = Record<string, string | undefined>;

/** Simulates Vite's `loadEnv(mode, root, "")`: `.env` values, overridden by anything already in `env`. */
const viteLoadEnv = (env: Env, dotenv: Record<string, string>) => (): Record<string, string> => {
  const merged: Record<string, string> = { ...dotenv };
  for (const [key, value] of Object.entries(env)) if (value !== undefined) merged[key] = value;
  return merged;
};

describe("Starter App runtimePreloadsDotenv", () => {
  it("detects Bun and Node's explicit dotenv options only", () => {
    expect(runtimePreloadsDotenv({ Bun: {} }, [])).toBe(true);
    expect(runtimePreloadsDotenv({}, ["--env-file", ".env"])).toBe(true);
    expect(runtimePreloadsDotenv({}, ["--env-file=.env"])).toBe(true);
    expect(runtimePreloadsDotenv({}, ["--env-file-if-exists", ".env"])).toBe(true);
    expect(runtimePreloadsDotenv({}, ["--env-file-if-exists=.env"])).toBe(true);
    expect(runtimePreloadsDotenv({}, [])).toBe(false);
    expect(runtimePreloadsDotenv({ Bun: undefined }, ["--env-file-other"])).toBe(false);
  });
});

describe("Starter App syncDotenv (vite.config.ts .env loading)", () => {
  it("injects non-empty .env values and never empty strings", () => {
    const env: Env = { PATH: "/bin" };
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "o-1" }), { holder: {} });
    expect(env).toEqual({ PATH: "/bin", OPENAI_API_KEY: "o-1" });
    expect("ANTHROPIC_API_KEY" in env).toBe(false);
  });

  it("picks up a key added to .env on restart (empty copied .env.example first)", () => {
    const env: Env = {};
    const holder = {};
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "" }), { holder });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "a-1" }), { holder });
    expect(env.ANTHROPIC_API_KEY).toBe("a-1");
  });

  it("rotates and removes injected keys on restart", () => {
    const env: Env = {};
    const holder = {};
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "a-old", OPENAI_API_KEY: "o-1" }), { holder });
    syncDotenv(env, () => viteLoadEnv(env, { ANTHROPIC_API_KEY: "a-new" })(), { holder });
    expect(env.ANTHROPIC_API_KEY).toBe("a-new");
    expect("OPENAI_API_KEY" in env).toBe(false);
    syncDotenv(env, () => viteLoadEnv(env, { ANTHROPIC_API_KEY: "" })(), { holder });
    expect("ANTHROPIC_API_KEY" in env).toBe(false);
  });

  it("clears previously injected keys before loading, so the loader never sees stale values", () => {
    const env: Env = {};
    const holder = {};
    syncDotenv(env, () => ({ OPENAI_API_KEY: "o-1" }), { holder });
    let seen: Env | undefined;
    syncDotenv(env, () => ((seen = { ...env }), {}), { holder });
    expect(seen).toEqual({});
  });

  it("keeps shell environment precedence across restarts, including empty shell values", () => {
    const env: Env = { ANTHROPIC_API_KEY: "shell", OPENAI_API_KEY: "" };
    const holder = {};
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "file", OPENAI_API_KEY: "file" }), { holder });
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "file2", OPENAI_API_KEY: "file2" }), { holder });
    expect(env).toEqual({ ANTHROPIC_API_KEY: "shell", OPENAI_API_KEY: "" });
  });

  it("stores its state on globalThis by default (survives config re-import)", () => {
    const env: Env = {};
    const state = Symbol.for("pelen.starter-app.dotenv");
    const g = globalThis as Record<symbol, unknown>;
    const previous = g[state];
    delete g[state];
    try {
      syncDotenv(env, () => ({ OPENAI_API_KEY: "o-1" }));
      syncDotenv(env, () => ({}));
      expect("OPENAI_API_KEY" in env).toBe(false);
    } finally {
      if (previous === undefined) delete g[state];
      else g[state] = previous;
    }
  });
  it("treats .env values a runtime preloaded into env (Bun) as .env, so add/rotate/remove apply on restart", () => {
    // Bun loads .env into process.env before vite.config.ts runs, and never reloads it on a Vite restart.
    const env: Env = { PATH: "/bin", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "o-1" };
    const holder = {};
    const restart = (dotenv: Record<string, string>) =>
      syncDotenv(env, viteLoadEnv(env, dotenv), { holder, preloaded: true, files: () => [dotenv] });
    restart({ ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "o-1" });
    expect(env).toEqual({ PATH: "/bin", OPENAI_API_KEY: "o-1" });
    restart({ ANTHROPIC_API_KEY: "a-1", OPENAI_API_KEY: "o-1" });
    expect(env.ANTHROPIC_API_KEY).toBe("a-1");
    restart({ ANTHROPIC_API_KEY: "a-2" });
    expect(env).toEqual({ PATH: "/bin", ANTHROPIC_API_KEY: "a-2" });
    restart({ ANTHROPIC_API_KEY: "" });
    expect(env).toEqual({ PATH: "/bin" });
  });

  it("only treats a preloaded key as .env when its value matches the effective .env value", () => {
    const env: Env = { ANTHROPIC_API_KEY: "shell", OPENAI_API_KEY: "o-local" };
    const holder = {};
    const files = (): Record<string, string>[] => [
      { ANTHROPIC_API_KEY: "file", OPENAI_API_KEY: "o-base" },
      { OPENAI_API_KEY: "o-local" },
    ];
    const options = { holder, files, preloaded: true };
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "file", OPENAI_API_KEY: "o-local" }), options);
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "file2", OPENAI_API_KEY: "o-2" }), options);
    expect(env).toEqual({ ANTHROPIC_API_KEY: "shell", OPENAI_API_KEY: "o-2" });
  });

  it.each([false, true])("preserves a shell value matching only a shadowed .env file (preloaded=%s)", (preloaded) => {
    const env: Env = { OPENAI_API_KEY: "base" };
    const holder = {};
    const restart = (local: string) => {
      const dotenv = { OPENAI_API_KEY: local };
      syncDotenv(env, viteLoadEnv(env, dotenv), {
        holder, preloaded, files: () => [{ OPENAI_API_KEY: "base" }, dotenv],
      });
    };
    restart("local");
    expect(env.OPENAI_API_KEY).toBe("base");
    restart("edited");
    expect(env.OPENAI_API_KEY).toBe("base");
  });

  it("preserves a matching shell value across edits without reading raw files on plain Node", () => {
    const env: Env = { OPENAI_API_KEY: "base" };
    let reads = 0;
    const files = () => ((reads += 1), [{ OPENAI_API_KEY: "base" }]);
    const options = { holder: {}, preloaded: false, files };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "base" }), options);
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env.OPENAI_API_KEY).toBe("base");
    expect(reads).toBe(0);
  });

  it("reads the .env files only on the first config load when preloaded", () => {
    let reads = 0;
    const holder = {};
    const files = () => ((reads += 1), []);
    syncDotenv({}, () => ({}), { holder, files, preloaded: true });
    syncDotenv({}, () => ({}), { holder, files, preloaded: true });
    expect(reads).toBe(1);
  });

  it("never overwrites or removes keys set at runtime after the first load (plugins, server code)", () => {
    const env: Env = {};
    const holder = {};
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "o-1" }), { holder });
    env.RUNTIME_FLAG = "plugin";
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "o-1", RUNTIME_FLAG: "file" }), { holder });
    syncDotenv(env, viteLoadEnv(env, {}), { holder });
    expect(env).toEqual({ RUNTIME_FLAG: "plugin" });
  });
});

describe("Starter App readDotenvFiles", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir?.startsWith(tmpdir())) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("parses .env, .env.local, .env.[mode] and .env.[mode].local, skipping missing files", async () => {
    dir = await mkdtemp(join(tmpdir(), "pelen-dotenv-"));
    await writeFile(join(dir, ".env"), "# comment\nANTHROPIC_API_KEY=\nOPENAI_API_KEY=\"o 1\"\n");
    await writeFile(join(dir, ".env.development.local"), "OPENAI_API_KEY=o-dev\n");
    expect(readDotenvFiles("development", dir)).toEqual([
      { ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "o 1" },
      { OPENAI_API_KEY: "o-dev" },
    ]);
    expect(readDotenvFiles("production", dir)).toEqual([{ ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "o 1" }]);
  });
});
