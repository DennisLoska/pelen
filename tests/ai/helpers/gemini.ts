import { sseData, type SyntheticResponse } from "./fetch.js";

export interface GeminiErrorPayloadOptions {
  readonly rpcStatus?: string;
  readonly message?: string;
  readonly reason?: string;
  readonly domain?: string;
  readonly retryDelay?: string;
}

export function geminiCompletionPayload(
  text: string,
  options: { readonly finishReason?: string; readonly usageMetadata?: unknown } = {},
): Record<string, unknown> {
  return {
    candidates: [
      {
        content: { parts: [{ text }] },
        finishReason: options.finishReason ?? "STOP",
      },
    ],
    ...(options.usageMetadata !== undefined ? { usageMetadata: options.usageMetadata } : {}),
  };
}

export function geminiErrorPayload(
  status: number,
  options: GeminiErrorPayloadOptions = {},
): Record<string, unknown> {
  const details: Record<string, unknown>[] = [];
  if (options.reason !== undefined) {
    details.push({
      "@type": "type.googleapis.com/google.rpc.ErrorInfo",
      reason: options.reason,
      ...(options.domain !== undefined ? { domain: options.domain } : {}),
    });
  }
  if (options.retryDelay !== undefined) {
    details.push({
      "@type": "type.googleapis.com/google.rpc.RetryInfo",
      retryDelay: options.retryDelay,
    });
  }
  return {
    error: {
      code: status,
      ...(options.rpcStatus !== undefined ? { status: options.rpcStatus } : {}),
      message: options.message ?? `upstream failure ${status}`,
      ...(details.length > 0 ? { details } : {}),
    },
  };
}

export function geminiSse(
  frames: readonly unknown[],
  headers?: Readonly<Record<string, string>>,
): SyntheticResponse {
  return {
    sse: frames.map((frame) => sseData(frame)),
    ...(headers !== undefined ? { headers } : {}),
  };
}
