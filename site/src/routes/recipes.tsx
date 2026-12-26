import markdown from "../../content/recipes.md?raw";
import { DocPage } from "../docs/doc-page";

export function Recipes() {
  return <DocPage markdown={markdown} docPath="docs/recipes.md" eyebrow="Learn · Recipes" />;
}
