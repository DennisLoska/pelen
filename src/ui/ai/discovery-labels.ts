import type {
  AiCapabilityTag,
  AiProviderModelDiscoveryIssue,
} from "../../chat/index.js";
import type { PelenUiAiSettingsMessages } from "../i18n/index.js";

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
