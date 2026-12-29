import { createRouter, custom } from "../../src/ai/index.js";
import type { Router, StreamEvent, Transport, TransportRequest } from "../../src/ai/types.js";
import type { ChatEvent, ChatRequest, ChatTransport } from "../../src/chat/protocol.js";
import { createPelenClient } from "../../src/rpc/index.js";
import {
  createPelenFetchHandler,
  type CreatePelenFetchHandlerOptions,
} from "../../src/rpc/server/index.js";
import type { AnyRouter } from "@trpc/server";
import { collect } from "../helpers/async.js";

/** Default tRPC endpoint used by fetch-based RPC tests. */
export const TRPC_ENDPOINT = "/api/trpc";

/** Default tRPC client URL used by fetch-based RPC tests. */
export const TRPC_URL = "http://local/api/trpc";

/** Creates a scripted {@link Transport} that records every request and streams from `onStream`. */
export function makeScriptedTransport(
  onStream: (req: TransportRequest, callIndex: number) => AsyncIterable<StreamEvent>,
  completeText = '{"answer":42,"ok":true}',
): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let streamCalls = 0;
  const transport: Transport = {
    async complete(req) {
      requests.push(req);
      return {
        route: req.route,
        text: completeText,
        toolCalls: [],
        finishReason: "stop",
      };
    },
    async *stream(req) {
      requests.push(req);
      streamCalls += 1;
      yield* onStream(req, streamCalls);
    },
  };
  return { transport, requests };
}

/** Creates an idle {@link Transport} that completes with `"ok"` and immediately finishes streams. */
export function makeIdleTransport(): Transport {
  return makeScriptedTransport(async function* (req) {
    yield { type: "start", route: req.route };
    yield { type: "finish", route: req.route, reason: "stop" };
  }, "ok").transport;
}

/** Creates a single-provider mock {@link Router} backed by `transport`. */
export function makeMockRouter(
  transport: Transport,
  models?: Array<{
    id: string;
    name?: string;
    capabilities?: { tools?: boolean; jsonSchema?: boolean };
  }>,
): Router {
  return createRouter({
    providers: [
      custom({
        id: "mock",
        defaultModel: models?.[0]?.id ?? "mock-1",
        ...(models !== undefined ? { models } : {}),
        transport,
      }),
    ],
  });
}

/** Creates a Fetch handler + typed client pair wired in memory. */
export function makeTrpcPair<TRouter extends AnyRouter>(
  options: Omit<CreatePelenFetchHandlerOptions<TRouter>, "endpoint"> & {
    endpoint?: string;
    onResponse?: (response: Response) => void | Promise<void>;
  },
) {
  const { endpoint = TRPC_ENDPOINT, onResponse, ...handlerOptions } = options;
  const handler = createPelenFetchHandler({
    ...(handlerOptions as CreatePelenFetchHandlerOptions<TRouter>),
    endpoint,
  });
  const client = createPelenClient<TRouter>({
    url: `http://local${endpoint}`,
    fetch: async (input, init) => {
      const response = await handler(new Request(input, init));
      if (onResponse !== undefined) {
        await onResponse(response);
      }
      return response;
    },
  });
  return { handler, client };
}

/** Drains all {@link ChatEvent}s emitted by a {@link ChatTransport}. */
export function drainChat(
  transport: ChatTransport,
  request: ChatRequest,
  signal: AbortSignal = new AbortController().signal,
): Promise<ChatEvent[]> {
  return collect(transport(request, signal));
}
