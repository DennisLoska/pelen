import {
  custom,
  memoryCooldownStore,
  pelen,
  type Router,
  type StreamEvent,
  type Transport,
} from "../../src/ai/index.js";
import { CHAT_PROTOCOL_HEADER, CHAT_PROTOCOL_VERSION } from "../../src/chat/protocol.js";
import type { SystemSampler } from "../../src/system/server/types.js";
import type { SystemSnapshot } from "../../src/system/types.js";

/** The request origin the Pelen Server tests address. */
export const ORIGIN = "http://app.local";

/** Builds an absolute request URL on {@link ORIGIN}. */
export const url = (path: string) => `${ORIGIN}${path}`;

/** Headers for a valid chat POST: JSON body plus the chat protocol header. */
export const chatHeaders = {
  "content-type": "application/json",
  [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
};

/** Builds a valid chat POST request, `path` relative to the Base Path. */
export const chatPost = (path = "/api/chat", init: RequestInit = {}) =>
  new Request(url(path), {
    method: "POST",
    headers: chatHeaders,
    body: JSON.stringify({ message: { content: "hi" } }),
    ...init,
  });

/** Offline Router built on a custom() provider; `fail` makes stream() throw an upstream-looking error. */
export function offlineRouter(opts: { reply?: string; fail?: string } = {}): Router {
  const transport: Transport = {
    async complete(req) {
      return { route: req.route, text: opts.reply ?? "offline reply", toolCalls: [], finishReason: "stop" };
    },
    async *stream(req): AsyncIterable<StreamEvent> {
      if (opts.fail !== undefined) throw new Error(opts.fail);
      yield { type: "start", route: req.route };
      yield { type: "text-delta", text: opts.reply ?? "offline reply" };
      yield { type: "finish", route: req.route, reason: "stop" };
    },
  };
  return pelen({
    providers: [
      custom({
        id: "offline",
        defaultModel: "offline-1",
        models: [{ id: "offline-1", name: "Offline 1" }],
        transport,
      }),
    ],
    fallback: ["offline"],
    cooldowns: memoryCooldownStore(),
  });
}

/** A valid System Snapshot fixture for the system feature tests. */
export function fakeSnapshot(): SystemSnapshot {
  return {
    timestamp: 1,
    platform: "linux",
    uptimeSec: 120,
    cpu: { usagePercent: 25, cores: [20, 30], loadAvg: [0.5, 0.4, 0.3] },
    memory: {
      totalBytes: 8 * 1024 ** 3,
      usedBytes: 4 * 1024 ** 3,
      freeBytes: 4 * 1024 ** 3,
      cachedBytes: 1 * 1024 ** 3,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    },
    gpus: [],
    disks: [],
  };
}

/** A System Sampler that counts calls and can fail with an upstream-looking message. */
export function fakeSampler(fail?: string): SystemSampler & { calls: number } {
  const sampler = {
    calls: 0,
    async sample(): Promise<SystemSnapshot> {
      sampler.calls += 1;
      if (fail !== undefined) throw new Error(fail);
      return fakeSnapshot();
    },
  };
  return sampler;
}
