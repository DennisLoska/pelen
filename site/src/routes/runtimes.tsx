import markdown from "../../content/runtimes.md?raw";
import { DocPage } from "../docs/doc-page";

export function Runtimes() {
  return <DocPage markdown={markdown} docPath="docs/runtimes.md" eyebrow="Guide · Runtimes" />;
}
