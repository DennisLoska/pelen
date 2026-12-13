import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPreloadedDotenv, syncDotenv } from "../../templates/app/server/dev-env.js";

type Env = Record<string, string | undefined>;

/** Simulates Vite's `loadEnv(mode, root, "")`: `.env` values, overridden by anything already in `env`. */
const viteLoadEnv = (env: Env, dotenv: Record<string, string>) => (): Record<string, string> => {
  const merged: Record<string, string> = { ...dotenv };
  for (const [key, value] of Object.entries(env)) if (value !== undefined) merged[key] = value;
  return merged;
};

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

  it("preserves a runtime override of an injected key across reloads and removal from .env", () => {
    const env: Env = {};
    const holder = {};
    const dotenv = { OPENAI_API_KEY: "dotenv-value" };
    syncDotenv(env, viteLoadEnv(env, dotenv), { holder });
    expect(env.OPENAI_API_KEY).toBe("dotenv-value");
    env.OPENAI_API_KEY = "runtime-value";
    syncDotenv(env, viteLoadEnv(env, dotenv), { holder });
    expect(env.OPENAI_API_KEY).toBe("runtime-value");
    syncDotenv(env, viteLoadEnv(env, {}), { holder });
    expect(env.OPENAI_API_KEY).toBe("runtime-value");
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

  it("reads preload provenance only on the first config load", () => {
    let reads = 0;
    const options = { holder: {}, preloaded: () => ((reads += 1), {}) };
    syncDotenv({}, () => ({}), options);
    syncDotenv({}, () => ({}), options);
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

describe("Starter App readPreloadedDotenv", () => {
  let dir: string;
  const node = (execArgv: string[]) => readPreloadedDotenv("development", dir, { globals: {}, execArgv, env: {} });
  const bun = (env: Env = {}, execArgv: string[] = [], mode = env.NODE_ENV || "development") =>
    readPreloadedDotenv(mode, dir, { globals: { Bun: {} }, execArgv, env });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pelen-dotenv-"));
    await writeFile(join(dir, ".env"), "OPENAI_API_KEY=base\n");
    await writeFile(join(dir, ".env.local"), "OPENAI_API_KEY=local\n");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it.each(["base", "local"])("preserves a matching shell value (%s) across edits on plain Node", (value) => {
    expect(node([])).toEqual({});
    expect(node(["--env-file-other=.env"])).toEqual({});
    const env: Env = { OPENAI_API_KEY: value };
    const options = { holder: {}, preloaded: () => node([]) };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env.OPENAI_API_KEY).toBe(value);
  });

  it("replaces Node's --env-file=.env preload with Vite's .env.local value and follows edits", () => {
    const preloaded = () => node(["--env-file=.env"]);
    expect(preloaded()).toEqual({ OPENAI_API_KEY: "base" });
    const env: Env = { OPENAI_API_KEY: "base" };
    const options = { holder: {}, preloaded };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    expect(env.OPENAI_API_KEY).toBe("local");
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env.OPENAI_API_KEY).toBe("edited");
  });

  it("preserves a distinct shell value when Node preloads .env", () => {
    const env: Env = { OPENAI_API_KEY: "shell" };
    const options = { holder: {}, preloaded: () => node(["--env-file=.env"]) };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env.OPENAI_API_KEY).toBe("shell");
  });

  it("preserves a Node custom file's own keys on startup and restart", async () => {
    await writeFile(join(dir, "custom.env"), "CUSTOM_ONLY=1\n");
    const env: Env = { CUSTOM_ONLY: "1" };
    const options = { holder: {}, preloaded: () => node(["--env-file=custom.env"]) };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    expect(env.CUSTOM_ONLY).toBe("1");
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env.CUSTOM_ONLY).toBe("1");
  });

  it("preserves a later Node custom file's override of .env across edits", async () => {
    await writeFile(join(dir, "custom.env"), "OPENAI_API_KEY=custom\n");
    const env: Env = { OPENAI_API_KEY: "custom" };
    const options = { holder: {}, preloaded: () => node(["--env-file=.env", "--env-file=custom.env"]) };
    expect(options.preloaded()).toEqual({});
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    expect(env.OPENAI_API_KEY).toBe("custom");
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env.OPENAI_API_KEY).toBe("custom");
  });

  it("reloads keys overridden by a later .env and preserves Node custom-only keys", async () => {
    await writeFile(join(dir, "custom.env"), "CUSTOM_ONLY=1\nOPENAI_API_KEY=custom\n");
    const env: Env = { CUSTOM_ONLY: "1", OPENAI_API_KEY: "base" };
    const options = { holder: {}, preloaded: () => node(["--env-file=custom.env", "--env-file=./.env"]) };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    expect(env).toEqual({ CUSTOM_ONLY: "1", OPENAI_API_KEY: "local" });
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env).toEqual({ CUSTOM_ONLY: "1", OPENAI_API_KEY: "edited" });
  });

  it("merges explicit Node files in flag order, skipping missing optional files", async () => {
    const extra = join(dir, "extra vars");
    await writeFile(extra, '# comment\nANTHROPIC_API_KEY=\nOPENAI_API_KEY="o 1"\n');
    await symlink(extra, join(dir, ".env.development.local"));
    expect(node(["--env-file=.env", "--env-file=.env.local"])).toEqual({ OPENAI_API_KEY: "local" });
    expect(node(["--env-file", ".env.local", "--env-file-if-exists=missing", "--env-file", ".env"]))
      .toEqual({ OPENAI_API_KEY: "base" });
    expect(node(["--env-file=.env", "--env-file-if-exists", extra]))
      .toEqual({ OPENAI_API_KEY: "o 1", ANTHROPIC_API_KEY: "" });
    expect(node(["--env-file-if-exists", "missing", "--env-file-if-exists=.env.local"]))
      .toEqual({ OPENAI_API_KEY: "local" });
  });

  it("uses Bun's development precedence, followed by any explicit files", async () => {
    await writeFile(join(dir, ".env"), "A=base\nB=base\nC=base\nD=base\n");
    await writeFile(join(dir, ".env.development"), "B=dev\nC=dev\nD=dev\n");
    await writeFile(join(dir, ".env.local"), "C=local\nD=local\n");
    await writeFile(join(dir, ".env.development.local"), "D=dev-local\n");
    expect(bun()).toEqual({ A: "base", B: "dev", C: "local", D: "dev-local" });
    expect(bun({}, ["--env-file=.env"])).toEqual({ A: "base", B: "base", C: "base", D: "base" });
  });

  it("preserves Bun's development-only keys when Vite runs in staging mode", async () => {
    await writeFile(join(dir, ".env.development"), "DEV_ONLY=1\n");
    const env: Env = { NODE_ENV: "development", DEV_ONLY: "1", OPENAI_API_KEY: "local" };
    const options = { holder: {}, preloaded: () => bun(env, [], "staging") };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    expect(env.DEV_ONLY).toBe("1");
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env).toEqual({ NODE_ENV: "development", DEV_ONLY: "1", OPENAI_API_KEY: "edited" });
  });

  it("skips .env.local but includes .env.test and .env.test.local under Bun in test mode", async () => {
    await writeFile(join(dir, ".env.test"), "A=test\nB=test\n");
    await writeFile(join(dir, ".env.test.local"), "B=test-local\n");
    expect(bun({ NODE_ENV: "test" })).toEqual({ OPENAI_API_KEY: "base", A: "test", B: "test-local" });
  });

  it("preserves shell values matching only a shadowed Bun file", () => {
    const env: Env = { OPENAI_API_KEY: "base" };
    const options = { holder: {}, preloaded: () => bun() };
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "local" }), options);
    expect(env.OPENAI_API_KEY).toBe("base");
    syncDotenv(env, viteLoadEnv(env, { OPENAI_API_KEY: "edited" }), options);
    expect(env.OPENAI_API_KEY).toBe("base");
  });

  it("adds, rotates and removes Bun-preloaded values while preserving shell keys", async () => {
    await writeFile(join(dir, ".env"), "ANTHROPIC_API_KEY=\nOPENAI_API_KEY=base\nPATH=file\n");
    const env: Env = { PATH: "/bin", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "local" };
    const options = { holder: {}, preloaded: () => bun() };
    const restart = (dotenv: Record<string, string>) => syncDotenv(env, viteLoadEnv(env, dotenv), options);
    restart({ ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "local", PATH: "file" });
    expect(env).toEqual({ PATH: "/bin", OPENAI_API_KEY: "local" });
    restart({ ANTHROPIC_API_KEY: "a-1", OPENAI_API_KEY: "o-2" });
    expect(env).toEqual({ PATH: "/bin", ANTHROPIC_API_KEY: "a-1", OPENAI_API_KEY: "o-2" });
    restart({ ANTHROPIC_API_KEY: "a-2" });
    expect(env).toEqual({ PATH: "/bin", ANTHROPIC_API_KEY: "a-2" });
    restart({ ANTHROPIC_API_KEY: "" });
    expect(env).toEqual({ PATH: "/bin" });
  });
});
