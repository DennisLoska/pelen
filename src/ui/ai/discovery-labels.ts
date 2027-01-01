import type {
  AiCapabilityTag,
  AiProviderModelDiscoveryIssue, AiProviderModelSource } from "../../chat/index.js";
import type { PelenUiAiSettingsMessages } from "../i18n/index.js";

/** Badge label for each model discovery source. */
export const sourceLabels: Record<AiProviderModelSource, string> = {
  live: "Live",
  stale: "Cached",
  catalog: "Catalog",
  saved: "Saved",
};

/** User-facing message for each model discovery issue. */
export const issueMessages: Record<AiProviderModelDiscoveryIssue, string> = {
  unconfigured: "This provider is not configured for model discovery.",
  unsupported: "This provider does not support live model discovery.",
  unauthorized: "Model discovery is unauthorized. Check the provider credentials.",
  rate_limited: "The provider rate limit prevented model discovery.",
  timeout: "Model discovery timed out.",
  unavailable: "Model discovery is temporarily unavailable.",
};

/** Returns the localized badge label for a model discovery source. */
export function discoverySourceLabel(
  source: AiProviderModelSource,
  messages: PelenUiAiSettingsMessages,
): string {
  switch (source) {
    case "live":
      return messages.sourceLive;
    case "stale":
      return messages.sourceStale;
    case "catalog":
      return messages.sourceCatalog;
    case "saved":
      return messages.sourceSaved;
  }
}

/** Returns the localized user-facing message for a model discovery issue. */
export function discoveryIssueMessage(
  issue: AiProviderModelDiscoveryIssue,
  messages: PelenUiAiSettingsMessages,
): string {
  switch (issue) {
    case "unconfigured":
      return messages.issueUnconfigured;
    case "unsupported":
      return messages.issueUnsupported;
    case "unauthorized":
      return messages.issueUnauthorized;
    case "rate_limited":
      return messages.issueRateLimited;
    case "timeout":
      return messages.issueTimeout;
    case "unavailable":
      return messages.issueUnavailable;
  }
}

/** Returns the localized name of a model feature. */
export function tagLabel(tag: AiCapabilityTag, messages: PelenUiAiSettingsMessages): string {
  switch (tag) {
    case "vision":
      return messages.capabilityVision;
    case "tools":
      return messages.capabilityTools;
    case "json":
      return messages.capabilityJson;
  }
}
