import { vi } from "vitest";
import { chatFeature, createPelenServer, aiSettingsFeature, type AiSettingsFeatureOptions } from "../../../src/server/index.js";
import { capabilityRouter } from "../../chat/server/capability-fixtures.js";

export const SETTINGS = "/api/ai/settings";
export const CAPABILITIES = `${SETTINGS}/capabilities`;

export interface CapabilityServer {
  fetch: typeof fetch;
  /** Every request as "METHOD path". */
  calls: string[];
  count(call: string): number;
  /** Runs before the server sees a request; return a Response to answer it instead. */
  intercept(handler: ((call: string, body: string) => Response | void | Promise<Response | void>) | undefined): void;
}

/** Real Pelen Server with in-memory ladders for every AI Capability. */
export function capabilityServer(
  options: AiSettingsFeatureOptions = {},
  router = capabilityRouter(),
): CapabilityServer {
  const server = createPelenServer<undefined>({
    router,
    onError: vi.fn(),
    chat: chatFeature({ voice: true }),
    settings: aiSettingsFeature({
      ladder: true,
      voice: true,
      capabilities: { embedding: true, image: true, transcription: true },
      ...options,
    }),
  });
  const calls: string[] = [];
  let handler: Parameters<CapabilityServer["intercept"]>[0];
  return {
    calls,
    count: (call) => calls.filter((entry) => entry === call).length,
    intercept(next) {
      handler = next;
    },
    async fetch(input, init) {
      const url = new URL(String(input), "https://app.example");
      const call = `${init?.method ?? "GET"} ${url.pathname}`;
      const body = typeof init?.body === "string" ? init.body : "";
      calls.push(call);
      const answer = await handler?.(call, body);
      if (answer) return answer;
      const headers = new Headers(init?.headers);
      headers.set("origin", "https://app.example");
      // jsdom's AbortSignal is not accepted by Node's Request.
      return server.fetch(new Request(url, { method: init?.method, headers, ...(body ? { body } : {}) }));
    },
  };
}
