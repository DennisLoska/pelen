import { sseTransport } from "@pelen/kit/chat";
import { trpcEvalClient } from "@pelen/kit/rpc";
import { Badge, EvalLab } from "@pelen/kit/ui";
import { pelenClient } from "../trpc.js";

const evalClient = trpcEvalClient(pelenClient.eval);
const copilotTransport = sseTransport({ url: "/api/eval/copilot" });

const EVAL_COPILOT_SUGGESTIONS = [
  "Diagnose the failures in the Music Assistant baseline run",
  "Compare Music Assistant Prompt v1 baseline against Prompt v2",
  "Audit Music Assistant and Telos datasets for missing edge cases",
];

export function Evals() {
  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline" class="font-mono">
          Music Assistant · 42 cases (6 categories)
        </Badge>
        <Badge variant="outline" class="font-mono">
          Telos · 16 multimodal cases
        </Badge>
        <Badge variant="secondary" class="font-mono">
          tRPC v11 + SSE Copilot
        </Badge>
      </div>

      <EvalLab
        client={evalClient}
        copilotTransport={copilotTransport}
        title="Evaluation Lab"
        description="Live benchmark workspace pre-seeded with the Music Assistant 42-case guardrail regression suite and Telos 16-case multimodal pipeline dataset."
        initialDatasetId="music-assistant-v1"
        copilotTitle="Eval Copilot"
        copilotSuggestions={EVAL_COPILOT_SUGGESTIONS}
      />
    </div>
  );
}
