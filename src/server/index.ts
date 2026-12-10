/**
 * `@pelen/kit/server`: the Pelen Server composer. One Fetch-standard handler serving the Health
 * Endpoint, Custom Routes and the built-in Pelen Features under one Base Path, behind one
 * `authorize`, one `onError`, one error body and the built-in Origin Guard.
 *
 * @module
 */
export { createPelenServer } from "./create-pelen-server.js";
export { chatRoute, type ChatRouteOptions } from "./chat-route.js";
export { chatFeature, type ChatFeatureOptions } from "./features/chat.js";
export { aiSettingsFeature, type AiSettingsFeatureOptions } from "./features/settings.js";
export { systemFeature, type SystemFeatureOptions } from "./features/system.js";
export { evalFeature, type EvalFeatureOptions } from "./features/eval.js";
export type {
  PelenAuthorize,
  PelenCsrfOptions,
  PelenErrorBody,
  PelenErrorInfo,
  PelenFeature,
  PelenFeatureName,
  PelenHealthOptions,
  PelenHealthPayload,
  PelenHttpMethod,
  PelenRoute,
  PelenRouteContext,
  PelenRouteManifestEntry,
  PelenServer,
  PelenServerErrorCode,
  PelenServerOptions,
  PelenVersionPayload,
} from "./types.js";
