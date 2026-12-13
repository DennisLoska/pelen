import { loadApiMarkdown } from "../registry/api";
import { ApiMarkdownPage } from "./api-markdown-page";

export function ApiIndex() {
  return <ApiMarkdownPage slug="index" docPath="docs/api/index.md" eyebrow="API reference" load={loadApiMarkdown} />;
}
