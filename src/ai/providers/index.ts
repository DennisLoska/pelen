import { mergeHeaders, providerId } from "../config.js";
import type { EnvSource } from "../env.js";
import { PelenError } from "../errors.js";
import { AnthropicMessagesTransport } from "../transports/anthropic-messages.js";
import { OpenAIChatTransport } from "../transports/openai-chat.js";
import type { ProviderRateLimits } from "../transports/rate-limits.js";
import type { ProviderConfig, ProviderId, Route, Transport } from "../types.js";
import { DEFAULT_ANTHROPIC_BASE_URL, anthropic } from "./anthropic.js";
import { DEFAULT_LMSTUDIO_BASE_URL, lmstudio, openaiCompatible } from "./compatible.js";
import { describeMissingCredential, resolveCredential } from "./credentials.js";
import { custom } from "./custom.js";
import { DEFAULT_OPENAI_BASE_URL, openai } from "./openai.js";
import {
  DEFAULT_OPENCODE_GO_ANTHROPIC_BASE_URL,
  DEFAULT_OPENCODE_GO_OPENAI_BASE_URL,
  PELEN_USER_AGENT,
  opencodeGo,
  resolveOpenCodeProtocol,
} from "./opencode-go.js";

export {
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_LMSTUDIO_BASE_URL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENCODE_GO_ANTHROPIC_BASE_URL,
  DEFAULT_OPENCODE_GO_OPENAI_BASE_URL,
  anthropic,
  custom,
  lmstudio,
  openai,
  openaiCompatible,
  opencodeGo,
  resolveCredential,
  resolveOpenCodeProtocol,
};

export interface RuntimeProvider {
  readonly id: ProviderId;
  readonly config: ProviderConfig;
  isConfigured(): Promise<boolean>;
  transportFor(route: Route, options?: { session?: string }): Promise<Transport>;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export interface RuntimeProviderOptions {
  /**
   * Opaque OpenCode Go session owned by the enclosing Router lifetime. Used only
   * when neither the request nor the provider config supplies a session.
   */
  readonly defaultSession?: string;
  readonly onRateLimits?: (rateLimits: ProviderRateLimits) => void;
  /** Router-level Env Source; the provider's own `env` wins when both are set. */
  readonly env?: EnvSource;
}

export function createRuntimeProvider(
  config: ProviderConfig,
  runtimeOptions?: RuntimeProviderOptions,
): RuntimeProvider {
  const id = providerId(config);
  const credentialOptions =
    runtimeOptions?.env !== undefined ? { env: runtimeOptions.env } : {};

  return {
    id,
    config,

    async isConfigured(): Promise<boolean> {
      if (config.kind === "custom" || config.kind === "openai-compatible") {
        return true;
      }
      return (await resolveCredential(config, credentialOptions)) !== undefined;
    },

    async transportFor(route: Route, options?: { session?: string }): Promise<Transport> {
      switch (config.kind) {
        case "custom":
          return config.transport;

        case "openai": {
          const apiKey = await resolveCredential(config, credentialOptions);
          if (apiKey === undefined) {
            throw new PelenError("auth", {
              route,
              hint: describeMissingCredential(config, credentialOptions),
            });
          }

          const headers = mergeHeaders(config.headers);
          return new OpenAIChatTransport({
            apiKey,
            baseURL: nonEmpty(config.baseURL) ?? DEFAULT_OPENAI_BASE_URL,
            ...(config.fetch !== undefined ? { fetch: config.fetch } : {}),
            ...(Object.keys(headers).length > 0 ? { headers } : {}),
            ...(config.models !== undefined ? { models: config.models } : {}),
            ...(runtimeOptions?.onRateLimits !== undefined
              ? { onRateLimits: runtimeOptions.onRateLimits }
              : {}),
          });
        }

        case "anthropic": {
          const apiKey = await resolveCredential(config, credentialOptions);
          if (apiKey === undefined) {
            throw new PelenError("auth", {
              route,
              hint: describeMissingCredential(config, credentialOptions),
            });
          }

          const headers = mergeHeaders(config.headers);
          return new AnthropicMessagesTransport({
            apiKey,
            baseURL: nonEmpty(config.baseURL) ?? DEFAULT_ANTHROPIC_BASE_URL,
            ...(config.anthropicVersion !== undefined
              ? { anthropicVersion: config.anthropicVersion }
              : {}),
            ...(config.fetch !== undefined ? { fetch: config.fetch } : {}),
            ...(Object.keys(headers).length > 0 ? { headers } : {}),
            ...(config.models !== undefined ? { models: config.models } : {}),
            ...(runtimeOptions?.onRateLimits !== undefined
              ? { onRateLimits: runtimeOptions.onRateLimits }
              : {}),
          });
        }

        case "openai-compatible": {
          const baseURL = nonEmpty(config.baseURL);
          if (baseURL === undefined) {
            throw new PelenError("configuration", { route });
          }

          const apiKey = (await resolveCredential(config, credentialOptions)) ?? "local";
          const headers = mergeHeaders(config.headers);
          return new OpenAIChatTransport({
            apiKey,
            baseURL,
            ...(config.fetch !== undefined ? { fetch: config.fetch } : {}),
            ...(Object.keys(headers).length > 0 ? { headers } : {}),
            ...(config.models !== undefined ? { models: config.models } : {}),
            ...(runtimeOptions?.onRateLimits !== undefined
              ? { onRateLimits: runtimeOptions.onRateLimits }
              : {}),
          });
        }

        case "opencode-go": {
          const protocol = resolveOpenCodeProtocol(config, route.model);
          const apiKey = await resolveCredential(config, credentialOptions);
          if (apiKey === undefined) {
            throw new PelenError("auth", {
              route,
              hint: describeMissingCredential(config, credentialOptions),
            });
          }

          const headers = mergeHeaders(config.headers);
          const session =
            nonEmpty(options?.session) ??
            nonEmpty(config.session) ??
            nonEmpty(runtimeOptions?.defaultSession);
          if (session !== undefined) {
            headers["x-opencode-session"] = session;
          }
          if (!Object.hasOwn(headers, "user-agent")) {
            headers["user-agent"] = PELEN_USER_AGENT;
          }

          if (protocol === "anthropic-messages") {
            return new AnthropicMessagesTransport({
              apiKey,
              baseURL: nonEmpty(config.anthropicBaseURL) ?? DEFAULT_OPENCODE_GO_ANTHROPIC_BASE_URL,
              ...(config.fetch !== undefined ? { fetch: config.fetch } : {}),
              ...(Object.keys(headers).length > 0 ? { headers } : {}),
              ...(config.models !== undefined ? { models: config.models } : {}),
              providerKind: config.kind,
              ...(runtimeOptions?.onRateLimits !== undefined
                ? { onRateLimits: runtimeOptions.onRateLimits }
                : {}),
            });
          }

          return new OpenAIChatTransport({
            apiKey,
            baseURL: nonEmpty(config.openaiBaseURL) ?? DEFAULT_OPENCODE_GO_OPENAI_BASE_URL,
            ...(config.fetch !== undefined ? { fetch: config.fetch } : {}),
            ...(Object.keys(headers).length > 0 ? { headers } : {}),
            ...(config.models !== undefined ? { models: config.models } : {}),
            providerKind: config.kind,
            ...(runtimeOptions?.onRateLimits !== undefined
              ? { onRateLimits: runtimeOptions.onRateLimits }
              : {}),
          });
        }
      }
    },
  };
}
