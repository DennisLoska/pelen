import markdown from "../../content/why-pelen.md?raw";
import { DocPage } from "../docs/doc-page";

export function WhyPelen() {
  return <DocPage markdown={markdown} docPath="docs/why-pelen.md" eyebrow="Learn · Philosophy" />;
}
