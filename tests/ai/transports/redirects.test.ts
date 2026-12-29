import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { PelenError } from "../../../src/ai/errors.js";
import { AnthropicMessagesTransport } from "../../../src/ai/transports/anthropic-messages.js";
import { GoogleGeminiTransport } from "../../../src/ai/transports/google-gemini.js";
import { OpenAIChatTransport } from "../../../src/ai/transports/openai-chat.js";
import type { ProviderRateLimits } from "../../../src/ai/transports/rate-limits.js";
import type { Route, Transport } from "../../../src/ai/types.js";

const API_KEY = "synthetic-redirect-key";
const TARGET_MARKER = "redirect-target-canary";
const route: Route = { provider: "openai", model: "gpt-4.1" };

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
});

async function listen(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Two real origins: the first redirects every request to the second, which records hits. */
async function redirectingOrigins(status: number): Promise<{
  baseURL: string;
  sourceHits: string[];
  targetHits: string[];
}> {
  const sourceHits: string[] = [];
  const targetHits: string[] = [];
  const target = await listen((request, response) => {
    targetHits.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", "application/json");
    response.end("{}");
  });
  const source = await listen((request, response) => {
    sourceHits.push(`${request.method} ${request.url}`);
    request.resume();
    response.writeHead(status, { location: `${target}/${TARGET_MARKER}` });
    response.end(`moved to ${TARGET_MARKER}`);
  });
  return { baseURL: `${source}/v1`, sourceHits, targetHits };
}

const signal = (): AbortSignal => new AbortController().signal;

const generation = () => ({
  route,
  request: { messages: [{ role: "user" as const, content: "hi" }] },
  signal: signal(),
  headers: {},
});

async function drain(events: AsyncIterable<unknown>): Promise<unknown[]> {
  const collected: unknown[] = [];
  for await (const event of events) collected.push(event);
  return collected;
}

const operations = {
  complete: (transport: Transport) => transport.complete(generation()),
  stream: (transport: Transport) => drain(transport.stream(generation())),
  listModels: (transport: Transport) => transport.listModels!({ signal: signal() }),
  transcribe: (transport: Transport) =>
    transport.transcribe!({
      route,
      audio: new Uint8Array([1, 2, 3]),
      mimeType: "audio/wav",
      filename: "clip.wav",
      signal: signal(),
      headers: {},
    }),
};
type Operation = keyof typeof operations;

const caught = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

function expectRedirectRejection(error: unknown, operation: Operation, status?: number): void {
  expect(error).toBeInstanceOf(PelenError);
  const pelenError = error as PelenError;
  expect(pelenError.code).toBe("invalid_request");
  expect(pelenError.status).toBe(status);
  expect(pelenError.route).toEqual(operation === "listModels" ? undefined : route);
  const surface = `${pelenError.message} ${pelenError.stack} ${JSON.stringify(pelenError)}`;
  expect(surface).not.toContain(TARGET_MARKER);
  expect(surface).not.toContain(API_KEY);
}

const openAICases: readonly ["openai" | "opencode-go", Operation][] = [
  ["openai", "complete"],
  ["openai", "stream"],
  ["openai", "listModels"],
  ["openai", "transcribe"],
  ["opencode-go", "complete"],
  ["opencode-go", "stream"],
  ["opencode-go", "listModels"],
];

describe("OpenAI Chat transport redirects", () => {
  it.each(openAICases)("%s %s never follows a 302 to another host", async (providerKind, operation) => {
    const { baseURL, sourceHits, targetHits } = await redirectingOrigins(302);
    const transport = new OpenAIChatTransport({ apiKey: API_KEY, baseURL, providerKind });

    expectRedirectRejection(await caught(operations[operation](transport)), operation, 302);
    expect(sourceHits).toHaveLength(1);
    expect(targetHits).toEqual([]);
  });

  it.each(["openai", "opencode-go"] as const)("%s probe reports a redirect as unreachable", async (providerKind) => {
    const { baseURL, sourceHits, targetHits } = await redirectingOrigins(302);
    const transport = new OpenAIChatTransport({ apiKey: API_KEY, baseURL, providerKind });

    await expect(transport.probe({ signal: signal() })).resolves.toBe("unreachable");
    expect(sourceHits).toHaveLength(1);
    expect(targetHits).toEqual([]);
  });

  it.each([301, 303, 307, 308])("rejects HTTP %s with its status", async (status) => {
    const { baseURL, targetHits } = await redirectingOrigins(status);
    const transport = new OpenAIChatTransport({ apiKey: API_KEY, baseURL });

    expectRedirectRejection(await caught(operations.complete(transport)), "complete", status);
    expect(targetHits).toEqual([]);
  });

  it.each(openAICases)("%s %s maps a browser opaqueredirect without a status", async (providerKind, operation) => {
    const inits: (RequestInit | undefined)[] = [];
    // Browsers hide everything about a manual redirect: status 0, no headers, no body.
    const opaque = Object.defineProperties(new Response(null), {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      ok: { value: false },
    });
    const transport = new OpenAIChatTransport({
      apiKey: API_KEY,
      baseURL: "https://provider.invalid/v1",
      providerKind,
      fetch: (_input, init) => {
        inits.push(init);
        return Promise.resolve(opaque);
      },
    });

    expectRedirectRejection(await caught(operations[operation](transport)), operation);
    expect(inits.map((init) => init?.redirect)).toEqual(["manual"]);
  });

  it("cancels an endless redirect body without waiting for it, and ignores its rate limits", async () => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined));
    const reported: ProviderRateLimits[] = [];
    const transport = new OpenAIChatTransport({
      apiKey: API_KEY,
      baseURL: "https://provider.invalid/v1",
      onRateLimits: (limits) => reported.push(limits),
      fetch: () =>
        Promise.resolve(
          new Response(new ReadableStream<Uint8Array>({ cancel }), {
            status: 302,
            headers: { "x-ratelimit-remaining-requests": "0", "x-ratelimit-limit-requests": "10" },
          }),
        ),
    });

    expectRedirectRejection(await caught(operations.complete(transport)), "complete", 302);
    expect(cancel).toHaveBeenCalledOnce();
    expect(reported).toEqual([]);
  });

  it("reports an abort during a redirect as aborted", async () => {
    const controller = new AbortController();
    const transport = new OpenAIChatTransport({
      apiKey: API_KEY,
      baseURL: "https://provider.invalid/v1",
      fetch: () => {
        controller.abort();
        return Promise.resolve(new Response(null, { status: 302 }));
      },
    });

    const error = await caught(transport.complete({ ...generation(), signal: controller.signal }));
    expect(error).toMatchObject({ code: "aborted" });
  });
});

describe("sibling transports keep rejecting redirects", () => {
  it("does not wait for a redirect body whose cancel never settles", async () => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined));
    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: "https://provider.invalid/v1",
      fetch: () => Promise.resolve(new Response(new ReadableStream<Uint8Array>({ cancel }), { status: 302 })),
    });

    expectRedirectRejection(await caught(operations.complete(transport)), "complete", 302);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    ["anthropic", (baseURL: string) => new AnthropicMessagesTransport({ apiKey: API_KEY, baseURL })],
    ["gemini", (baseURL: string) => new GoogleGeminiTransport({ apiKey: API_KEY, baseURL })],
  ] as const)("%s never follows a 302 to another host", async (_name, create) => {
    const { baseURL, targetHits } = await redirectingOrigins(302);
    const transport = create(baseURL);

    for (const operation of ["complete", "stream", "listModels"] as const) {
      expectRedirectRejection(await caught(operations[operation](transport)), operation, 302);
    }
    await expect(transport.probe({ signal: signal() })).resolves.toBe("unreachable");
    expect(targetHits).toEqual([]);
  });
});
