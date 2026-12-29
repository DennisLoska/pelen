import { APIConnectionError } from "openai";
import { describe, expect, it } from "vitest";

import { AnthropicMessagesTransport } from "../../../src/ai/transports/anthropic-messages.js";
import { GoogleGeminiTransport } from "../../../src/ai/transports/google-gemini.js";
import { OpenAIChatTransport } from "../../../src/ai/transports/openai-chat.js";
import type { ErrorCode, Transport } from "../../../src/ai/types.js";

/**
 * The transports share one error walk but not one rule. The router falls back on
 * `provider_unavailable` and not on `internal`, so these codes are routing behavior.
 */
const transports = {
  openai: (fetch: typeof globalThis.fetch): Transport =>
    new OpenAIChatTransport({ apiKey: "k", baseURL: "https://provider.invalid/v1", fetch }),
  anthropic: (fetch: typeof globalThis.fetch): Transport =>
    new AnthropicMessagesTransport({ apiKey: "k", baseURL: "https://provider.invalid/v1", fetch }),
  gemini: (fetch: typeof globalThis.fetch): Transport =>
    new GoogleGeminiTransport({ apiKey: "k", baseURL: "https://provider.invalid/v1", fetch }),
};

const withProps = (error: Error, props: Record<string, unknown>): Error => Object.assign(error, props);

/** An error whose network code sits `depth` causes below the top. */
function nested(depth: number): Error {
  let error: Error = withProps(new Error("socket"), { code: "ECONNRESET" });
  for (let level = 0; level < depth; level += 1) error = new Error("outer", { cause: error });
  return error;
}

function cyclic(): Error {
  const error = new Error("loop");
  return withProps(error, { cause: error });
}

const abortNamedObject = { name: "AbortError" };

const cases: readonly [string, () => unknown, Record<keyof typeof transports, ErrorCode>][] = [
  ["a network code", () => withProps(new Error("x"), { code: " econnreset " }), all("provider_unavailable")],
  ["a nested network code", () => nested(3), all("provider_unavailable")],
  ["a network code in AggregateError.errors", () => new AggregateError([nested(0)]), all("provider_unavailable")],
  ["a network code below the walk limit", () => nested(40), all("internal")],
  ["a cyclic cause", cyclic, all("internal")],
  ["a known fetch message", () => new TypeError("Failed to fetch"), all("provider_unavailable")],
  [
    "an unknown TypeError",
    () => new TypeError("x is not a function"),
    { openai: "internal", anthropic: "internal", gemini: "provider_unavailable" },
  ],
  [
    "a nested unknown TypeError",
    () => new Error("outer", { cause: new TypeError("x is not a function") }),
    { openai: "internal", anthropic: "internal", gemini: "provider_unavailable" },
  ],
  [
    "a known fetch message with an unrelated cause",
    () => new TypeError("fetch failed", { cause: new Error("bad port") }),
    { openai: "internal", anthropic: "internal", gemini: "provider_unavailable" },
  ],
  [
    "an SDK connection error without a cause",
    () => new Error("outer", { cause: new APIConnectionError({ message: "x" }) }),
    { openai: "provider_unavailable", anthropic: "internal", gemini: "internal" },
  ],
  [
    "an SDK connection error, whose own code is ignored in favor of its cause",
    () =>
      new Error("outer", {
        cause: withProps(new APIConnectionError({ message: "x", cause: new Error("y") }), { code: "ECONNRESET" }),
      }),
    { openai: "internal", anthropic: "provider_unavailable", gemini: "provider_unavailable" },
  ],
  ["an AbortError", () => new DOMException("x", "AbortError"), { openai: "timeout", anthropic: "aborted", gemini: "aborted" }],
  ["a non-Error abort object", () => abortNamedObject, { openai: "internal", anthropic: "aborted", gemini: "aborted" }],
  ["a non-object rejection", () => "ECONNRESET", all("internal")],
];

function all(code: ErrorCode): Record<keyof typeof transports, ErrorCode> {
  return { openai: code, anthropic: code, gemini: code };
}

async function codeFor(transport: Transport): Promise<unknown> {
  return transport
    .complete({
      route: { provider: "custom", model: "model-1" },
      request: { messages: [{ role: "user", content: "hi" }] },
      signal: new AbortController().signal,
      headers: {},
    })
    .then(
      () => undefined,
      (error: unknown) => (error as { code?: unknown }).code,
    );
}

describe("per-transport network failure rules", () => {
  it.each(cases)("classifies %s", async (_name, createError, expected) => {
    const actual = Object.fromEntries(
      await Promise.all(
        Object.entries(transports).map(async ([name, create]) => [
          name,
          await codeFor(create(() => Promise.reject(createError() as Error))),
        ]),
      ),
    ) as unknown;
    expect(actual).toEqual(expected);
  });

  // Only a failure while the body is read reaches the mapping inside readJsonResponse.
  it.each([
    ["a network code", () => nested(1), "provider_unavailable", "provider_unavailable"],
    ["an unknown TypeError", () => new TypeError("odd"), "invalid_output", "provider_unavailable"],
    ["an AbortError", () => new DOMException("x", "AbortError"), "aborted", "aborted"],
    ["an unknown failure", () => new Error("odd"), "invalid_output", "invalid_output"],
  ] as const)("maps %s while reading a success body", async (_name, createError, anthropic, gemini) => {
    const failingBody = (): Promise<Response> =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.error(createError());
            },
          }),
        ),
      );
    expect(await codeFor(transports.anthropic(failingBody))).toBe(anthropic);
    expect(await codeFor(transports.gemini(failingBody))).toBe(gemini);
  });
});
