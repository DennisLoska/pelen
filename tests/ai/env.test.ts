import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  detectEnvIn,
  envAccessDenied,
  readEnv,
  withProcessEnvMasked,
  type EnvSource,
} from "../../src/ai/env.js";
import * as ai from "../../src/ai/index.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readEnv", () => {
  it("reads trimmed non-empty strings from a record source", () => {
    expect(readEnv("KEY", { KEY: "  value  " })).toBe("value");
    expect(readEnv("KEY", { KEY: "   " })).toBeUndefined();
    expect(readEnv("MISSING", { KEY: "x" })).toBeUndefined();
  });

  it("ignores non-string values such as Workers bindings and prototype members", () => {
    expect(readEnv("KV", { KV: { get: async () => null } })).toBeUndefined();
    expect(readEnv("NUM", { NUM: 42 })).toBeUndefined();
    expect(readEnv("constructor", {})).toBeUndefined();
    expect(readEnv("toString", {})).toBeUndefined();
  });

  it("reads lookup functions and swallows their errors", () => {
    expect(readEnv("A", (name) => (name === "A" ? " a " : undefined))).toBe("a");
    expect(readEnv("A", () => { throw new Error("vault down"); })).toBeUndefined();
  });

  it("treats an explicit source as authoritative", () => {
    vi.stubEnv("PELEN_ENV_TEST", "from-process");
    expect(readEnv("PELEN_ENV_TEST", {})).toBeUndefined();
    expect(readEnv("PELEN_ENV_TEST")).toBe("from-process");
  });

  it("never caches, so rotated secrets are seen", () => {
    const env: Record<string, string> = { KEY: "one" };
    expect(readEnv("KEY", env)).toBe("one");
    env.KEY = "two";
    expect(readEnv("KEY", env)).toBe("two");
    vi.stubEnv("PELEN_ENV_ROTATE", "first");
    expect(readEnv("PELEN_ENV_ROTATE")).toBe("first");
    vi.stubEnv("PELEN_ENV_ROTATE", "second");
    expect(readEnv("PELEN_ENV_ROTATE")).toBe("second");
  });

  it("returns undefined for empty names", () => {
    expect(readEnv("", { "": "x" })).toBeUndefined();
  });

  it("is exported from @pelen/kit/ai", () => {
    expect(ai.readEnv).toBe(readEnv);
  });
});

describe("readEnv with .get(name) sources", () => {
  it("reads a Map through get()", () => {
    const env = new Map([["OPENAI_API_KEY", " sk-test-map "], ["BLANK", "  "]]);
    expect(readEnv("OPENAI_API_KEY", env)).toBe("sk-test-map");
    expect(readEnv("BLANK", env)).toBeUndefined();
    expect(readEnv("MISSING", env)).toBeUndefined();
    expect(readEnv("size", env)).toBeUndefined();
  });

  it("reads a Deno.env-like object through get()", () => {
    const denoEnv = {
      get(name: string): string | undefined {
        return name === "OPENAI_API_KEY" ? "sk-test-deno" : undefined;
      },
      toObject(): Record<string, string> {
        return {};
      },
    };
    expect(readEnv("OPENAI_API_KEY", denoEnv)).toBe("sk-test-deno");
    expect(readEnv("OTHER", denoEnv)).toBeUndefined();
  });

  it("ignores non-string get() results", () => {
    const env = { get: (): unknown => 42 };
    expect(readEnv("ANY", env)).toBeUndefined();
  });

  it("returns undefined when get() throws (for example Deno permission denied)", () => {
    const denied = {
      get(): string | undefined {
        throw Object.assign(new Error("Requires env access"), { name: "NotCapable" });
      },
    };
    expect(readEnv("PELEN_GET_DENIED", denied)).toBeUndefined();
  });

  it("swallows an async get() (for example a KV namespace) without an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const kvLike = { get: (): Promise<string> => Promise.reject(new Error("kv")) };
      expect(readEnv("PELEN_ASYNC_GET", kvLike as never)).toBeUndefined();
      const lookup = (): Promise<string> => Promise.reject(new Error("lookup"));
      expect(readEnv("PELEN_ASYNC_LOOKUP", lookup as never)).toBeUndefined();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("prefers a string property over get(), as for Workers bindings", () => {
    const env = {
      OPENAI_API_KEY: " sk-test-binding ",
      get: (): string => "sk-test-from-get",
    };
    expect(readEnv("OPENAI_API_KEY", env)).toBe("sk-test-binding");
    expect(readEnv("OTHER", env)).toBe("sk-test-from-get");
  });

  it("lets the Router resolve keys from a Map Env Source", async () => {
    const env = new Map([["OPENAI_API_KEY", "sk-test-map"]]);
    const router = ai.createRouter({ env, providers: [ai.openai({ defaultModel: "gpt-test" })] });
    const status = await router.status();
    expect(status.providers.find((entry) => entry.provider === "openai")?.configured).toBe(true);
  });
});

describe("EnvSource typing", () => {
  // Cloudflare Workers bindings are typed by an interface without an index signature.
  interface WorkerEnv {
    OPENAI_API_KEY: string;
    KV: { get(key: string): unknown };
  }
  const workerEnv: WorkerEnv = { OPENAI_API_KEY: " sk-test-worker ", KV: { get: () => null } };

  it("accepts interface-typed binding objects in readEnv", () => {
    expectTypeOf<WorkerEnv>().toExtend<EnvSource>();
    expect(readEnv("OPENAI_API_KEY", workerEnv)).toBe("sk-test-worker");
    expect(readEnv("KV", workerEnv)).toBeUndefined();
  });

  it("accepts interface-typed binding objects in the Router and provider factories", () => {
    const provider = ai.openai({ defaultModel: "gpt-5.1-mini", env: workerEnv });
    const config: ai.RouterConfig = { env: workerEnv, providers: [provider] };
    expect(ai.createRouter(config)).toBeDefined();
    expect(ai.pelen().env(workerEnv)).toBeDefined();
    expect(provider.env).toBe(workerEnv);
  });

  it("still accepts process.env and lookup functions", () => {
    expectTypeOf(process.env).toExtend<EnvSource>();
    const lookup: EnvSource = (name) => {
      expectTypeOf(name).toEqualTypeOf<string>();
      return name === "A" ? "a" : undefined;
    };
    expect(readEnv("A", lookup)).toBe("a");
  });

  it("rejects non-object sources at the type level", () => {
    // @ts-expect-error -- a number is not an Env Source.
    expect(readEnv("A", 42)).toBeUndefined();
    // @ts-expect-error -- a string is not an Env Source.
    expect(readEnv("A", "A=1")).toBeUndefined();
  });
});

describe("runtime env detection", () => {
  it("prefers Deno.env, then process.env, then Bun.env", () => {
    const globals = {
      Deno: { env: { get: (name: string) => (name === "SHARED" || name === "ONLY_DENO" ? "deno" : undefined) } },
      process: { env: { SHARED: "process", ONLY_PROCESS: "process" } },
      Bun: { env: { SHARED: "bun", ONLY_BUN: " bun " } },
    };
    expect(detectEnvIn(globals, "SHARED")).toBe("deno");
    expect(detectEnvIn(globals, "ONLY_DENO")).toBe("deno");
    expect(detectEnvIn(globals, "ONLY_PROCESS")).toBe("process");
    expect(detectEnvIn(globals, "ONLY_BUN")).toBe("bun");
  });

  it("returns undefined and remembers the denial when Deno.env.get throws", () => {
    const notCapable = Object.assign(new Error("Requires env access to \"PELEN_DENIED\""), { name: "NotCapable" });
    const globals = { Deno: { env: { get: () => { throw notCapable; } } } };
    expect(detectEnvIn(globals, "PELEN_DENIED")).toBeUndefined();
    expect(envAccessDenied("PELEN_DENIED")).toBe(true);
    expect(envAccessDenied("PELEN_NOT_DENIED")).toBe(false);
  });

  it("survives throwing process.env proxies and missing globals", () => {
    const hostile = { process: { env: new Proxy({}, { get: () => { throw new Error("denied"); } }) } };
    expect(detectEnvIn(hostile, "ANY")).toBeUndefined();
    expect(detectEnvIn({}, "PATH")).toBeUndefined();
  });
});

describe("withProcessEnvMasked", () => {
  it("hides the variable during fn and restores it afterwards", () => {
    vi.stubEnv("PELEN_MASK_TEST", "secret");
    expect(withProcessEnvMasked("PELEN_MASK_TEST", () => process.env.PELEN_MASK_TEST)).toBeUndefined();
    expect(process.env.PELEN_MASK_TEST).toBe("secret");
  });

  it("restores the variable when fn throws", () => {
    vi.stubEnv("PELEN_MASK_TEST", "secret");
    expect(() => withProcessEnvMasked("PELEN_MASK_TEST", () => { throw new Error("boom"); })).toThrow("boom");
    expect(process.env.PELEN_MASK_TEST).toBe("secret");
  });

  it("leaves absent variables absent and returns fn's value", () => {
    delete process.env.PELEN_MASK_ABSENT;
    expect(withProcessEnvMasked("PELEN_MASK_ABSENT", () => 42)).toBe(42);
    expect(Object.hasOwn(process.env, "PELEN_MASK_ABSENT")).toBe(false);
  });

  it("still runs fn when process.env is a restricted object that throws on access", () => {
    const proc = globalThis.process;
    const original = proc.env;
    const denied = (): never => {
      throw new Error("NotCapable: requires env access");
    };
    const restricted = new Proxy({} as NodeJS.ProcessEnv, {
      get: denied,
      has: denied,
      getOwnPropertyDescriptor: denied,
      deleteProperty: denied,
      set: denied,
      ownKeys: denied,
    });
    proc.env = restricted;
    try {
      expect(proc.env).toBe(restricted);
      let ran = false;
      const result = withProcessEnvMasked("PELEN_MASK_DENIED", () => {
        ran = true;
        return "value";
      });
      expect(ran).toBe(true);
      expect(result).toBe("value");
    } finally {
      proc.env = original;
    }
    expect(process.env).toBe(original);
  });
});
