import markdown from "../../content/agents.md?raw";
import { AgentPipelineDiagram } from "../docs/diagrams";
import { DocPage } from "../docs/doc-page";

export function Agents() {
  return (
    <DocPage markdown={markdown} docPath="docs/agents.md" api="ai" eyebrow="Reference · @pelen/kit/ai">
      <AgentPipelineDiagram />
    </DocPage>
  );
}
