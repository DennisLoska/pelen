import { describe, expect, it } from "vitest";

import {
  anthropic,
  createRouter,
  openai,
  opencodeGo,
  PelenError,
  RoutesExhaustedError,
} from "../../../src/ai/index.js";
import { detectEnvIn, type CredentialSource } from "../../../src/ai/env.js";
import { describeMissingCredential } from "../../../src/ai/providers/credentials.js";
import type { ProviderConfig } from "../../../src/ai/types.js";

const REQUEST = { messages: [{ role: "user" as const, content: "hello" }] };
const SECRET = "sk-secret";

async function capture(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

async function captureStream(iterable: AsyncIterable<unknown>): Promise<unknown> {
  try {
    for await (const event of iterable) {
      void event;
    }
  } catch (error) {
    return error;
  }
  throw new Error("expected the stream to reject");
}

function expectValueFreeAuthHint(error: unknown, variable: string): PelenError {
  expect(error).toBeInstanceOf(PelenError);
  const pelen = error as PelenError;
  expect(pelen.code).toBe("auth");
  expect(pelen.hint).toBeDefined();
  expect(pelen.hint).toContain(variable);
  expect(pelen.hint).toContain("apiKey");
  expect(pelen.message).toContain(pelen.hint!);
  expect(pelen.message).not.toContain(SECRET);
  expect(JSON.stringify(pelen)).not.toContain(SECRET);
  return pelen;
}

describe("Router missing-key diagnostics", () => {
  it("pinned complete rejects with an auth hint naming the checked sources", async () => {
    const router = createRouter({
      env: {},
      providers: [openai({ defaultModel: "gpt-test" })],
    });

    const error = await capture(router.complete({ ...REQUEST, provider: "openai" }));

    const pelen = expectValueFreeAuthHint(error, "OPENAI_API_KEY");
    expect(pelen.route).toEqual({ provider: "openai", model: "gpt-test" });
    expect(pelen.hint).toContain("explicit Env Source");
  });

  it("pinned stream rejects with an auth hint naming the checked sources", async () => {
    const router = createRouter({
      env: {},
      providers: [anthropic({ defaultModel: "claude-test" })],
    });

    const error = await captureStream(router.stream({ ...REQUEST, provider: "anthropic" }));

    expectValueFreeAuthHint(error, "ANTHROPIC_API_KEY");
  });

  it("a provider env overrides the Router env in the hint", async () => {
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-test", env: {} })],
      env: { OPENAI_API_KEY: SECRET },
    });

    // The provider env is authoritative, so the Router env key is never used.
    const error = await capture(router.complete({ ...REQUEST, provider: "openai" }));

    const pelen = expectValueFreeAuthHint(error, "OPENAI_API_KEY");
    expect(pelen.hint).toContain("explicit Env Source");
  });

  it("keeps the hint when the key disappears between isConfigured and transportFor", async () => {
    let calls = 0;
    const credentialSource: CredentialSource = () => {
      calls += 1;
      return calls === 1 ? "sk-test-first" : undefined;
    };
    const router = createRouter({
      env: {},
      providers: [openai({ defaultModel: "gpt-test", credentialSource })],
    });

    const error = await capture(router.complete({ ...REQUEST, provider: "openai" }));

    expect(calls).toBe(2);
    const pelen = expectValueFreeAuthHint(error, "OPENAI_API_KEY");
    expect(pelen.hint).toContain("the configured credentialSource");
    expect(pelen.message).not.toContain("sk-test-first");
  });

  it("keeps the hint on a stream when the key disappears before transportFor", async () => {
    let calls = 0;
    const credentialSource: CredentialSource = () => {
      calls += 1;
      return calls === 1 ? "sk-test-first" : undefined;
    };
    const router = createRouter({
      env: {},
      providers: [openai({ defaultModel: "gpt-test", credentialSource })],
    });

    const error = await captureStream(router.stream({ ...REQUEST, provider: "openai" }));

    expectValueFreeAuthHint(error, "OPENAI_API_KEY");
  });

  it("never leaks a throwing Credential Source's message", async () => {
    const credentialSource: CredentialSource = () => {
      throw new Error(`vault exploded ${SECRET}`);
    };
    const router = createRouter({
      env: {},
      providers: [openai({ defaultModel: "gpt-test", credentialSource })],
    });

    const error = await capture(router.complete({ ...REQUEST, provider: "openai" }));

    const pelen = expectValueFreeAuthHint(error, "OPENAI_API_KEY");
    expect(pelen.message).not.toContain("vault exploded");
    expect(pelen.hint).not.toContain("vault exploded");
    expect(JSON.stringify(pelen)).not.toContain("vault exploded");
  });

  it("unpinned routes may still end in routes_exhausted", async () => {
    const router = createRouter({
      env: {},
      providers: [openai({ defaultModel: "gpt-test" })],
    });

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    expect((error as RoutesExhaustedError).code).toBe("routes_exhausted");
  });
});

describe("describeMissingCredential labels", () => {
  it("labels the detected runtime environment when no env is given", () => {
    const hint = describeMissingCredential(openai({ defaultModel: "gpt-test" }));
    expect(hint).toContain("the detected runtime environment (OPENAI_API_KEY)");
    expect(hint).toContain("no credentialSource is configured");
  });

  it("labels an explicit Router Env Source", () => {
    const hint = describeMissingCredential(openai({ defaultModel: "gpt-test" }), { env: {} });
    expect(hint).toContain("the explicit Env Source (OPENAI_API_KEY)");
  });

  it("labels a configured credentialSource", () => {
    const hint = describeMissingCredential(
      anthropic({ defaultModel: "claude-test", credentialSource: () => undefined }),
      { env: {} },
    );
    expect(hint).toContain("ANTHROPIC_API_KEY");
    expect(hint).toContain("the configured credentialSource");
    expect(hint).not.toContain("no credentialSource");
  });

  it("suggests --allow-env after a Deno-denied detected read", () => {
    const variable = "OPENAI_API_KEY";
    const denied = {
      Deno: {
        env: {
          get(): string | undefined {
            throw new Error("PermissionDenied");
          },
        },
      },
    };
    const allowed = { Deno: { env: { get: (): string | undefined => undefined } } };
    const config = openai({ defaultModel: "gpt-test" });
    try {
      expect(detectEnvIn(denied, variable)).toBeUndefined();
      expect(describeMissingCredential(config)).toContain(`--allow-env=${variable}`);
      // An explicit Env Source never gets the Deno suffix.
      expect(describeMissingCredential(config, { env: {} })).not.toContain("--allow-env");
    } finally {
      detectEnvIn(allowed, variable);
    }
    expect(describeMissingCredential(config)).not.toContain("--allow-env");
  });

  it("suggests openCodeAuthFile() for OpenCode Go without a credentialSource", () => {
    const hint = describeMissingCredential(opencodeGo({ defaultModel: "go-test" }), { env: {} });
    expect(hint).toContain("OPENCODE_API_KEY");
    expect(hint).toContain("credentialSource: openCodeAuthFile()");
    expect(hint).toContain("@pelen/kit/ai/fs");

    const withSource = describeMissingCredential(
      opencodeGo({ defaultModel: "go-test", credentialSource: () => undefined }),
      { env: {} },
    );
    expect(withSource).not.toContain("openCodeAuthFile()");
  });

  it("returns undefined for keyless provider kinds", () => {
    const config: ProviderConfig = {
      kind: "openai-compatible",
      id: "local",
      defaultModel: "m",
      baseURL: "http://localhost:1234/v1",
    };
    expect(describeMissingCredential(config)).toBeUndefined();
  });
});
