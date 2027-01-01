import markdown from "../../content/media.md?raw";
import { DocPage } from "../docs/doc-page";

export function Media() {
  return <DocPage markdown={markdown} docPath="docs/media.md" api="media" eyebrow="Entry Point · @pelen/kit/media" />;
}
