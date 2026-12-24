import type { AiProviderModelDiscoveryIssue, AiProviderModelSource } from "../../chat/index.js";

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
