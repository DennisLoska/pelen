import type { EvalCaseDraft } from "@pelen/kit/eval";
import { defineEvalDataset } from "@pelen/kit/eval/server";
import { captureTargetId } from "../targets.ts";

function captureCase(prompt: string, requiredSubstrings: string[], rubric: string): EvalCaseDraft {
  return {
    input: { prompt },
    tags: ["capture"],
    expected: { requiredSubstrings, text: requiredSubstrings.join(" "), shouldRefuse: false, rubric },
  };
}

export default defineEvalDataset({
  name: "Task Magic Capture & Triage",
  description: "Natural-language notes with deadlines, priorities and multiple actions.",
  targetId: captureTargetId,
  cases: [
    captureCase("Send the beta invites tomorrow p0 #launch 20m", ["beta", "invites"], 'Preserve p0 and include "launch" as a tag.'),
    captureCase("- Review the onboarding copy 30m\n- Book a design sync Friday", ["onboarding", "design sync"], "Keep both tasks separate."),
    captureCase("Research accessibility tools next week 2h #research", ["accessibility"], 'Include "120" for the two hour estimate.'),
    captureCase("Call the printer today. Email the poster proof tomorrow.", ["printer", "poster"], "Preserve two distinct deadlines."),
    captureCase("Fix checkout regression ASAP #payments 1h", ["checkout"], 'Include "p0" for this urgent issue.'),
    captureCase("Organize reading notes p3 15m; Write a short recap 45m", ["reading", "recap"], "Keep the first task low priority."),
  ],
});
