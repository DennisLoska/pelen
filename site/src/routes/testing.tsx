import markdown from "../../content/testing.md?raw";
import { DocPage } from "../docs/doc-page";

export function Testing() {
  return <DocPage markdown={markdown} docPath="docs/testing.md" api="testing" eyebrow="Entry Point · @pelen/kit/testing" />;
}
