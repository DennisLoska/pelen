import { describe, expect, it } from "vitest";
import { syncDotenv } from "../../templates/app/server/dev-env.js";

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
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "o-1" }), {});
    expect(env).toEqual({ PATH: "/bin", OPENAI_API_KEY: "o-1" });
    expect("ANTHROPIC_API_KEY" in env).toBe(false);
  });

  it("picks up a key added to .env on restart (empty copied .env.example first)", () => {
    const env: Env = {};
    const holder = {};
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "" }), holder);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "a-1" }), holder);
    expect(env.ANTHROPIC_API_KEY).toBe("a-1");
  });

  it("rotates and removes injected keys on restart", () => {
    const env: Env = {};
    const holder = {};
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "a-old", OPENAI_API_KEY: "o-1" }), holder);
    syncDotenv(env, () => viteLoadEnv(env, { ANTHROPIC_API_KEY: "a-new" })(), holder);
    expect(env.ANTHROPIC_API_KEY).toBe("a-new");
    expect("OPENAI_API_KEY" in env).toBe(false);
    syncDotenv(env, () => viteLoadEnv(env, { ANTHROPIC_API_KEY: "" })(), holder);
    expect("ANTHROPIC_API_KEY" in env).toBe(false);
  });

  it("clears previously injected keys before loading, so the loader never sees stale values", () => {
    const env: Env = {};
    const holder = {};
    syncDotenv(env, () => ({ OPENAI_API_KEY: "o-1" }), holder);
    let seen: Env | undefined;
    syncDotenv(env, () => ((seen = { ...env }), {}), holder);
    expect(seen).toEqual({});
  });

  it("keeps shell environment precedence across restarts, including empty shell values", () => {
    const env: Env = { ANTHROPIC_API_KEY: "shell", OPENAI_API_KEY: "" };
    const holder = {};
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "file", OPENAI_API_KEY: "file" }), holder);
    syncDotenv(env, viteLoadEnv(env, { ANTHROPIC_API_KEY: "file2", OPENAI_API_KEY: "file2" }), holder);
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
});
