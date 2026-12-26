import markdown from "../../content/ai.md?raw";
import { FallbackLadderDiagram } from "../docs/diagrams";
import { DocPage } from "../docs/doc-page";

export function Ai() {
  return (
    <DocPage markdown={markdown} docPath="docs/ai.md" api={["ai", "ai-fs"]} eyebrow="Reference · @pelen/kit/ai">
      <FallbackLadderDiagram />
    </DocPage>
  );
}
