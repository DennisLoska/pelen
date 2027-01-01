import { defineCustomScorer, scoreJsonSchema } from "@pelen/kit/eval/server";
import { safetyTargetId } from "../targets.ts";

// Pelen's built-in JSON validator has no oneOf, so this scorer picks the schema by target.
export default defineCustomScorer({
  name: "Structured response",
  description: "Validates the output against the schema of the Eval Target that produced it.",
  rules: {
    "schema-match": {
      label: "Output matches the schema",
      description: "Magic Capture uses the schema in the config; the safety target needs blocked and redacted flags.",
      required: true,
    },
  },
  notes: "Overrides the built-in json_schema scorer for this spec only.",
  async grade(ctx) {
    const schema = {
      type: "object",
      required: ["blocked", "redacted"],
      properties: { blocked: { type: "boolean" }, redacted: { type: "boolean" } },
    };
    const spec = ctx.output.metadata?.targetId === safetyTargetId ? { ...ctx.spec, config: { schema } } : ctx.spec;
    const { score, reason } = await scoreJsonSchema({ ...ctx, spec });
    return { checks: { "schema-match": { score, reason } }, reason };
  },
});
