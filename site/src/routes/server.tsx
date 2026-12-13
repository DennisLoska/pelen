import markdown from "../../content/server.md?raw";
import { DocPage } from "../docs/doc-page";

export function Server() {
  return <DocPage markdown={markdown} docPath="docs/server.md" api="server" eyebrow="Entry Point · @pelen/kit/server" />;
}
