import type { Component } from "solid-js";
import { primitivesPreviews } from "./primitives.js";
import { layoutPreviews } from "./layout.js";
import { chatPreviews } from "./chat.js";
import { aiPreviews } from "./ai.js";
import { mediaPreviews } from "./media.js";
import { systemPreviews } from "./system.js";
import { evalPreviews } from "./eval.js";
import { apiPreviews } from "./api.js";

export { DemoChatPanel } from "./chat.js";
export { DemoAiSettings } from "./ai.js";
export { DemoEvalLab } from "./eval.js";
export { DemoSystemTelemetry } from "./system.js";

/** Live preview of every documented component, keyed by slug; each module holds one category. */
export const previews: Record<string, Component> = {
  ...primitivesPreviews,
  ...layoutPreviews,
  ...chatPreviews,
  ...aiPreviews,
  ...mediaPreviews,
  ...systemPreviews,
  ...evalPreviews,
  ...apiPreviews,
};
