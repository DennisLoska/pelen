import { afterEach, beforeEach } from "vitest";

import { custom } from "../../../src/ai/index.js";
import type {
  CooldownStore,
  ModelDefinition,
  ModelMatcher,
  Route,
  Transport,
} from "../../../src/ai/types.js";
import { sseData } from "./fetch.js";

export const CREDENTIAL_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "OPENCODE_API_KEY",
] as const;

export function installCleanCredentialEnv(keys: readonly string[] = CREDENTIAL_ENV_KEYS): void {
  const savedEnv = new Map<string, string | undefined>();
  beforeEach(() => {
    savedEnv.clear();
    for (const key of keys) {
      savedEnv.set(key, process.env[key]);
      delete process.env[key];
    }
  });
  afterEach(() => {
    for (const [key, value] of savedEnv) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });
}

export interface TestProviderOptions {
  readonly defaultModel?: string;
  readonly allow?: readonly ModelMatcher[];
  readonly models?: readonly ModelDefinition[];
  readonly headers?: HeadersInit;
  readonly quotaScope?: (route: Route) => string;
  readonly timeoutMs?: number;
}

export function providerFor(
  id: string,
  transport: Transport,
  options: TestProviderOptions = {},
): ReturnType<typeof custom> {
  return custom({
    id,
    defaultModel: options.defaultModel ?? `${id}-default`,
    transport,
    ...(options.allow !== undefined ? { allow: options.allow } : {}),
    ...(options.models !== undefined ? { models: options.models } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
    ...(options.quotaScope !== undefined ? { quotaScope: options.quotaScope } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
}

export async function captureRejection(
  promise: Promise<unknown>,
  message = "expected the promise to reject",
): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error(message);
}

export function failingCooldownStore(): CooldownStore {
  return {
    async get(): Promise<undefined> {
      throw new Error("disk get failed");
    },
    async set(): Promise<void> {
      throw new Error("disk set failed");
    },
    async list() {
      throw new Error("disk list failed");
    },
  };
}

export function openaiSseChunk(
  delta: Record<string, unknown>,
  options: {
    readonly id?: string;
    readonly model?: string;
    readonly finishReason?: string | null;
  } = {},
): string {
  return sseData({
    id: options.id ?? "chatcmpl-fallback",
    object: "chat.completion.chunk",
    created: 1,
    model: options.model ?? "gpt-4.1",
    choices: [
      {
        index: 0,
        delta,
        finish_reason: options.finishReason ?? null,
      },
    ],
  });
}

export function anthropicSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function signalCapturingTransport(
  mode: "listModels" | "probe",
  onStart?: () => void,
): { transport: Transport; getSignal: () => AbortSignal | undefined } {
  let capturedSignal: AbortSignal | undefined;
  const transport: Transport = {
    async complete() {
      throw new Error("unexpected complete");
    },
    stream() {
      throw new Error("unexpected stream");
    },
    ...(mode === "listModels"
      ? {
          async listModels({ signal }: { signal: AbortSignal }) {
            capturedSignal = signal;
            onStart?.();
            return new Promise<readonly ModelDefinition[]>(() => {});
          },
        }
      : {
          async probe({ signal }: { signal: AbortSignal }) {
            capturedSignal = signal;
            onStart?.();
            return new Promise<"ready">(() => {});
          },
        }),
  };
  return { transport, getSignal: () => capturedSignal };
}
