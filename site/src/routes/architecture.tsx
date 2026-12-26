import markdown from "../../content/architecture.md?raw";
import { ArchitectureDiagram } from "../docs/diagrams";
import { DocPage } from "../docs/doc-page";

export function Architecture() {
  return (
    <DocPage markdown={markdown} docPath="docs/architecture.md" eyebrow="Learn · Architecture">
      <ArchitectureDiagram />
    </DocPage>
  );
}
