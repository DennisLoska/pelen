import markdown from "../../content/eval.md?raw";
import { DocPage } from "../docs/doc-page";
import { DemoEvalLab } from "../registry/previews";

export function Eval() {
  return (
    <DocPage markdown={markdown} docPath="docs/eval.md" api={["eval", "eval-server", "eval-fs"]} eyebrow="Entry Point · @pelen/kit/eval">
      <DemoEvalLab />
    </DocPage>
  );
}
