import markdown from "../../content/agents.md?raw";
import { DocPage } from "../docs/doc-page";

export function Agents() {
  return <DocPage markdown={markdown} docPath="docs/agents.md" eyebrow="Entry Point · @pelen/kit/ai" />;
}
