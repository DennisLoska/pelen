/**
 * `chatRoute`: a Custom Route that streams a chat turn from your own Chat Engine (an eval copilot, a
 * second assistant, …) behind the Pelen Server's chat gates.
 *
 * @module
 */
import { chatEngineControls, type ChatEngine } from "../chat/server/chat-engine.js";
import { createChatHandler } from "../chat/server/handler.js";
import { CHAT_PROTOCOL_HEADER, CHAT_PROTOCOL_VERSION } from "../chat/protocol.js";
import { requestState } from "./context.js";
import { CHAT_PROTOCOL_GATE } from "./internal.js";
import { cancelBody, errorResponse, SERVER_MESSAGES } from "./responses.js";
import type { PelenRoute } from "./types.js";

const DEFAULT_CHAT_ROUTE_MAX_BODY_BYTES = 1_000_000;

/**
 * Options for {@link chatRoute}.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 *
 * @example
 * ```ts
 * import { createChatEngine } from "@pelen/kit/chat/server";
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import type { ChatRouteOptions } from "@pelen/kit/server";
 *
 * const engine = createChatEngine({ router: pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build() });
 * const options: ChatRouteOptions = { path: "/eval/copilot", engine, maxBodyBytes: 500_000 };
 * ```
 */
export interface ChatRouteOptions<Ctx = undefined> {
  /** Pattern relative to the Base Path, e.g. `"/eval/copilot"`. */
  path: string;
  /** The Chat Engine (from `createChatEngine`) that runs each turn; its own `onError` keeps engine errors. */
  engine: ChatEngine<Ctx>;
  /**
   * Declared and streamed request body cap in bytes; larger bodies get 413.
   * @default 1_000_000
   */
  maxBodyBytes?: number;
}

/**
 * Creates a Custom Route that streams Chat Events over SSE from `engine`, behind the same gates as
 * the built-in `POST {basePath}/chat`: POST only, Origin Guard, `application/json` body, the chat
 * protocol header, the declared and streamed body cap, and the server's `authorize`. The principal
 * is threaded to the engine; handler errors are reported to the server `onError` with
 * `feature: "route"`, and the server's `heartbeatMs` applies.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 * @param options - Path, Chat Engine and body cap.
 * @returns A {@link PelenRoute} to list in `createPelenServer({ routes })`.
 * @remarks Throws a `TypeError` if `engine` is missing or was not created by `createChatEngine`.
 * {@link createPelenServer} validates the route at mount time and throws a `TypeError` for an
 * invalid path pattern or a `maxBodyBytes` value that is not a positive safe integer.
 *
 * @example
 * ```ts
 * import { createChatEngine } from "@pelen/kit/chat/server";
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import { chatRoute, createPelenServer } from "@pelen/kit/server";
 *
 * // ANTHROPIC_API_KEY is read from the server environment at request time.
 * const engine = createChatEngine({
 *   router: pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build(),
 *   system: "You help people write evaluation datasets.",
 * });
 *
 * export const server = createPelenServer({ routes: [chatRoute({ path: "/eval/copilot", engine })] });
 * ```
 */
export function chatRoute<Ctx = undefined>(options: ChatRouteOptions<Ctx>): PelenRoute<Ctx> {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_CHAT_ROUTE_MAX_BODY_BYTES;
  const engine = options.engine;
  if (chatEngineControls(engine) === undefined) {
    throw new TypeError("chatRoute({ engine }) requires an engine created by createChatEngine().");
  }
  const route: PelenRoute<Ctx> = {
    method: "POST",
    path: options.path,
    contentTypes: ["application/json"],
    maxBodyBytes,
    handler: (req, { ctx }) => {
      // Re-check the protocol in case a wrapper calls this handler without the composer gate.
      if (req.headers.get(CHAT_PROTOCOL_HEADER) !== String(CHAT_PROTOCOL_VERSION)) {
        cancelBody(req);
        return errorResponse(400, "bad_request", SERVER_MESSAGES.protocol);
      }
      const state = requestState(req);
      // Built per request so `onError` binds to this request; in engine mode this only builds closures.
      return createChatHandler<Ctx>({
        engine,
        ...(ctx === undefined ? {} : { authorize: () => ctx as Ctx }),
        limits: { maxBodyBytes },
        heartbeatMs: state.heartbeatMs,
        onError: (err, c) => state.report(err, { feature: "route", ctx: c, request: req }),
      })(req);
    },
  };
  Object.defineProperty(route, CHAT_PROTOCOL_GATE, { value: true, enumerable: false });
  // Object spread drops the route's non-enumerable marker but preserves the handler reference.
  Object.defineProperty(route.handler, CHAT_PROTOCOL_GATE, { value: true, enumerable: false });
  return route;
}
