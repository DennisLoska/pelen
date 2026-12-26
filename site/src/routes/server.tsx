import markdown from "../../content/server.md?raw";
import { ServerPipelineDiagram } from "../docs/diagrams";
import { DocPage } from "../docs/doc-page";

export function Server() {
  return (
    <DocPage markdown={markdown} docPath="docs/server.md" api="server" eyebrow="Reference · @pelen/kit/server">
      <ServerPipelineDiagram />
    </DocPage>
  );
}
