import { EvalLab } from "@pelen/kit/ui";
import { type Component } from "solid-js";
import { usePreviewTheme } from "../../docs/theme-strip.js";
import { createDemoEvalClient, createDemoEvalCopilotTransport } from "../demo-data.js";

/** Interactive offline Evaluation Lab preview for `/eval` and `/components/eval-lab` (zero network calls). */
export function DemoEvalLab() {
  const theme = usePreviewTheme();
  const client = createDemoEvalClient();
  const copilotTransport = theme ? undefined : createDemoEvalCopilotTransport();
  return (
    <EvalLab
      class="w-full"
      client={client}
      copilotTransport={copilotTransport}
      headingLevel={2}
      title="Evaluation Lab · Offline Preview"
      description="Runs completely in-memory with scripted datasets, scorers, baseline comparison, and Eval Copilot."
    />
  );
}

export const evalPreviews: Record<string, Component> = {
  "eval-lab": DemoEvalLab,
};
