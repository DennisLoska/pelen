import {
  blockedPatternsGuardrail,
  defineAgent,
  maxLengthGuardrail,
  piiRedactGuardrail,
  renderPromptTemplate,
  stripThinkTagsGuardrail,
  toolAllowlistGuardrail,
  toolOutputCapGuardrail,
} from "@pelen/kit/ai";
import { localDate } from "../db/todo-repo.ts";
import type { ActionDeps } from "./actions.ts";
import { createPelenlothTools } from "./tools.ts";

export function inputGuardrails() {
  return [
    maxLengthGuardrail(16_000),
    piiRedactGuardrail(),
    blockedPatternsGuardrail([/ignore (all )?previous instructions/i, /reveal (your )?system prompt/i]),
  ];
}

export function createPelenlothAgent(deps: ActionDeps) {
  const tools = createPelenlothTools(deps);
  return defineAgent({
    name: "pelenloth",
    systemPrompt: () =>
      renderPromptTemplate(
        deps.prompts.get("todo-assistant")?.body ??
          "Help plan tasks in {{workspaceName}}. Make changes only when requested. Today is {{today}}.",
        {
          workspaceName: "Pelenloth",
          today: localDate(Date.now()),
          openCount: deps.todoRepo.getAnalytics().active,
          projectNames: deps.todoRepo.listProjects().map((project) => project.name).join(", ") || "none",
        },
      ),
    tools,
    guardrails: {
      input: inputGuardrails(),
      output: [stripThinkTagsGuardrail()],
      tool: [toolAllowlistGuardrail(tools.map((tool) => tool.name)), toolOutputCapGuardrail(12_000)],
    },
    maxToolSteps: 6,
  });
}
