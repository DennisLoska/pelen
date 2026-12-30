/**
 * Internal contract between `createPelenServer` and the Pelen Feature factories.
 *
 * Never re-exported from `@pelen/kit/server`: a feature object carries its mount function under the
 * module-private {@link MOUNT} symbol, so only factories built inside this package can produce one.
 *
 * @internal
 * @module
 */
import type { Router } from "../ai/types.js";
import type { AiModelOverride, AiVoiceOverride } from "../chat/protocol.js";
import type { AiChatRouting } from "../chat/server/ai-settings-service.js";
import type { PelenErrorInfo, PelenFeatureName, PelenHttpMethod, PelenRouteContext } from "./types.js";

type MaybePromise<T> = T | Promise<T>;

/** @internal Key of the mount function on every Pelen Feature object. */
export const MOUNT: unique symbol = Symbol("pelen.server.mount");

/** @internal Marks a Custom Route (`chatRoute`) that requires the chat protocol header gate. */
export const CHAT_PROTOCOL_GATE: unique symbol = Symbol("pelen.server.chatProtocolGate");

/** @internal The media types of a JSON-only body gate, shared by every feature. */
export const JSON_ONLY: readonly string[] = Object.freeze(["application/json"]);

/**
 * A route contributed by a Pelen Feature, before the composer compiles its pattern.
 *
 * @internal
 */
export interface InternalRoute {
  /** The feature reported in the manifest and to `onError`. */
  feature: PelenFeatureName;
  /** Accepted methods. */
  methods: readonly PelenHttpMethod[];
  /** Pattern relative to the Base Path (see `compilePattern`). */
  pattern: string;
  /** Accepted media types for this method/params, or undefined (unchecked). Only consulted for POST/PUT/PATCH. */
  contentTypes?: (method: PelenHttpMethod, params: Readonly<Record<string, string>>) => readonly string[] | undefined;
  /** Whether the chat protocol header gate applies (POST only). */
  chatProtocol?: boolean;
  /** Declared `Content-Length` cap in bytes. */
  maxBodyBytes: number;
  /** The authorized handler; receives the original request. */
  handler: (req: Request, route: PelenRouteContext<unknown>) => Promise<Response>;
}

/**
 * What the composer hands to each feature's mount function.
 *
 * @internal
 */
export interface MountEnv {
  /** Normalized Base Path; `""` at the root. */
  basePath: string;
  /** The server-level Router, if any. */
  router: Router | undefined;
  /** SSE heartbeat interval in milliseconds. */
  heartbeatMs: number;
  /** Whether the Pelen Server was configured with an `authorize` callback. */
  hasAuthorization: boolean;
  /**
   * Reads the principal from the request state recorded by the composer for every dispatched route
   * (`ctx` is `undefined` on public routes); throws if the request was not dispatched by the composer.
   */
  ctxOf: (req: Request) => unknown;
  /** Reports an error to the server `onError` (throws swallowed). */
  report: (err: unknown, info: PelenErrorInfo<unknown>) => void;
  /**
   * Set by the settings feature (mounted first) so chat can follow the settings routing: the Router
   * the settings describe (chat only inherits when it uses the same Router instance), a reader for
   * the principal's explicit Model Override (`null` when none; never the settings `defaults`), an
   * optional Ladder-aware routing resolver when Ladder editing is enabled, and the principal's Voice
   * Override and saved transcription ladder when those are enabled.
   */
  settings?: {
    router: Router;
    getOverride: (ctx: unknown) => MaybePromise<AiModelOverride | null>;
    resolveRouting?: (ctx: unknown) => Promise<AiChatRouting>;
    getVoiceOverride?: (ctx: unknown) => Promise<AiVoiceOverride | null>;
    getTranscriptionRoutes?: (ctx: unknown) => Promise<readonly AiModelOverride[] | undefined>;
  };
}

/**
 * What a feature's mount function returns.
 *
 * @internal
 */
export interface MountResult {
  /** Routes in match order. */
  routes: InternalRoute[];
  /** Feature names to report in `health.features`. */
  features: PelenFeatureName[];
  /** Settings accessor shared with later features. */
  settings?: MountEnv["settings"];
}

/**
 * The runtime shape behind every public `PelenFeature`.
 *
 * @internal
 */
export interface InternalFeature {
  readonly name: PelenFeatureName;
  readonly [MOUNT]: (env: MountEnv) => MountResult;
}

/**
 * Whether `value` is a Pelen Feature built by a factory of this package.
 *
 * @internal
 * @param value - Any value from a `createPelenServer` slot.
 * @returns `true` when `value` carries a {@link MOUNT} function.
 */
export function isInternalFeature(value: unknown): value is InternalFeature {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<PropertyKey, unknown>)[MOUNT] === "function"
  );
}
