import { expect } from "vitest";

import { PelenError } from "../../../src/ai/errors.js";
import type {
  CompletionRequest,
  Route,
  StreamEvent,
  ToolCall,
  TransportRequest,
} from "../../../src/ai/types.js";
import type { RecordedRequest } from "./fetch.js";

export const TEST_API_KEY = "synthetic-key";
export const TEST_BASE_URL = "https://provider.invalid/v1";

const encoder = new TextEncoder();

export interface TransportRequestOptions {
  readonly route?: Route;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export function makeRequestFor(
  defaultRoute: Route,
): (request: CompletionRequest, options?: TransportRequestOptions) => TransportRequest {
  return (request, options = {}) => ({
    route: options.route ?? defaultRoute,
    request,
    signal: options.signal ?? new AbortController().signal,
    headers: options.headers ?? {},
  });
}

export function hiRequest(): CompletionRequest {
  return { messages: [{ role: "user", content: "hi" }] };
}

export function requestAt(
  requests: readonly RecordedRequest[],
  index: number,
): RecordedRequest {
  const request = requests[index];
  if (request === undefined) {
    throw new Error(`missing recorded request at index ${index}`);
  }
  return request;
}

export function bodyOf(request: RecordedRequest): Record<string, unknown> {
  if (typeof request.body !== "object" || request.body === null) {
    throw new Error(`request body was not a JSON object: ${request.rawBody ?? "<empty>"}`);
  }
  return request.body as Record<string, unknown>;
}

export function pathOf(request: RecordedRequest): string {
  return new URL(request.url).pathname;
}

export function messagesOf(body: Record<string, unknown>): readonly Record<string, unknown>[] {
  const messages = body.messages;
  if (!Array.isArray(messages)) {
    throw new Error("request body has no messages array");
  }
  return messages as readonly Record<string, unknown>[];
}

export function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

export async function drain<T>(
  events: AsyncIterable<T>,
): Promise<{ collected: T[]; error: unknown }> {
  const collected: T[] = [];
  try {
    for await (const event of events) {
      collected.push(event);
    }
    return { collected, error: undefined };
  } catch (error) {
    return { collected, error };
  }
}

export function textOf(events: readonly StreamEvent[]): string {
  return events
    .flatMap((event) => (event.type === "text-delta" ? [event.text] : []))
    .join("");
}

export function reasoningOf(events: readonly StreamEvent[]): string {
  return events
    .flatMap((event) => (event.type === "reasoning-delta" ? [event.text] : []))
    .join("");
}

export function toolCallsOf(events: readonly StreamEvent[]): readonly ToolCall[] {
  return events.flatMap((event) => (event.type === "tool-call" ? [event.toolCall] : []));
}

export function streamOfChunks(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

export function streamOfText(...parts: readonly string[]): ReadableStream<Uint8Array> {
  return streamOfChunks(parts.map((part) => encoder.encode(part)));
}

/** Asserts a `PelenError` with `code`; `route: null` asserts that it carries no route. */
export function expectPelenError(
  error: unknown,
  code: PelenError["code"],
  options: {
    route?: Route | null;
    status?: number;
    retryAfterMs?: number;
  } = {},
): PelenError {
  expect(error).toBeInstanceOf(PelenError);
  const pelenError = error as PelenError;
  expect(pelenError.code).toBe(code);
  if (options.route === null) {
    expect(pelenError.route).toBeUndefined();
  } else if (options.route !== undefined) {
    expect(pelenError.route).toEqual(options.route);
  }
  if (options.status !== undefined) {
    expect(pelenError.status).toBe(options.status);
  }
  if (options.retryAfterMs !== undefined) {
    expect(pelenError.retryAfterMs).toBe(options.retryAfterMs);
  }
  return pelenError;
}
