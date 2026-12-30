import type { EmbeddingTransportRequest, Usage } from "../types.js";

const REPORTED = new WeakMap<EmbeddingTransportRequest, Usage>();

/** A provider-reported token count, or `undefined` when it cannot be one. */
export function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * Notes the tokens a request has used so far. A split request can fail after some of its batches were
 * billed, and a billed reply can be malformed; the Router records these tokens when the Attempt fails.
 */
export function noteEmbeddingTokens(request: EmbeddingTransportRequest, inputTokens: number): void {
  REPORTED.set(request, { inputTokens, outputTokens: 0, totalTokens: inputTokens });
}

export function notedEmbeddingUsage(request: EmbeddingTransportRequest): Usage | undefined {
  return REPORTED.get(request);
}
