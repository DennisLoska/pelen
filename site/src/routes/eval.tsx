import markdown from "../../content/eval.md?raw";
import { EvalPipelineDiagram } from "../docs/diagrams";
import { DocPage } from "../docs/doc-page";
import { DemoEvalLab } from "../registry/previews/index";

export function Eval() {
  return (
    <DocPage
      markdown={markdown}
      docPath="docs/eval.md"
      api={["eval", "eval-server", "eval-fs"]}
      eyebrow="Reference · @pelen/kit/eval"
      wide
    >
      <div class="grid gap-6">
        <DemoEvalLab />
        <EvalPipelineDiagram />
      </div>
    </DocPage>
  );
}
